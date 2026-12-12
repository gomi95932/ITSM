import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer,type Socket } from 'node:net';
import { scanAttachment } from './attachment-scanner.js';

// Protocol fixtures test failure handling only; they are not antivirus acceptance evidence.
async function fixture(run:(port:number)=>Promise<void>,{
  response='stream: OK',version=`ClamAV 1.4.0/123/${new Date().toUTCString()}`,behavior='normal',ping='PONG',commands=[] as string[]
}={}){
  const sockets=new Set<Socket>();let received=Buffer.alloc(0);
  const server=createServer(socket=>{
    sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));let pending=Buffer.alloc(0),command='',remaining=-1;
    socket.on('data',chunk=>{
      if(behavior==='disconnect'){socket.destroy();return;}
      if(behavior==='stall')return;
      pending=Buffer.concat([pending,chunk]);
      if(!command){const end=pending.indexOf(0);if(end<0)return;command=pending.toString('utf8',0,end);pending=pending.subarray(end+1);
        commands.push(command);
        if(command==='zVERSION'){socket.end(`${version}\0`);return;}
        if(command==='zPING'){socket.end(`${ping}\0`);return;}
        assert.equal(command,'zINSTREAM');}
      while(true){
        if(remaining===-1){if(pending.length<4)return;remaining=pending.readUInt32BE(0);pending=pending.subarray(4);if(!remaining){socket.end(`${response}\0`);return;}}
        if(pending.length<remaining)return;
        received=Buffer.concat([received,pending.subarray(0,remaining)]);pending=pending.subarray(remaining);remaining=-1;
      }
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{await run((server.address() as {port:number}).port);}finally{for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));}
  return received;
}
test('ClamAV protocol streams bounded chunks and distinguishes clean from detected content',async()=>{
  const bytes=Buffer.alloc(200_000,65);
  const received=await fixture(async port=>{assert.equal((await scanAttachment('127.0.0.1',port,bytes,1000)).clean,true);});assert.deepEqual(received,bytes);
  await fixture(async port=>{assert.equal((await scanAttachment('127.0.0.1',port,bytes,1000)).clean,false);},{response:'stream: Fixture.Signature FOUND'});
});
test('disabled VERSION requires PONG and a full INSTREAM verdict for every attachment',async()=>{
  const bytes=Buffer.alloc(200_000,65),version='COMMAND UNAVAILABLE';
  for(const [response,clean] of [['stream: OK',true],['stream: Fixture.Signature FOUND',false]] as const){
    const commands:string[]=[];
    const received=await fixture(async port=>{
      assert.deepEqual(await scanAttachment('127.0.0.1',port,bytes,1000),{clean,version:'ClamAV VERSION_UNAVAILABLE (PING+INSTREAM)'});
    },{version,response,commands});
    assert.deepEqual(commands,['zVERSION','zPING','zINSTREAM']);
    assert.deepEqual(received,bytes);
  }
});
test('fallback rejects a bad PING before sending bytes and rejects inconclusive scans',async()=>{
  const version='COMMAND UNAVAILABLE';
  const rejected=(port:number)=>assert.rejects(scanAttachment('127.0.0.1',port,Buffer.from('abc'),1000),/ATTACHMENT_SCANNER_UNAVAILABLE/);
  for(const ping of ['','COMMAND UNAVAILABLE','PONG extra']){
    const commands:string[]=[];
    await fixture(rejected,{version,ping,commands});
    assert.deepEqual(commands,['zVERSION','zPING']);
  }
  for(const response of ['PONG','stream: error ERROR','stream: OK extra'])await fixture(rejected,{version,response});
});
test('unavailable, stale, malformed and oversized scanner replies fail closed',async()=>{
  for(const response of ['stream: size limit exceeded ERROR','unexpected','x'.repeat(5000)])
    await fixture(port=>assert.rejects(scanAttachment('127.0.0.1',port,Buffer.from('abc'),1000)),{response});
  for(const version of ['ClamAV unknown','COMMAND UNAVAILABLE extra',`ClamAV 1.4/123/${new Date(Date.now()-73*3600_000).toUTCString()}`,
    `ClamAV 1.4/123/${new Date(Date.now()+600_000).toUTCString()}`]){
    const commands:string[]=[];
    await fixture(port=>assert.rejects(scanAttachment('127.0.0.1',port,Buffer.from('abc'),1000),/ATTACHMENT_SCANNER_STALE/),{version,commands});
    assert.deepEqual(commands,['zVERSION']);
  }
  for(const behavior of ['disconnect','stall'])await fixture(port=>assert.rejects(scanAttachment('127.0.0.1',port,Buffer.alloc(200_000),30)),{behavior});
});
