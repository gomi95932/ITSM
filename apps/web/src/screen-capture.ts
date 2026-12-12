export async function captureScreenToFile():Promise<File|null> {
  try {
    if(!navigator.mediaDevices?.getDisplayMedia)return null;
    const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:1},audio:false});
    const track=stream.getVideoTracks()[0];
    const video=document.createElement('video');
    video.srcObject=stream;
    await video.play();
    const canvas=document.createElement('canvas');
    canvas.width=video.videoWidth||1;canvas.height=video.videoHeight||1;
    const ctx=canvas.getContext('2d');
    if(!ctx)throw new Error('CANVAS_UNAVAILABLE');
    ctx.drawImage(video,0,0);
    track.stop();
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)return null;
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    return new File([blob],`screenshot-${stamp}.png`,{type:'image/png'});
  } catch {
    return null;
  }
}
