import { execFile } from 'node:child_process';
import { ServiceUnavailableException } from '@nestjs/common';

// Use the API image's existing decoder; never pass a user-supplied path or emit a temporary file.
export function suggestionThumbnail(bytes:Buffer,mime:string,preset:'preview'|'intake'='preview'):Promise<Buffer>{
  const codec=mime==='image/png'?'png':mime==='image/jpeg'?'mjpeg':undefined;
  const unavailable=()=>new ServiceUnavailableException({code:'ATTACHMENT_PREVIEW_UNAVAILABLE'});
  if(!codec)throw unavailable();
  return new Promise((resolve,reject)=>{
    const child=execFile('ffmpeg',['-v','error','-nostdin','-threads','1','-max_pixels','25000000',
      '-f','image2pipe','-c:v',codec,'-i','pipe:0','-frames:v','1','-filter_threads','1',
      '-vf',preset==='intake'?"scale='min(1200,iw)':'min(900,ih)':force_original_aspect_ratio=decrease":"scale='min(800,iw)':'min(480,ih)':force_original_aspect_ratio=decrease",'-threads','1',
      '-c:v','mjpeg','-q:v','4','-f','image2pipe','pipe:1'],
    {encoding:'buffer',timeout:5000,killSignal:'SIGKILL',maxBuffer:1024*1024},(error,output)=>{
      if(error||!output.length)reject(unavailable());else resolve(output);
    });
    child.stdin?.on('error',()=>reject(unavailable()));
    child.stdin?.end(bytes);
  });
}
