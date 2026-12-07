import { ApiError, apiJson } from "../../shared/api";
import type { FileRecord } from "../../shared/types";
import { sendUploadChunk } from "./upload-api";
export interface UploadOptions {visibility:string;expiry:string;password:string;transcode:boolean;keepLocation:boolean;muteAudio:boolean;fitnessCategory?:"photo"|"recording"|"analysis"}
interface UploadSession {uploadId:string;offset:number;chunkSize:number}

export class ResumableUpload {
  owner = "";
  private request?: XMLHttpRequest;
  private cancelled = false;
  reset() { this.cancelled=false; }
  cancel() { this.cancelled=true; this.request?.abort(); }
  private checkCancelled() { if(this.cancelled) throw new DOMException("Cancelled","AbortError"); }
  async upload(file:File, options:UploadOptions, progress:(bytes:number)=>void, retry:(attempt:number)=>void):Promise<FileRecord> {
    this.checkCancelled();
    const fingerprint=JSON.stringify([this.owner,file.name,file.size,file.lastModified,options.visibility,options.expiry,options.transcode,options.keepLocation,options.muteAudio]);
    const key = "dacho-upload:" + (options.fitnessCategory
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(options.fitnessCategory + fingerprint))),
        byte => byte.toString(16).padStart(2, "0")).join("")
      : fingerprint);
    let saved:unknown;
    try { saved=JSON.parse(localStorage.getItem(key)||'null'); } catch { /* Optional resumability storage. */ }
    let session:UploadSession|undefined;
    if(saved && typeof saved==='object' && 'uploadId' in saved && typeof saved.uploadId==='string') {
      try { session=await apiJson<UploadSession>('/uploads/'+saved.uploadId); }
      catch(error) {
        // A temporary network error must not create a second upload reservation.
        if(!(error instanceof ApiError) || ![404,410].includes(error.status)) throw error;
        try { localStorage.removeItem(key); } catch { /* Optional storage. */ }
      }
    }
    this.checkCancelled();
    if(!session) {
      session=await apiJson<UploadSession>('/uploads',{method:'POST',body:JSON.stringify({name:file.name,type:file.type,size:file.size,...options})});
      try { localStorage.setItem(key,JSON.stringify({uploadId:session.uploadId})); } catch { /* Uploads work without local storage. */ }
    }
    let offset=Number(session.offset||0);
    progress(offset);
    const size=Number(session.chunkSize||8388608);
    while(offset<file.size) {
      this.checkCancelled();
      let chunk:ArrayBuffer;
      try { chunk=await file.slice(offset,Math.min(offset+size,file.size)).arrayBuffer(); }
      catch { throw new Error(`${file.name} changed or is still syncing. Wait for it to finish, then select it again.`); }
      for(let attempt=1; ; attempt++) {
        this.checkCancelled();
        try {
          const request=this.request=new XMLHttpRequest();
          const response=await sendUploadChunk(request,session.uploadId,chunk,offset,loaded=>progress(offset+loaded));
          if(response.complete) {
            try { localStorage.removeItem(key); } catch { /* Optional storage. */ }
            return response.file;
          }
          if(response.offset<=offset || response.offset>file.size) throw new Error('Invalid upload offset.');
          offset=response.offset;
          progress(offset);
          break;
        } catch(error) {
          if(this.cancelled || (error instanceof Error && error.name==='AbortError') || attempt===3) throw error;
          retry(attempt);
          await new Promise(resolve=>setTimeout(resolve,1000*attempt));
        } finally { this.request=undefined; }
      }
    }
    throw new Error('Upload did not return the completed file. Select the file again to resume.');
  }
}
