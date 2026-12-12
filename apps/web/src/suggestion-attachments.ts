import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { api, ApiError, attachmentRequest } from './api';
import { attachmentMime } from './ticket-attachments';
import { createRequestKey } from './request-key';

type Grant={id:string;url:string;headers:Record<string,string>}|{id:string;scanStatus:string};
export async function uploadSuggestionAttachment(suggestionId:string,file:File,maxBytes:number,attempt:{uploadKey?:string}={}):Promise<string> {
  const mime=attachmentMime(file);
  if(!mime||file.size<1||file.size>maxBytes)throw new ApiError(400,'INVALID_ATTACHMENT');
  const digest=bytesToHex(sha256(new Uint8Array(await file.arrayBuffer())));
  const path=`/admin/system-suggestions/${suggestionId}/attachments`;
  const reserve=()=>api<Grant>(`${path}/presign`,{method:'POST',key:attempt.uploadKey??=createRequestKey(),
    body:{contentClass:'GENERAL',name:file.name,mime,size:file.size,sha256:digest,visibility:'PUBLIC'}});
  // Reuse the reservation until the server confirms a terminal failure or expiry.
  let grant=await reserve();
  if('scanStatus'in grant&&['FAILED','EXPIRED'].includes(grant.scanStatus)){
    attempt.uploadKey=undefined;grant=await reserve();
  }
  if('scanStatus'in grant)return grant.scanStatus;
  try {
    const response=await attachmentRequest(grant.url,'PUT',grant.headers,file);
    return (await response.json()).scanStatus;
  } catch(error) {
    const listing=await api<{items:{id:string;scanStatus:string}[]}>(path).catch(()=>null);
    const status=listing?.items.find(item=>item.id===grant.id)?.scanStatus;
    if(status==='CLEAN'||status==='QUARANTINED')return status;
    if(status==='FAILED')attempt.uploadKey=undefined;
    throw error;
  }
}

export async function readSuggestionAttachment(suggestionId:string,id:string,signal?:AbortSignal,thumbnail=false):Promise<Blob> {
  const grant=await api<{url:string;headers:Record<string,string>}>(`/admin/system-suggestions/${suggestionId}/attachments/${id}/download`,{method:'POST',signal});
  const response=await attachmentRequest(grant.url,'GET',thumbnail?{...grant.headers,'X-ITSM-Preview':'thumbnail'}:grant.headers,undefined,signal);
  return response.blob();
}
