"""Graphical Windows installer and controls for the Digital Activity bridge."""
import hashlib
import json
import os
import pathlib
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
    subprocess.run(
        [str(shell), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
         "-File", str(SCRIPT), "-Action", action],
        stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=40,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )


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
    if source.resolve() != CLIENT.resolve() and not CLIENT.exists():
        temporary = CLIENT.with_suffix(".new")
        shutil.copyfile(source, temporary)
        temporary.replace(CLIENT)
    if not CLIENT.is_file():
        raise bridge.BridgeError("Could not install the Windows client.")


def activate(credential, pending, remote):
    device_id = str(UUID(remote["id"]))
    if remote["browserEnabled"] != ("browser" in pending["sources"]):
        raise bridge.BridgeError("Browser consent changed. Review device privacy in dacho.me.")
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


class Setup:
    def __init__(self, root):
        self.root = root
        self.root.title(TITLE)
        self.root.minsize(465, 240)
        self.frame = ttk.Frame(root, padding=22)
        self.frame.pack(fill="both", expand=True)
        self.status = tk.StringVar()
        self.pending = None
        self.pairing = None
        self.deadline = 0

    def reset(self):
        for widget in self.frame.winfo_children():
            widget.destroy()
        self.status.set("")

    def text(self, value):
        ttk.Label(self.frame, text=value, wraplength=480).pack(anchor="w", fill="x", pady=(0, 8))

    def message(self):
        ttk.Label(self.frame, textvariable=self.status, wraplength=480).pack(anchor="w", pady=6)

    def button(self, label, action):
        button = ttk.Button(self.frame, text=label, command=lambda: self.perform(action))
        button.pack(anchor="w", pady=3)
        return button

    def perform(self, action):
        self.root.config(cursor="watch")
        self.root.update_idletasks()
        try:
            action()
        except bridge.BridgeError as error:
            self.status.set(str(error))
        except (urllib.error.URLError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
            self.status.set("Setup could not continue. Check ActivityWatch and your connection, then retry. If Windows blocked autostart, use Retry autostart.")
        finally:
            self.root.config(cursor="")

    def show(self):
        if CONFIG.exists():
            self.controls()
        elif PENDING.is_file():
            self.pending = json.loads(PENDING.read_text(encoding="utf-8"))
            self.pairing_screen()
            self.perform(self.try_pair)
        else:
            self.welcome()

    def welcome(self):
        self.reset()
        self.text("Start ActivityWatch on this Windows account. Open a few apps and wait for its window and AFK watchers to record activity.")
        self.button("Find ActivityWatch sources", self.sources)
        self.button("Get ActivityWatch", lambda: webbrowser.open("https://activitywatch.net/"))
        self.message()

    def sources(self):
        buckets = bridge.discover()
        choices = {stream: source_choices(buckets, kind) for stream, kind in STREAMS.items()}
        if not choices["window"] or not choices["afk"]:
            raise bridge.BridgeError("Window and AFK sources are both required. Check the ActivityWatch tray icon and try again.")
        self.reset()
        self.text("Select your local ActivityWatch sources. Browser hostnames are optional.")
        selection = {}
        for stream, label in [("window", "Window watcher"), ("afk", "AFK watcher"), ("browser", "Browser watcher")]:
            ttk.Label(self.frame, text=label).pack(anchor="w")
            names = list(choices[stream])
            values = ["None", *names] if stream == "browser" else names
            selected = values[0] if stream == "browser" or len(names) == 1 else ""
            selection[stream] = tk.StringVar(value=selected)
            ttk.Combobox(self.frame, textvariable=selection[stream], state="readonly", values=values, width=52).pack(anchor="w", pady=(0, 6))
        ttk.Label(self.frame, text="Browser application (if selected)").pack(anchor="w")
        browser_app = tk.StringVar(value="chrome")
        ttk.Combobox(self.frame, textvariable=browser_app, state="readonly", values=sorted(set(bridge.BROWSERS.values()))).pack(anchor="w")
        ttk.Label(self.frame, text="Days of previous history").pack(anchor="w", pady=(6, 0))
        days = tk.StringVar(value="0")
        ttk.Spinbox(self.frame, textvariable=days, from_=0, to=30, width=5).pack(anchor="w")
        blocked_apps = tk.StringVar()
        blocked_domains = tk.StringVar()
        for caption, value in [("Exclude applications (comma-separated basenames)", blocked_apps),
                               ("Exclude browser domains (comma-separated hostnames)", blocked_domains)]:
            ttk.Label(self.frame, text=caption).pack(anchor="w", pady=(6, 0))
            ttk.Entry(self.frame, textvariable=value, width=52).pack(anchor="w")

        def preview():
            if any(not selection[key].get() for key in ("window", "afk")):
                raise bridge.BridgeError("Choose a window watcher and an AFK watcher.")
            selected = {key: choices[key][value.get()] for key, value in selection.items() if value.get() != "None"}
            if "browser" in selected:
                selected["browser"]["browserApp"] = browser_app.get()
            try:
                history_days = int(days.get())
                if not 0 <= history_days <= 30:
                    raise ValueError()
            except ValueError:
                raise bridge.BridgeError("Enter a history range between 0 and 30 days.") from None
            apps = [bridge.safe_app(part.strip()) for part in blocked_apps.get().split(",") if part.strip()]
            domains = [bridge.safe_domain("https://" + part.strip()) for part in blocked_domains.get().split(",") if part.strip()]
            if any(not entry for entry in [*apps, *domains]):
                raise bridge.BridgeError("Use app basenames and public hostnames in exclusion filters.")
            self.preview(selected, history_days, {"allowedApps": [], "blockedApps": apps, "blockedDomains": domains})

        self.button("Review data", preview)
        self.button("Back", self.welcome)
        self.message()

    def preview(self, sources, days, policy):
        now = round(time.time() * 1000)
        first = bridge.hour(now) - bridge.HOUR
        lines = []
        for stream, source in sources.items():
            bridge.overlap_probe(source["id"])
            events = bridge.read_events(source["id"], first, now)
            sanitized = bridge.sanitize(stream, events, first, now, policy, source.get("browserApp"))
            labels = list(dict.fromkeys(item.get("app") or item.get("domain") or item.get("status") for item in sanitized))
            labels = [str(label) for label in labels if label]
            lines.append(f"{stream.title()}: {len(sanitized)} recent intervals" + (": " + ", ".join(labels[:8]) if labels else ""))
        source_info = bridge.request(bridge.AW + "/info").get("version")
        pending = {
            "sources": sources, "policy": policy, "sourceInfo": source_info,
            "initial": bridge.hour(now) - days * 24 * bridge.HOUR,
        }
        self.reset()
        self.text("Review what the client will upload")
        for line in lines:
            self.text(line)
        self.text(f"History: {days} previous days, plus activity from the current hour.")
        self.text("Window titles, full URLs and private browser tabs stay on this computer.")
        self.button("Continue to browser", lambda: self.start_pairing(pending))
        self.button("Back", self.sources)
        self.message()

    def start_pairing(self, pending):
        install_client()
        credential = secrets.token_urlsafe(32)
        write_file(CREDENTIAL, bridge.dpapi(credential.encode()))
        self.pending = pending
        write_file(PENDING, json.dumps(pending).encode())
        self.pairing_screen()
        self.open_pairing()

    def pairing_screen(self):
        self.reset()
        self.text("Pair this client with your dacho.me account")
        self.code = tk.StringVar()
        ttk.Label(self.frame, textvariable=self.code, font=("Consolas", 18, "bold")).pack(anchor="w", pady=8)
        self.text("Check that the code shown here matches the browser before approving. Keep this window open.")
        self.button("Open browser to pair", self.open_pairing)
        self.button("Check approval", self.try_pair)
        self.message()

    def open_pairing(self):
        if self.pairing and time.monotonic() < self.deadline:
            webbrowser.open(pairing_url(self.pairing))
            return
        credential = bridge.dpapi(CREDENTIAL.read_bytes(), decrypt=True).decode()
        result = bridge.request(bridge.PAIR_START, {
            "credentialHash": hashlib.sha256(credential.encode()).hexdigest(),
            "browserEnabled": "browser" in self.pending["sources"],
        })
        code = result["code"]
        url = pairing_url(code)
        self.pairing = code
        self.deadline = time.monotonic() + 600
        self.code.set(code[-8:])
        if not webbrowser.open(url):
            self.status.set("Could not open your default browser. Set a default browser and try again.")
        self.root.after(5000, self.poll)

    def poll(self):
        if not self.pairing:
            return
        self.perform(self.try_pair)
        if self.pairing and time.monotonic() < self.deadline:
            self.root.after(5000, self.poll)
        elif self.pairing:
            self.status.set("The pairing request expired. Open the browser again to request a new code.")

    def try_pair(self):
        credential = bridge.dpapi(CREDENTIAL.read_bytes(), decrypt=True).decode()
        try:
            remote = bridge.request(bridge.STATUS, {}, credential)
        except urllib.error.HTTPError as error:
            if error.code == 401:
                self.status.set("Waiting for browser approval. Select Open browser to pair if you have no code.")
                return
            raise
        self.pairing = None
        try:
            activate(credential, self.pending, remote)
        finally:
            if CONFIG.exists():
                self.controls()
        self.status.set("Connected. The client starts automatically when you sign in to Windows.")

    def controls(self):
        self.reset()
        self.text("This Windows account is paired with dacho.me.")
        with bridge.database() as db:
            paused = bridge.get(db, "paused", True)
        self.button("Resume uploads" if paused else "Pause uploads", lambda: self.pause(not paused))
        self.button("Sync now", self.sync_now)
        self.button("Retry autostart", self.register)
        self.button("Rotate token", self.rotate)
        self.button("Remove autostart", self.remove)
        self.button("Open Digital Activity", lambda: webbrowser.open(APP + "/more?view=digital-activity"))
        self.message()

    def register(self):
        install_client()
        task_action("Register")
        self.status.set("Autostart registered.")

    def pause(self, value):
        with bridge.database() as db:
            bridge.put(db, "paused", value)
            if not value:
                bridge.put(db, "syncNow", True)
        self.controls()
        self.status.set("Uploads paused." if value else "Uploads resumed.")

    def sync_now(self):
        with bridge.database() as db:
            bridge.put(db, "syncNow", True)
        task_action("Start")
        self.status.set("Sync requested.")

    def rotate(self):
        with bridge.database() as db:
            if not bridge.get(db, "paused", True):
                raise bridge.BridgeError("Pause uploads before replacing the token.")
        credential = simpledialog.askstring(TITLE, "Replacement token from dacho.me", show="*", parent=self.root)
        if credential is None:
            return
        if not bridge.TOKEN.fullmatch(credential.strip()):
            raise bridge.BridgeError("Invalid replacement token.")
        remote = bridge.request(bridge.STATUS, {}, credential.strip())
        if remote.get("id") != bridge.config().get("deviceId"):
            raise bridge.BridgeError("The token belongs to another device.")
        write_file(CREDENTIAL, bridge.dpapi(credential.strip().encode()))
        self.status.set("Token replaced. Resume uploads when ready.")

    def remove(self):
        if messagebox.askyesno(TITLE, "Remove autostart and pause uploads? Local history and enrollment are kept.", parent=self.root):
            self.pause(True)
            task_action("Remove")
            self.status.set("Autostart removed. Revoke this device in dacho.me to disable its credential.")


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
            Setup(root).welcome()
            root.update_idletasks()
            root.destroy()
            task_action("Test")
        except (tk.TclError, OSError, subprocess.SubprocessError) as error:
            details = getattr(error, "stderr", b"").decode(errors="replace")
            pathlib.Path(os.environ["TEMP"], "dacho-windows-smoke.log").write_text(f"{error}\n{details}")
            sys.exit(1)
        return

    root = tk.Tk()
    root.withdraw()
    try:
        task_action("Protect")
        import msvcrt
        with (bridge.ROOT / "setup.lock").open("a+b") as lock:
            lock.seek(0)
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise bridge.BridgeError("The Windows client is already open.") from None
            setup = Setup(root)
            setup.show()
            root.deiconify()
            root.mainloop()
    except (OSError, ValueError, subprocess.SubprocessError, bridge.BridgeError):
        messagebox.showerror(TITLE, "Could not open the Windows client. Close other setup windows and try again.", parent=root)


if __name__ == "__main__":
    main()
