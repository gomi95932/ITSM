// Re-encode a bounded copy so metadata and original bytes never enter model requests.
export async function intakeImage(file:File,signal:AbortSignal):Promise<{mimeType:'image/jpeg';data:string}>{
  const bitmap=await createImageBitmap(file);
  try{
    signal.throwIfAborted();
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>24000000)throw new Error('IMAGE_TOO_LARGE');
    const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height),900/Math.min(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('IMAGE_UNAVAILABLE');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const data=canvas.toDataURL('image/jpeg',0.82).split(',')[1];
    if(!data||data.length>1000000)throw new Error('IMAGE_TOO_LARGE');
    signal.throwIfAborted();return {mimeType:'image/jpeg',data};
  }finally{bitmap.close();}
}
