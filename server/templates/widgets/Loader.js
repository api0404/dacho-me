// dacho.me universal Widget loader v1
// Pair once, then use the widget ID as the Scriptable widget parameter.
const ORIGIN = "https://app.dacho.me";
const DEVICE_KEY = "dacho.widgets.device.v2";
const CONSENT = "dacho.widgets.device.consent.v2";
const validId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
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

async function request(path,token,body){
  const req=new Request(ORIGIN+"/api/widgets/"+path);
  req.headers={Accept:"application/json","Cache-Control":"no-cache",...(token?{Authorization:"Bearer "+token}:{})};
  if(body){req.method="POST";req.headers["Content-Type"]="application/json";req.body=JSON.stringify(body);}
  req.timeoutInterval=10;
  const raw=await req.loadString();
  if(req.response?.statusCode!==200)throw Error([401,403].includes(req.response?.statusCode)?"Access denied":"Unavailable");
  return JSON.parse(raw);
}
async function pair(){
  const alert=new Alert();
  alert.title="Pair dacho.me";
  alert.message="Enter the one-time pairing code from Settings → iOS Widgets. Stable scripts are bundled; development scripts explicitly enabled in Settings run with Scriptable privileges. Only pair your own trusted account.";
  alert.addSecureTextField("Pairing code");
  alert.addAction("Pair device");
  alert.addCancelAction("Cancel");
  if(await alert.presentAlert()!==0)return false;
  const code=alert.textFieldValue(0).toLowerCase().replace(/[\s-]/g,"");
  if(!/^[a-f0-9]{20}$/.test(code))throw Error("Invalid pairing code");
  const result=await request("v2/pair",null,{code});
  if(!/^dw2_[a-f0-9]{64}$/.test(result.token))throw Error("Invalid device response");
  Keychain.set(DEVICE_KEY,result.token);
  Keychain.set(CONSENT,"enabled");
  return true;
}
async function choose(token){
  const {widgets}=await request("v2/device",token);
  const allowed=widgets.filter(id=>typeof id==="string"&&validId.test(id));
  if(!allowed.length)throw Error("No widgets approved");
  const alert=new Alert();alert.title="Preview widget";
  alert.message="Set the widget parameter on the Home Screen to the exact widget ID.";
  allowed.forEach(id=>alert.addAction(id));
  alert.addDestructiveAction("Pair another device");
  alert.addCancelAction("Cancel");
  const index=await alert.presentSheet();
  if(index===allowed.length){if(await pair())return choose(Keychain.get(DEVICE_KEY));return null;}
  return allowed[index]??null;
}
async function failure(message){
  const w=new ListWidget();w.addText("dacho.me");w.addSpacer(8);const label=w.addText(message);label.font=Font.systemFont(12);
  w.refreshAfterDate=new Date(Date.now()+15*60000);
  if(config.runsInWidget)Script.setWidget(w);else await w.presentMedium();
  Script.complete();
}
try{
  if(!Keychain.contains(DEVICE_KEY)||!Keychain.contains(CONSENT)){
    if(config.runsInWidget){await failure("Pair once in Scriptable");return;}
    if(!await pair()){Script.complete();return;}
  }
  const parameter=String(args.widgetParameter??"").trim();
  const id=config.runsInWidget||parameter?parameter:await choose(Keychain.get(DEVICE_KEY));
  if(!id&&!config.runsInWidget){Script.complete();return;}
  if(!id||id.length>64||!validId.test(id)){await failure("Set the widget parameter");return;}
  const token=Keychain.get(DEVICE_KEY);
  const payload=await request("v2/script/"+encodeURIComponent(id),token);
  if(!["stable","development"].includes(payload.channel)||typeof payload.source!=="string"||payload.source.length>32000||sha256(payload.source)!==payload.digest)throw Error("Invalid script integrity");
  // Existing immutable widget bodies and account styles use this widget's Keychain name.
  // Provide the paired credential in memory only, without copying it into separate keys.
  const key="dacho.widgets."+id+".v1";
  const nativeKeychain=Keychain;
  const scopedKeychain={
    contains:name=>name===key||nativeKeychain.contains(name),
    get:name=>name===key?token:nativeKeychain.get(name),
    set:(name,value)=>{if(name!==key)nativeKeychain.set(name,value);},
    remove:name=>{if(name!==key)nativeKeychain.remove(name);}
  };
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  await new AsyncFunction("Keychain",payload.source)(scopedKeychain);
}catch(error){
  if(!config.runsInWidget){
    const alert=new Alert();alert.title="Widget unavailable";alert.message="Check the device grants or pair again.";
    alert.addAction("Pair again");alert.addCancelAction("Cancel");
    if(await alert.presentAlert()===0){try{if(await pair()){Script.complete();return;}}catch(_){}}
  }
  await failure("Check device access or pairing");
}
