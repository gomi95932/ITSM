import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { suggestionThumbnail } from './suggestion-thumbnail.js';

test('thumbnail rejects non-image formats',()=>{
  assert.throws(()=>suggestionThumbnail(Buffer.from('text'),'text/plain'),
    (error:any)=>error.getResponse().code==='ATTACHMENT_PREVIEW_UNAVAILABLE');
});

test('thumbnail uses the decoder and returns a bounded JPEG',async t=>{
  if(spawnSync('ffmpeg',['-version']).status!==0){t.skip('ffmpeg is exercised in the API container integration test');return;}
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const result=await suggestionThumbnail(png,'image/png');
  assert.equal(result.subarray(0,2).toString('hex'),'ffd8');
  assert.ok(result.length<1024*1024);
  await assert.rejects(suggestionThumbnail(Buffer.from('invalid'),'image/png'),
    (error:any)=>error.getResponse().code==='ATTACHMENT_PREVIEW_UNAVAILABLE');
});
