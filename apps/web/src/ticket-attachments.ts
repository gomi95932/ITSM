import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { api, ApiError, attachmentRequest } from './api';
import { createRequestKey } from './request-key';

const mimeByExtension:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',pdf:'application/pdf',txt:'text/plain',log:'text/plain',csv:'text/csv'};
export const attachmentAccept=Object.keys(mimeByExtension).map(extension=>'.'+extension).join(',');
export type AttachmentVisibility='PUBLIC'|'INTERNAL';
export const attachmentMime=(file:File)=>mimeByExtension[file.name.split('.').pop()?.toLowerCase()??''];
export const attachmentSize=(n:number)=>n>=1048576?`${(n/1048576).toFixed(1)} MB`:`${Math.ceil(n/1024)} KB`;
export const isAttachmentImage=(mime:string)=>mime==='image/png'||mime==='image/jpeg';

export async function readTicketAttachment(ticketId:string,id:string,signal?:AbortSignal):Promise<Blob> {
  const grant=await api<{url:string;headers:Record<string,string>}>(`/tickets/${ticketId}/attachments/${id}/download`,{method:'POST',signal});
  const response=await attachmentRequest(grant.url,'GET',grant.headers,undefined,signal);
  return response.blob();
}

export async function uploadTicketAttachment(ticketId:string,file:File,visibility:AttachmentVisibility,maxBytes:number):Promise<string> {
  const mime=attachmentMime(file);
  if(!mime||file.size<1||file.size>maxBytes)throw new ApiError(400,'INVALID_ATTACHMENT');
  const digest=bytesToHex(sha256(new Uint8Array(await file.arrayBuffer())));
  const path=`/tickets/${ticketId}/attachments`;
  const grant=await api<{id:string;url:string;headers:Record<string,string>}>(`${path}/presign`,{method:'POST',key:createRequestKey(),
    body:{contentClass:'GENERAL',name:file.name,mime,size:file.size,sha256:digest,visibility}});
  try {
    const response=await attachmentRequest(grant.url,'PUT',grant.headers,file);
    return (await response.json()).scanStatus;
  } catch(error) {
    // A lost response can follow a successful scan. Resolve the grant before offering a retry.
    const listing=await api<{items:{id:string;scanStatus:string}[]}>(path).catch(()=>null);
    const status=listing?.items.find(item=>item.id===grant.id)?.scanStatus;
    if(status==='CLEAN'||status==='QUARANTINED')return status;
    throw error;
  }
}
