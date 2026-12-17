// dacho.me Widget Development loader v2
// Explicit opt-in only. Published JavaScript executes with Scriptable's local privileges.
// Stable widgets do not use this loader. Never enable it for an untrusted account.
const DEV_BASE = "https://app.dacho.me";
const DEV_WIDGET = "nutrition";
const DEV_KEY = "dacho.widgets."+DEV_WIDGET+".v1";
const DEV_CONSENT = "dacho.widgets.development."+DEV_WIDGET+".v1";
const DEV_TOKEN = /^dw1_[a-f0-9]{64}$/;

// SHA-256 over UTF-8 bytes. The digest checks transport/storage integrity, not authorship.
function sha256(source) {
  const bytes = unescape(encodeURIComponent(source)).split("").map(c=>c.charCodeAt(0));
  const size = bytes.length * 8;
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i=7;i>=0;i--) bytes.push(i>=4?0:(size >>> (i*8))&255);
  const k=[], h=[];
  for(let n=2;k.length<64;n++){
    let prime=true;
    for(let d=2;d*d<=n;d++)if(n%d===0){prime=false;break;}
    if(prime){
      if(h.length<8)h.push((Math.sqrt(n)%1*4294967296)|0);
      k.push((Math.cbrt(n)%1*4294967296)|0);
    }
  }
  const r=(x,n)=>(x>>>n)|(x<<(32-n));
  for(let off=0;off<bytes.length;off+=64){
    const w=[];
    for(let i=0;i<16;i++)w[i]=(bytes[off+4*i]<<24)|(bytes[off+4*i+1]<<16)|(bytes[off+4*i+2]<<8)|bytes[off+4*i+3];
    for(let i=16;i<64;i++){
      const a=w[i-15],b=w[i-2];
      w[i]=(w[i-16]+(r(a,7)^r(a,18)^(a>>>3))+w[i-7]+(r(b,17)^r(b,19)^(b>>>10)))|0;
    }
    let [a,b,c,d,e,f,g,j]=h;
    for(let i=0;i<64;i++){
      const t1=(j+(r(e,6)^r(e,11)^r(e,25))+((e&f)^(~e&g))+k[i]+w[i])|0;
      const t2=((r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c)))|0;
      j=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
    }
    [a,b,c,d,e,f,g,j].forEach((v,i)=>{h[i]=(h[i]+v)|0;});
  }
  return h.map(v=>(v>>>0).toString(16).padStart(8,"0")).join("");
}
async function fetchDevelopment(token) {
  const req = new Request(DEV_BASE+"/api/widgets/v1/development/"+DEV_WIDGET);
  req.headers={Authorization:"Bearer "+token,Accept:"application/json","Cache-Control":"no-cache"};
  req.timeoutInterval=10;
  const body=await req.loadString();
  if(req.response?.statusCode!==200)throw Error("Development access unavailable");
  const payload=JSON.parse(body);
  if(payload.channel!=="development" || typeof payload.source!=="string" ||
     payload.source.length>32000 || sha256(payload.source)!==payload.digest)throw Error("Invalid script integrity");
  return payload.source;
}
async function configureDevelopment(){
  const alert=new Alert();
  alert.title=DEV_WIDGET+" · Development";
  alert.message="This loader runs JavaScript published by your dacho.me administrator on this device. Enable only for your own trusted development code. Revoke the device's development access to stop updates.";
  alert.addAction("Enable and run");
  alert.addAction("Replace widget token");
  if(Keychain.contains(DEV_CONSENT))alert.addDestructiveAction("Disable on this device");
  alert.addCancelAction("Cancel");
  const choice=await alert.presentAlert();
  if(choice===2 && Keychain.contains(DEV_CONSENT)){Keychain.remove(DEV_CONSENT);return false;}
  if(choice!==0&&choice!==1)return false;
  if(choice===1||!Keychain.contains(DEV_KEY)){
    const prompt=new Alert();prompt.title="Widget token";prompt.addSecureTextField("Token");
    prompt.addAction("Continue");prompt.addCancelAction("Cancel");
    if(await prompt.presentAlert()!==0)return false;
    const token=prompt.textFieldValue(0).trim();
    if(!DEV_TOKEN.test(token))throw Error("Invalid token");
    await fetchDevelopment(token);
    Keychain.set(DEV_KEY,token);
  }
  // Check server-side device opt-in before enabling execution locally.
  await fetchDevelopment(Keychain.get(DEV_KEY));
  Keychain.set(DEV_CONSENT,"enabled");
  return true;
}
async function failDevelopment(message){
  const widget=new ListWidget();widget.addText(DEV_WIDGET+" · Development");
  widget.addSpacer(8);const label=widget.addText(message);label.font=Font.systemFont(12);
  widget.refreshAfterDate=new Date(Date.now()+15*60*1000);
  if(config.runsInWidget)Script.setWidget(widget);else await widget.presentMedium();
  Script.complete();
}
try{
  if(!config.runsInWidget && !(await configureDevelopment())){Script.complete();}
  else if(!Keychain.contains(DEV_KEY)||!Keychain.contains(DEV_CONSENT)){
    await failDevelopment("Run setup in Scriptable");
  }else{
    const source=await fetchDevelopment(Keychain.get(DEV_KEY));
    // Full Scriptable scripts, including top-level await, run only on the opted-in device.
    const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
    await new AsyncFunction(source)();
  }
}catch(_){
  // Never run cached remote code after loss of authorization, network failure or runtime error.
  await failDevelopment("Unavailable · check Studio or rollback");
}
