"""Graphical Windows installer and controls for the Digital Activity bridge."""
import hashlib
import json
import os
import pathlib
import queue
import sqlite3
import threading
import secrets
import shutil
import subprocess
import sys
import time
import tkinter as tk
import urllib.error
import webbrowser
from tkinter import messagebox, simpledialog, ttk
from uuid import UUID

import bridge

APP = "https://app.dacho.me"
TITLE = "dacho.me Digital Activity"
CLIENT = bridge.ROOT / "DachoActivity.exe"
CONFIG = bridge.ROOT / "config.json"
CREDENTIAL = bridge.ROOT / "credential.bin"
PENDING = bridge.ROOT / "pending-pair.json"
SCRIPT = pathlib.Path(__file__).with_name("register-client.ps1")
STREAMS = {"window": "currentwindow", "afk": "afkstatus", "browser": "web.tab.current"}


def task_action(action):
    shell = pathlib.Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    # PyInstaller changes the DLL search path; native PowerShell must load its own DLLs.
    if getattr(sys, "frozen", False) and os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.SetDllDirectoryW(None)
    env = os.environ.copy()
    env["PSModulePath"] = str(pathlib.Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/Modules")
    result = subprocess.run(
        [str(shell), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
         "-File", str(SCRIPT), "-Action", action],
        stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=40, env=env,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    return result.stdout.decode(errors="replace").strip()


def setup_error(error):
    # Never surface response bodies, URLs, credentials or arbitrary exception text.
    if isinstance(error, urllib.error.HTTPError):
        endpoint = "dacho.me" if error.url in (bridge.PAIR_START, bridge.STATUS) else "ActivityWatch" if isinstance(error.url, str) and error.url.startswith(bridge.AW + "/") else "HTTP request"
        hints = {
            400: "Check that the client and server versions match.",
            401: "Device approval is required.",
            403: "Check server access, the proxy or Cloudflare.",
            404: "Check the deployed server version.",
            429: "Wait before requesting another code.",
            500: "Check server logs, migrations and runtime database permissions.",
            502: "The upstream server is unavailable.",
            503: "The service is temporarily unavailable.",
            504: "The upstream server timed out.",
        }
        return f"{endpoint}: HTTP {error.code}. {hints.get(error.code, 'Check the service and retry.')}"
    if isinstance(error, urllib.error.URLError):
        return "Connection failed (" + type(error.reason).__name__ + "). Check DNS, TLS and network connectivity."
    if isinstance(error, subprocess.CalledProcessError):
        return f"Windows PowerShell operation failed (exit {error.returncode}). Check local storage or task permissions."
    if isinstance(error, subprocess.SubprocessError):
        return "Windows operation timed out or failed."
    if isinstance(error, OSError):
        code = getattr(error, "winerror", None) or error.errno
        return f"Local Windows operation failed ({type(error).__name__}, code {code}). Check local files and permissions."
    if isinstance(error, sqlite3.Error):
        return "Local queue could not be opened. Existing data was not reset."
    return "Unexpected setup response (" + type(error).__name__ + "). Check the client and server versions."

def pairing_url(code):
    if not bridge.TOKEN.fullmatch(code):
        raise bridge.BridgeError("Unexpected pairing response.")
    return APP + "/sign-in#pair:" + code


def source_choices(buckets, kind):
    return {
        bucket_id: {"id": bucket_id, "created": meta["created"], "type": kind}
        for bucket_id, meta in buckets.items()
        if isinstance(meta, dict) and meta.get("type") == kind and isinstance(meta.get("created"), str) and meta["created"]
    }


def write_file(path, data):
    temporary = path.with_suffix(path.suffix + ".new")
    temporary.write_bytes(data)
    temporary.replace(path)


def install_client():
    if not getattr(sys, "frozen", False):
        raise bridge.BridgeError("Run the packaged Windows installer.")
    source = pathlib.Path(sys.executable)
    if source.resolve() == CLIENT.resolve():
        return
    if CLIENT.exists():
        with source.open("rb") as new, CLIENT.open("rb") as old:
            if hashlib.file_digest(new, "sha256").digest() == hashlib.file_digest(old, "sha256").digest():
                return
    temporary = CLIENT.with_suffix(".new")
    shutil.copyfile(source, temporary)
    was_running = False
    try:
        if CLIENT.exists():
            was_running = task_action("Status") == "Running"
            if was_running:
                task_action("Stop")
        for attempt in range(10):
            try:
                temporary.replace(CLIENT)
                break
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(.3)
    finally:
        temporary.unlink(missing_ok=True)
        if was_running:
            task_action("Start")
    if not CLIENT.is_file():
        raise bridge.BridgeError("Could not install the Windows client.")


def activate(credential, pending, remote):
    device_id = str(UUID(remote["id"]))
    if remote["browserEnabled"] != ("browser" in pending["sources"]):
        raise bridge.BridgeError("Browser consent changed. Review device privacy in dacho.me.")
    install_client()
    write_file(CREDENTIAL, bridge.dpapi(credential.encode()))
    cfg = {
        "sources": pending["sources"], "policy": pending["policy"],
        "version": bridge.VERSION, "deviceId": device_id,
    }
    with bridge.database() as db:
        initial = pending["initial"]
        for key, value in {
            "initial": initial, "cursor": initial, "paused": False,
            "reconcileCursor": initial, "sourceInfo": pending["sourceInfo"],
        }.items():
            bridge.put(db, key, value)
    write_file(CONFIG, json.dumps(cfg).encode())
    PENDING.unlink(missing_ok=True)
    task_action("Register")



# Deliberately use the existing Tk runtime: no webview, online assets or new
# dependencies. A single visual system is shared by the wizard and dashboard.
BG = "#111315"
PANEL = "#191c20"
FIELD = "#22262b"
LINE = "#30353c"
TEXT = "#f1f3f5"
MUTED = "#a0a9b5"
ACCENT = "#b9e2d0"
GREEN = "#80c6a5"
AMBER = "#e3b879"
FONT = "Segoe UI"


class Setup:
    def __init__(self, root):
        self.root = root
        root.title(TITLE)
        root.configure(bg=BG)
        root.minsize(620, 560)
        width, height = min(780, root.winfo_screenwidth()-60), min(760, root.winfo_screenheight()-90)
        root.geometry(f"{max(620,width)}x{max(560,height)}")
        try:
            if os.name == "nt":
                import ctypes
                root.update_idletasks()
                hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
                value = ctypes.c_int(1)
                ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(value), ctypes.sizeof(value))
        except (OSError, AttributeError):
            pass
        self.style = ttk.Style(root)
        self.style.theme_use("clam")
        self.style.configure("TCombobox", font=(FONT, 10), fieldbackground=FIELD, background=FIELD,
                             foreground=TEXT, arrowcolor=MUTED, bordercolor=LINE, lightcolor=FIELD, darkcolor=FIELD, padding=8)
        self.style.map("TCombobox", fieldbackground=[("readonly", FIELD)], foreground=[("readonly", TEXT)],
                       selectbackground=[("readonly", FIELD)], selectforeground=[("readonly", TEXT)])
        root.option_add("*TCombobox*Listbox.background", FIELD)
        root.option_add("*TCombobox*Listbox.foreground", TEXT)
        root.option_add("*TCombobox*Listbox.selectBackground", "#365747")
        root.option_add("*TCombobox*Listbox.selectForeground", TEXT)
        self.status = tk.StringVar()
        self.pending = None
        self.pairing = None
        self.deadline = 0
        self.poll_job = None
        self.busy = False
        self.result = queue.Queue()
        self.screen = ""
        self.buttons = []
        self.form = {}
        self.last_choices = None
        self.settings_open = False
        self.refresh_job = None
        self.status_generation = 0
        self.header = tk.Frame(root,bg=BG)
        self.header.pack(fill="x",padx=28,pady=(20,14))
        self.label(self.header,"dacho.me",size=15,bold=True).pack(side="left")
        self.label(self.header,"DIGITAL ACTIVITY",size=9,color=MUTED,bold=True).pack(side="left",padx=12)
        self.label(self.header,"WINDOWS  /  "+bridge.VERSION,size=9,color=MUTED).pack(side="right")
        tk.Frame(root,bg=LINE,height=1).pack(fill="x")
        self.steps = tk.Frame(root,bg=BG)
        self.steps.pack(fill="x",padx=28,pady=(14,4))
        self.footer = tk.Frame(root,bg=BG)
        self.footer.pack(side="bottom",fill="x",padx=28,pady=(10,18))
        self.status_label = self.label(self.footer,"",size=10,color=MUTED,wrap=640,variable=self.status)
        self.status_label.pack(fill="x",pady=(0,8))
        self.actions = tk.Frame(self.footer,bg=BG)
        self.actions.pack(fill="x")
        area = tk.Frame(root,bg=BG)
        area.pack(fill="both",expand=True,padx=28)
        self.canvas = tk.Canvas(area,bg=BG,highlightthickness=0,borderwidth=0)
        self.scroll = ttk.Scrollbar(area,orient="vertical",command=self.canvas.yview)
        self.canvas.configure(yscrollcommand=self.scroll.set)
        self.canvas.pack(side="left",fill="both",expand=True)
        self.scroll.pack(side="right",fill="y")
        self.frame = tk.Frame(self.canvas,bg=BG)
        self.window = self.canvas.create_window((0,0),window=self.frame,anchor="nw")
        self.frame.bind("<Configure>",lambda _:self.canvas.configure(scrollregion=self.canvas.bbox("all")))
        self.canvas.bind("<Configure>",lambda event:self.canvas.itemconfigure(self.window,width=event.width))
        root.bind("<MouseWheel>",self.wheel)
        root.protocol("WM_DELETE_WINDOW",self.close)

    def wheel(self,event):
        if not isinstance(event.widget,ttk.Combobox):
            self.canvas.yview_scroll(-int(event.delta/120),"units")

    def close(self):
        if self.busy:
            self.notice("An operation is running. Please close after it finishes.")
            return
        self.cancel_poll()
        self.root.destroy()

    def label(self,parent,text="",size=11,color=TEXT,bold=False,bg=None,wrap=None,variable=None):
        opts=dict(text=text,font=(FONT,size,"bold" if bold else "normal"),fg=color,
                  bg=bg or parent.cget("bg"),anchor="w",justify="left")
        if wrap:
            opts["wraplength"]=wrap
        if variable is not None:
            opts["textvariable"]=variable
        return tk.Label(parent,**opts)

    def notice(self,text="",error=False):
        self.status.set(text)
        self.status_label.configure(fg=AMBER if error else MUTED)

    def reset(self,screen,step=None):
        self.screen=screen
        self.status_generation+=1
        if self.refresh_job is not None:
            self.root.after_cancel(self.refresh_job)
            self.refresh_job=None
        for parent in (self.frame,self.actions,self.steps):
            for widget in parent.winfo_children():
                widget.destroy()
        self.buttons=[]
        self.notice()
        self.canvas.yview_moveto(0)
        if step is not None:
            for index,name in enumerate(("Connect","Sources","Review","Pair"),1):
                cell=tk.Frame(self.steps,bg=BG)
                cell.pack(side="left",expand=True,fill="x",padx=(0,8))
                self.label(cell,f"{index:02}  {name}",size=10,bold=index==step,color=ACCENT if index==step else MUTED).pack(anchor="w")
                tk.Frame(cell,bg=GREEN if index<=step else LINE,height=2).pack(fill="x",pady=(7,5))
        else:
            self.label(self.steps,"DEVICE MANAGEMENT",size=9,color=MUTED,bold=True).pack(anchor="w")

    def heading(self,title,subtitle):
        self.label(self.frame,title,size=24,bold=True).pack(fill="x",pady=(8,5))
        self.label(self.frame,subtitle,size=11,color=MUTED,wrap=610).pack(fill="x",pady=(0,18))

    def card(self,parent=None):
        parent=parent or self.frame
        outer=tk.Frame(parent,bg=PANEL,highlightbackground=LINE,highlightthickness=1)
        outer.pack(fill="x",pady=(0,10))
        inner=tk.Frame(outer,bg=PANEL,padx=16,pady=14)
        inner.pack(fill="both",expand=True)
        return inner

    def button(self,label,action,parent=None,primary=False,side="left"):
        parent=parent or self.actions
        button=tk.Button(parent,text=label,command=action,font=(FONT,10,"bold" if primary else "normal"),
                         bg=ACCENT if primary else FIELD,fg=BG if primary else TEXT,
                         activebackground="#9fcdb9" if primary else LINE,activeforeground=BG if primary else TEXT,
                         disabledforeground="#858b92",relief="flat",bd=0,padx=16,pady=10,cursor="hand2",
                         highlightthickness=1,highlightbackground=ACCENT if primary else LINE)
        button.pack(side=side,padx=(0,8) if side=="left" else (8,0),pady=2)
        self.buttons.append(button)
        return button

    def row(self,parent,title,detail):
        line=tk.Frame(parent,bg=PANEL)
        line.pack(fill="x",pady=4)
        self.label(line,title,size=10,color=MUTED).pack(side="left")
        self.label(line,str(detail),size=10,bold=True,wrap=330).pack(side="right")
        return line

    def field(self,parent,label,var,values=None,help_text=None):
        self.label(parent,label,size=10,bold=True).pack(fill="x",pady=(8,4))
        if help_text:
            self.label(parent,help_text,size=9,color=MUTED,wrap=580).pack(fill="x",pady=(0,4))
        if values is not None:
            widget=ttk.Combobox(parent,textvariable=var,state="readonly",values=values,font=(FONT,10))
        else:
            widget=tk.Entry(parent,textvariable=var,bg=FIELD,fg=TEXT,insertbackground=TEXT,
                            font=(FONT,11),relief="flat",highlightthickness=1,highlightbackground=LINE,
                            highlightcolor=GREEN)
        widget.pack(fill="x",ipady=4,pady=(0,4))
        return widget

    def perform(self,work,done=None,description="Working…",failed=None):
        """Network, DPAPI, SQLite and task work run off the Tk thread."""
        if self.busy:
            return False
        self.busy=True
        self.notice(description)
        for button in self.buttons:
            button.configure(state="disabled")
        def run():
            try:
                self.result.put((True,work()))
            except Exception as error:
                self.result.put((False,error))
        threading.Thread(target=run,daemon=True).start()
        def receive():
            try:
                ok,value=self.result.get_nowait()
            except queue.Empty:
                self.root.after(70,receive)
                return
            self.busy=False
            for button in self.buttons:
                if button.winfo_exists():
                    button.configure(state="normal")
            self.notice()
            if ok:
                if done:
                    done(value)
            else:
                message=str(value) if isinstance(value,bridge.BridgeError) else setup_error(value)
                self.notice(message,error=True)
                if failed:
                    failed(value)
        self.root.after(70,receive)
        return True

    def show(self):
        if CONFIG.exists():
            self.controls()
        elif PENDING.is_file():
            self.pending=json.loads(PENDING.read_text(encoding="utf-8"))
            self.pairing_screen()
            self.try_pair()
        else:
            self.welcome()

    def welcome(self):
        self.reset("welcome",1)
        self.heading("Connect this computer","Bring your desktop activity into dacho.me. ActivityWatch collects locally; this client sends only the usage data you approve.")
        card=self.card()
        self.label(card,"01   ActivityWatch",size=13,bold=True).pack(fill="x")
        self.label(card,"Start ActivityWatch and use a few apps so the window and AFK watchers have recorded data.",color=MUTED,wrap=570).pack(fill="x",pady=(5,8))
        self.button("Get ActivityWatch",lambda:webbrowser.open("https://activitywatch.net/"),card)
        card=self.card()
        self.label(card,"02   Your data stays yours",size=13,bold=True).pack(fill="x")
        self.label(card,"App names and active / away intervals are eligible. Browser hostnames are optional. Titles, full URLs and private tabs are not uploaded.",color=MUTED,wrap=570).pack(fill="x",pady=(5,0))
        self.button("Find local sources",self.discover,primary=True,side="right")

    def discover(self):
        self.perform(bridge.discover,self.sources,"Looking for ActivityWatch on this computer…")

    def sources(self,buckets=None):
        if buckets is not None:
            self.last_choices={stream:source_choices(buckets,kind) for stream,kind in STREAMS.items()}
        choices=self.last_choices
        if not choices or not choices["window"] or not choices["afk"]:
            self.notice("Window and AFK watchers are required. Start ActivityWatch and try again.",error=True)
            return
        self.reset("sources",2)
        self.heading("Choose what to track","Select local watchers and the amount of existing history to import.")
        card=self.card()
        selection={}
        for stream,label in (("window","Application activity"),("afk","Active / away detection"),("browser","Browser hostnames · optional")):
            names=list(choices[stream])
            values=["None",*names] if stream=="browser" else names
            default=values[0] if stream=="browser" or len(names)==1 else ""
            saved=self.form.get(stream,default)
            selection[stream]=tk.StringVar(value=saved if saved in values else default)
            self.field(card,label,selection[stream],values,("No browser watcher detected; app tracking still works." if stream=="browser" and not names else None))
        browser_app=tk.StringVar(value=self.form.get("browserApp","chrome"))
        browser_field=self.field(card,"Browser application",browser_app,sorted(set(bridge.BROWSERS.values())))
        def toggle_browser(*_):
            browser_field.configure(state="disabled" if selection["browser"].get()=="None" else "readonly")
        selection["browser"].trace_add("write",toggle_browser)
        toggle_browser()
        card=self.card()
        self.label(card,"History & privacy",size=13,bold=True).pack(fill="x")
        days=tk.StringVar(value=self.form.get("days","0"))
        self.field(card,"Previous days to import",days,["0","1","3","7","14","30"],"0 starts at the current hour.")
        blocked_apps=tk.StringVar(value=self.form.get("apps",""))
        blocked_domains=tk.StringVar(value=self.form.get("domains",""))
        self.field(card,"Exclude applications",blocked_apps,help_text="Optional · comma-separated executable basenames")
        self.field(card,"Exclude domains",blocked_domains,help_text="Optional · comma-separated public hostnames")
        def review():
            self.form={**{k:v.get() for k,v in selection.items()},"browserApp":browser_app.get(),"days":days.get(),"apps":blocked_apps.get(),"domains":blocked_domains.get()}
            if any(not selection[key].get() for key in ("window","afk")):
                self.notice("Choose both required watchers.",error=True)
                return
            selected={key:dict(choices[key][value.get()]) for key,value in selection.items() if value.get()!="None"}
            if "browser" in selected:
                selected["browser"]["browserApp"]=browser_app.get()
            try:
                history_days=int(days.get())
                if not 0<=history_days<=30:
                    raise ValueError()
                apps=[bridge.safe_app(part.strip()) for part in blocked_apps.get().split(",") if part.strip()]
                domains=[bridge.safe_domain("https://"+part.strip()) for part in blocked_domains.get().split(",") if part.strip()]
                if any(not entry for entry in [*apps,*domains]):
                    raise ValueError()
            except ValueError:
                self.notice("Use 0–30 days, app basenames and public hostnames for exclusions.",error=True)
                return
            policy={"allowedApps":[],"blockedApps":apps,"blockedDomains":domains}
            self.perform(lambda:self.preview_data(selected,history_days,policy),self.preview,"Checking local source compatibility and previewing sanitized data…")
        self.button("Back",self.welcome)
        self.button("Review data",review,primary=True,side="right")

    @staticmethod
    def preview_data(sources,days,policy):
        now=round(time.time()*1000)
        first=bridge.hour(now)-bridge.HOUR
        rows=[]
        for stream,source in sources.items():
            bridge.overlap_probe(source["id"])
            events=bridge.read_events(source["id"],first,now)
            sanitized=bridge.sanitize(stream,events,first,now,policy,source.get("browserApp"))
            labels=list(dict.fromkeys(item.get("app") or item.get("domain") or item.get("status") for item in sanitized))
            rows.append((stream,len(sanitized),", ".join(str(label) for label in labels[:8] if label)))
        pending={"sources":sources,"policy":policy,"sourceInfo":bridge.request(bridge.AW+"/info").get("version"),"initial":bridge.hour(now)-days*24*bridge.HOUR}
        return pending,rows,days

    def preview(self,result):
        pending,rows,days=result
        self.reset("review",3)
        self.heading("Review your data","This is a local preview of recent sanitized intervals. Nothing has been uploaded yet.")
        card=self.card()
        names={"window":"Applications","afk":"Active / away","browser":"Browser hostnames"}
        for stream,count,labels in rows:
            self.row(card,names[stream],f"{count} intervals")
            if labels:
                self.label(card,labels,size=10,color=MUTED,wrap=570).pack(fill="x",pady=(0,7))
        card=self.card()
        self.label(card,"Upload scope",size=13,bold=True).pack(fill="x")
        self.row(card,"Previous history",f"{days} days")
        self.row(card,"Browser hostnames","Enabled" if "browser" in pending["sources"] else "Off")
        self.label(card,"Window titles, full URLs and private browser tabs stay local.",color=GREEN,wrap=570).pack(fill="x",pady=(9,0))
        self.button("Back",self.sources)
        self.button("Continue to browser",lambda:self.start_pairing(pending),primary=True,side="right")

    def start_pairing(self,pending):
        def prepare():
            install_client()
            credential=secrets.token_urlsafe(32)
            write_file(CREDENTIAL,bridge.dpapi(credential.encode()))
            write_file(PENDING,json.dumps(pending).encode())
        def ready(_):
            self.pending=pending
            self.pairing_screen()
            self.open_pairing()
        self.perform(prepare,ready,"Preparing secure device credentials…")

    def pairing_screen(self):
        self.reset("pair",4)
        self.heading("Pair with dacho.me","Sign in through your default browser. Compare the verification code before approving this computer.")
        card=self.card()
        self.label(card,"VERIFICATION CODE",size=10,color=MUTED,bold=True).pack(fill="x")
        self.code=tk.StringVar(value="— — — —")
        self.label(card,size=32,color=ACCENT,bold=True,variable=self.code).pack(fill="x",pady=(8,10))
        self.label(card,"The code expires after 10 minutes. Keep this window open while you approve the device.",color=MUTED,wrap=570).pack(fill="x")
        self.label(self.frame,"After approval, the client registers a per-user background task. No administrator access is required.",size=10,color=MUTED,wrap=610).pack(fill="x",pady=5)
        self.button("Check approval",self.try_pair)
        self.button("Open browser to pair",self.open_pairing,primary=True,side="right")

    def cancel_poll(self):
        if self.poll_job is not None:
            self.root.after_cancel(self.poll_job)
            self.poll_job=None

    def schedule_poll(self):
        self.cancel_poll()
        if self.screen=="pair" and self.pairing and time.monotonic()<self.deadline:
            self.poll_job=self.root.after(5000,self.poll)

    def open_pairing(self):
        if self.pairing and time.monotonic()<self.deadline:
            webbrowser.open(pairing_url(self.pairing))
            self.schedule_poll()
            return
        self.cancel_poll()
        self.code.set("— — — —")
        def request_code():
            credential=bridge.dpapi(CREDENTIAL.read_bytes(),decrypt=True).decode()
            result=bridge.request(bridge.PAIR_START,{"credentialHash":hashlib.sha256(credential.encode()).hexdigest(),"browserEnabled":"browser" in self.pending["sources"]})
            code=result["code"]
            pairing_url(code)
            return code
        def ready(code):
            self.pairing=code
            self.deadline=time.monotonic()+600
            self.code.set(code[-8:])
            if not webbrowser.open(pairing_url(code)):
                self.notice("Set a default browser and select Open browser to pair again.",error=True)
            else:
                self.notice("Waiting for approval in the browser.")
            self.schedule_poll()
        self.perform(request_code,ready,"Requesting a verification code from dacho.me…")

    def poll(self):
        self.poll_job=None
        if self.screen!="pair" or not self.pairing:
            return
        if time.monotonic()>=self.deadline:
            self.pairing=None
            self.code.set("Expired")
            self.notice("Request a new verification code.",error=True)
        elif self.busy:
            self.schedule_poll()
        else:
            self.try_pair()

    def try_pair(self):
        def check():
            credential=bridge.dpapi(CREDENTIAL.read_bytes(),decrypt=True).decode()
            try:
                remote=bridge.request(bridge.STATUS,{},credential)
            except urllib.error.HTTPError as error:
                if error.code==401:
                    return False
                raise
            activate(credential,self.pending,remote)
            return True
        def done(approved):
            if approved:
                self.cancel_poll()
                self.pairing=None
                self.controls()
                self.notice("Device connected. Initial synchronization has been requested.")
            else:
                self.notice("Waiting for approval. Open the browser to pair if no code is shown.")
                self.schedule_poll()
        def failed(_):
            if CONFIG.exists():
                self.cancel_poll()
                self.pairing=None
                self.controls()
                self.notice("Device paired, but autostart registration failed. Open Settings to retry.",error=True)
            else:
                self.schedule_poll()
        self.perform(check,done,"Checking device approval…",failed)

    @staticmethod
    def snapshot():
        cfg=bridge.config()
        db=bridge.database()
        try:
            return {"paused":bridge.get(db,"paused",True),"lastSuccess":bridge.get(db,"lastSuccess"),
                    "pending":db.execute("SELECT count(*) FROM snapshots WHERE pending=1").fetchone()[0],
                    "diagnostic":bridge.get(db,"diagnostic"),"sources":cfg["sources"]}
        finally:
            db.close()

    def controls(self):
        self.reset("dashboard")
        self.heading("Digital Activity","This computer is paired with dacho.me. Manage local uploads and check synchronization.")
        self.summary=self.card()
        self.status_title=self.label(self.summary,"Reading local status…",size=19,bold=True)
        self.status_title.pack(fill="x")
        self.status_detail=self.label(self.summary,"",size=10,color=MUTED,wrap=570)
        self.status_detail.pack(fill="x",pady=(6,10))
        metrics=tk.Frame(self.summary,bg=PANEL)
        metrics.pack(fill="x")
        self.last_sync=tk.StringVar(value="—")
        self.pending_count=tk.StringVar(value="—")
        for title,variable in (("LAST SUCCESSFUL SYNC",self.last_sync),("QUEUED PARTITIONS",self.pending_count)):
            cell=tk.Frame(metrics,bg=FIELD,padx=12,pady=12)
            cell.pack(side="left",fill="both",expand=True,padx=(0,6))
            self.label(cell,title,size=9,color=MUTED).pack(fill="x")
            self.label(cell,variable=variable,size=15,bold=True).pack(fill="x",pady=(4,0))
        self.controls_card=self.card()
        self.label(self.controls_card,"Data sources",size=13,bold=True).pack(fill="x")
        self.source_details=self.label(self.controls_card,"",size=10,color=MUTED,wrap=570)
        self.source_details.pack(fill="x",pady=(6,0))
        self.diagnostic=self.label(self.controls_card,"",size=10,color=AMBER,wrap=570)
        self.diagnostic.pack(fill="x",pady=(6,0))
        self.pause_button=self.button("Pause uploads",self.toggle_pause,self.controls_card)
        self.button("Sync now",self.sync_now,self.controls_card)
        self.button("Settings",self.settings)
        self.button("Open dashboard",lambda:webbrowser.open(APP+"/more?view=digital-activity"),primary=True,side="right")
        self.paused=None
        self.pause_button.configure(state="disabled")
        self.render_snapshot()

    def render_snapshot(self):
        self.refresh_job=None
        if self.screen!="dashboard":
            return
        if self.busy:
            self.refresh_job=self.root.after(1500,self.render_snapshot)
            return
        generation=self.status_generation
        result=queue.Queue()

        def read():
            try:
                data=self.snapshot()
                try:
                    data["task"]=task_action("Status")
                except (OSError,subprocess.SubprocessError):
                    data["task"]="Unknown"
                result.put((True,data))
            except Exception as error:
                result.put((False,error))

        def receive():
            if self.screen!="dashboard" or generation!=self.status_generation:
                return
            try:
                ok,data=result.get_nowait()
            except queue.Empty:
                self.refresh_job=self.root.after(100,receive)
                return
            if ok:
                self.paused=data["paused"]
                task=data["task"]
                if self.paused:
                    state,color="Uploads paused",AMBER
                elif task=="Running":
                    state,color="Uploads enabled",GREEN
                elif task=="Missing":
                    state,color="Autostart not configured",AMBER
                else:
                    state,color="Background task not running",AMBER
                self.status_title.configure(text=state,fg=color)
                self.status_detail.configure(text="Background task: "+task+". ActivityWatch collection is independent.")
                last=data["lastSuccess"]
                if last:
                    try:
                        from datetime import datetime
                        last=datetime.fromisoformat(last.replace("Z","+00:00")).astimezone().strftime("%d %b, %H:%M")
                    except (ValueError,TypeError):
                        last="Unknown"
                self.last_sync.set(last or "Not yet")
                self.pending_count.set(str(data["pending"]))
                self.source_details.configure(text="Applications  ·  Active / away  ·  Browser "+("enabled" if "browser" in data["sources"] else "off"))
                self.diagnostic.configure(text=data["diagnostic"] or "No local sync errors reported.")
                self.pause_button.configure(text="Resume uploads" if self.paused else "Pause uploads",state="disabled" if self.busy else "normal")
            else:
                self.diagnostic.configure(text=setup_error(data))
            self.refresh_job=self.root.after(10000,self.render_snapshot)

        threading.Thread(target=read,daemon=True).start()
        self.refresh_job=self.root.after(100,receive)

    def toggle_pause(self):
        if self.paused is None:
            self.notice("Read the current device status before changing uploads.",error=True)
            return
        value=not self.paused
        self.perform(lambda:self.pause(value),lambda _:self.render_now("Uploads paused." if value else "Uploads resumed."))

    @staticmethod
    def pause(value):
        with bridge.database() as db:
            bridge.put(db,"paused",value)
            if not value:
                bridge.put(db,"syncNow",True)

    def render_now(self,message):
        self.status_generation+=1
        if self.refresh_job is not None:
            self.root.after_cancel(self.refresh_job)
            self.refresh_job=None
        self.render_snapshot()
        self.notice(message)

    def sync_now(self):
        def sync():
            with bridge.database() as db:
                if bridge.get(db,"paused",True):
                    raise bridge.BridgeError("Resume uploads before syncing.")
                bridge.put(db,"syncNow",True)
            task_action("Start")
        self.perform(sync,lambda _:self.render_now("Synchronization requested."),"Requesting synchronization…")

    def settings(self):
        self.reset("settings")
        self.heading("Settings","Background operation, device credentials and local privacy.")
        card=self.card()
        self.label(card,"Windows background task",size=13,bold=True).pack(fill="x")
        self.label(card,"The bridge runs in the current Windows account. Removing autostart retains enrollment and history.",color=MUTED,wrap=570).pack(fill="x",pady=(5,8))
        self.button("Retry autostart",self.register,card)
        self.button("Remove autostart",self.remove,card)
        card=self.card()
        self.label(card,"Device credential",size=13,bold=True).pack(fill="x")
        self.label(card,"Rotate the credential in dacho.me first, then replace it here while uploads are paused.",color=MUTED,wrap=570).pack(fill="x",pady=(5,8))
        self.button("Rotate token",self.rotate,card)
        if getattr(sys,"frozen",False) and pathlib.Path(sys.executable).resolve()!=CLIENT.resolve():
            card=self.card()
            self.label(card,"Client update",size=13,bold=True).pack(fill="x")
            self.label(card,"Install this downloaded build without resetting credentials, queue or revisions.",color=MUTED,wrap=570).pack(fill="x",pady=(5,8))
            self.button("Install this version",self.update_client,card)
        self.button("Back",self.controls)
        self.button("Open web settings",lambda:webbrowser.open(APP+"/more?view=digital-activity#settings"),primary=True,side="right")

    def update_client(self):
        self.perform(install_client,lambda _:self.notice("Client executable updated. Existing enrollment retained."),"Installing downloaded version…")

    def register(self):
        def work():
            install_client()
            task_action("Register")
        self.perform(work,lambda _:self.notice("Autostart registered."),"Registering Windows background task…")

    def rotate(self):
        credential=simpledialog.askstring(TITLE,"Replacement token from dacho.me",show="*",parent=self.root)
        if credential is None:
            return
        credential=credential.strip()
        if not bridge.TOKEN.fullmatch(credential):
            self.notice("Invalid replacement token.",error=True)
            return
        def work():
            if not self.snapshot()["paused"]:
                raise bridge.BridgeError("Pause uploads before replacing the token.")
            remote=bridge.request(bridge.STATUS,{},credential)
            if remote.get("id")!=bridge.config().get("deviceId"):
                raise bridge.BridgeError("The token belongs to another device.")
            write_file(CREDENTIAL,bridge.dpapi(credential.encode()))
        self.perform(work,lambda _:self.notice("Token replaced. Resume uploads when ready."),"Verifying replacement credential…")

    def remove(self):
        if messagebox.askyesno(TITLE,"Remove autostart and pause uploads? Local and remote history are kept.",parent=self.root):
            def work():
                self.pause(True)
                task_action("Remove")
            self.perform(work,lambda _:self.notice("Autostart removed. Revoke separately in dacho.me to disable the credential."),"Removing background task…")


def main():
    if sys.argv[1:] == ["--run"]:
        try:
            bridge.run()
        except bridge.AlreadyRunning:
            pass
        return
    if sys.argv[1:] == ["--self-test"]:
        try:
            root = tk.Tk()
            root.withdraw()
            setup=Setup(root)
            setup.welcome()
            root.update_idletasks()
            fake={"window":{"id":"window","created":"2026-01-01","type":"currentwindow"},"afk":{"id":"afk","created":"2026-01-01","type":"afkstatus"}}
            setup.sources({"window":{"created":"2026-01-01","type":"currentwindow"},"afk":{"created":"2026-01-01","type":"afkstatus"}})
            root.update_idletasks()
            setup.preview(({"sources":fake},[("window",3,"code.exe"),("afk",2,"not-afk")],7))
            root.update_idletasks()
            setup.pairing_screen()
            root.update_idletasks()
            setup.settings()
            root.update_idletasks()
            # Render the connected layout without touching the actual queue or task.
            setup.render_snapshot=lambda:None
            setup.controls()
            root.update_idletasks()
            root.destroy()
            task_action("TestProtect")
            task_action("Test")
        except (tk.TclError, OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError) as error:
            details = getattr(error, "stderr", b"").decode(errors="replace")
            pathlib.Path(os.environ["TEMP"], "dacho-windows-smoke.log").write_text(f"{error}\n{details}")
            sys.exit(1)
        return

    root = tk.Tk()
    root.withdraw()
    stage = "Protect local storage"
    try:
        task_action("Protect")
        stage = "Open setup lock"
        import msvcrt
        with (bridge.ROOT / "setup.lock").open("a+b") as lock:
            lock.seek(0)
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise bridge.BridgeError("The Windows client is already open.") from None
            stage = "Initialize client"
            setup = Setup(root)
            setup.show()
            root.deiconify()
            root.mainloop()
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error, tk.TclError, subprocess.SubprocessError, bridge.BridgeError) as error:
        detail = str(error) if isinstance(error, bridge.BridgeError) else setup_error(error)
        messagebox.showerror(TITLE, f"{stage} failed.\n\n{detail}\n\nDo not run the client as administrator. Close other client windows and check the current Windows account’s local storage permissions.", parent=root)


if __name__ == "__main__":
    main()
