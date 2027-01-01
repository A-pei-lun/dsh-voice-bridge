import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {cloudService} from '../cloud.js';
import {CloudDictation,invokeCloud} from '../src/cloud.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const options={region:'cn-beijing',language:'zh-en',polish:'light'};
const dummy='fixture-do-not-log';
class SimulatedCloud extends EventTarget {
  constructor(){super();this.sent=[];this.readyState=0;this.bufferedAmount=0}
  open(){this.readyState=1;this.dispatchEvent(new Event('open'))}
  send(data){this.sent.push(typeof data==='string'?JSON.parse(data):Buffer.from(data))}
  close(){this.readyState=3;this.dispatchEvent(new Event('close'))}
  emit(event,sentence){
    const msg={header:{event,task_id:this.sent[0].header.task_id},payload:{output:{sentence}}};
    if(event==='task-failed')msg.header.error_message=dummy;
    this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(msg)}));
  }
  start(){this.open();this.emit('task-started')}
  result(text,final=false,id=1){this.emit('result-generated',{text,sentence_end:final,sentence_id:id})}
}

function setup(t){
  const db=new Map(),traffic=[],connections=[],responses=[];
  const store={
    async describeRecord(k){return {configured:db.has(k),kind:db.get(k)?.kind,writable:true}},
    async modifyRecord(k,fn){const v=await fn(db.get(k));db.set(k,v);return v},
    async readRecord(k){return db.get(k)},async deleteRecord(k){db.delete(k)},
  };
  const svc=cloudService({scope:'fixture',credentials:()=>store,connect:(url,key)=>{
    assert.equal(key,dummy);const ws=new SimulatedCloud();connections.push({url,ws});return ws;
  }});
  t.after(()=>svc.dispose());
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    assert.match(path,/^\/api\/(?:voiceBridge|qwenLocal)\/cloud$/);
    assert.equal(init.mode,'same-origin');assert.equal(init.redirect,'error');
    assert.ok(!JSON.stringify(init.headers).includes(dummy));
    traffic.push(init.headers['X-QV-Action']);
    if(traffic.at(-1)!=='save')assert.ok(!JSON.stringify(init.body??null).includes(dummy));
    const res=await svc.fetch(new Request('http://dsh.internal'+path,init));
    assert.equal(res.headers.get('cache-control'),'no-store');
    const body=await res.clone().text();responses.push(body);assert.ok(!body.includes(dummy));return res;
  });
  const save=()=>invokeCloud('save',{region:options.region,apiKey:dummy});
  return {db,traffic,connections,responses,store,svc,save};
}
function client(){
  const results=[],errors=[],previews=[];
  const stream=new CloudDictation({options,notify:v=>previews.push(v),complete:v=>results.push(v),fail:(e,partial)=>errors.push([e.message,partial])});
  return {results,errors,previews,stream};
}
test('credential actions stay local, are region-specific and never echo a key',async t=>{
  const {connections,db,store,save}=setup(t);
  assert.equal((await invokeCloud('status',options)).configured,false);
  await assert.rejects(invokeCloud('open',{...options,id:crypto.randomUUID()}),/API Key/);
  await assert.rejects(invokeCloud('save',{apiKey:'bad key',...options}));
  await assert.rejects(invokeCloud('save',{apiKey:dummy,region:'elsewhere'}));
  assert.equal(db.size,0);await save();
  assert.deepEqual([...db.keys()],['fixture/asr-cn-beijing']);
  assert.equal((await invokeCloud('status',options)).configured,true);
  assert.equal((await invokeCloud('status',{region:'ap-southeast-1'})).configured,false);
  await assert.rejects(invokeCloud('clear',options));assert.equal(db.size,1);
  await invokeCloud('clear',{region:options.region,confirm:true});assert.equal(db.size,0);
  store.modifyRecord=async()=>{throw new Error(dummy)};
  await assert.rejects(save(),/凭据存储/);assert.equal(connections.length,0);
});
test('PCM is ordered and unique; early stop flushes buffered audio then waits for final correction',async t=>{
  const {connections,save,traffic}=setup(t);await save();
  const {stream,results,errors}=client();const opened=stream.begin();
  for(let i=0;i<7;i++)stream.frame(new Int16Array(1280).fill(i));
  stream.finish();await tick();
  const [{url,ws}]=connections;assert.equal(url,'wss://cn-beijing.maas.qianwenaiapi.com/api-ws/v1/inference');
  ws.open();assert.equal(ws.sent.length,1);assert.equal(ws.sent[0].header.action,'run-task');
  assert.deepEqual(ws.sent[0].payload.parameters.language_hints,['zh','en']);
  assert.equal(ws.sent[0].payload.parameters.smooth_level,1);
  ws.emit('task-started');await opened;await tick();await tick();
  assert.deepEqual(traffic,['save','open','audio','audio','finish']);
  const bytes=Buffer.concat(ws.sent.slice(1,-1));assert.equal(bytes.length,7*2560);
  for(let i=0;i<7;i++)assert.equal(bytes.readInt16LE(i*2560),i);
  assert.equal(ws.sent.at(-1).header.action,'finish-task');
  ws.result('生桥');ws.result('声桥。',true);assert.deepEqual(results,[]);
  ws.emit('task-finished');await tick();await tick();
  assert.deepEqual(results,['声桥。']);assert.deepEqual(errors,[]);assert.equal(ws.readyState,3);
  assert.equal(connections.length,1);
});
test('preview is not the draft: cancel discards it, failure only offers manual recovery',async t=>{
  const {connections,save}=setup(t);await save();
  for(const cancel of [true,false]){
    const {stream,results,previews,errors}=client();const opened=stream.begin();await tick();
    const ws=connections.at(-1).ws;ws.start();await opened;
    ws.result('中间结果');stream.frame(Int16Array.of(3));stream.frame(Int16Array.of(4));await tick();await tick();
    assert.equal(previews.at(-1).live,'中间结果');assert.deepEqual(results,[]);
    if(cancel)stream.cancel();else {ws.emit('task-failed');stream.frame(Int16Array.of(1));stream.frame(Int16Array.of(2))}
    await tick();await tick();assert.equal(ws.readyState,3);assert.deepEqual(results,[]);
    assert.equal(errors.length,cancel?0:1);
    if(!cancel){assert.equal(errors[0][1],'中间结果');assert.ok(!errors[0][0].includes(dummy))}
  }
});
test('a second client cannot hijack a stream and a sequence gap closes it',async t=>{
  const {connections,save}=setup(t);await save();
  const id=crypto.randomUUID();const op=invokeCloud('open',{id,...options});await tick();
  const ws=connections[0].ws;ws.start();await op;
  await assert.rejects(invokeCloud('open',{id:crypto.randomUUID(),...options}),/操作/);
  await invokeCloud('cancel',{id:crypto.randomUUID()});assert.equal(ws.readyState,1);
  await assert.rejects(invokeCloud('audio',{id,seq:2,pcm:Int16Array.of(7)}),/顺序/);
  assert.equal(ws.readyState,3);assert.equal(connections.length,1);
});
test('abort while opening, stale results and unload never deliver a draft',async t=>{
  const {connections,save,svc}=setup(t);await save();
  const {stream,results,errors}=client();const before=stream.begin();await tick();
  stream.cancel();await before;await tick();assert.equal(connections[0].ws.readyState,3);
  assert.deepEqual(results,[]);assert.deepEqual(errors,[]);
  const open=invokeCloud('open',{...options,id:crypto.randomUUID()});await tick();svc.dispose();
  await assert.rejects(open,/取消/);assert.equal(connections.at(-1).ws.readyState,3);
});
test('metadata limit, invalid region and cross-site calls are rejected before opening',async t=>{
  const {connections,svc,save}=setup(t);await save();
  const headers={'Content-Type':'application/json','X-QV-Version':'1','X-QV-Action':'clear','Sec-Fetch-Site':'cross-site'};
  const request=new Request('http://dsh.internal/cloud',{method:'POST',headers,body:JSON.stringify({...options,confirm:true})});
  assert.equal((await svc.fetch(request)).status,400);
  await assert.rejects(invokeCloud('save',{region:options.region,apiKey:'a'.repeat(4000)}));
  await assert.rejects(invokeCloud('open',{...options,id:crypto.randomUUID(),region:'__proto__'}));
  assert.equal(connections.length,0);assert.equal((await invokeCloud('status',options)).configured,true);
});

test('handshake deadline closes the socket and releases the slot without any audio',async t=>{
  const {connections,save}=setup(t);await save();
  const callbacks=new Map();const timeout=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms!==12000)return timeout(fn,ms,...args);
    const token=timeout(fn,ms,...args);callbacks.set(ms,()=>{clearTimeout(token);fn()});return token;
  });
  const {stream,errors,results}=client();const opened=stream.begin();await tick();
  stream.frame(new Int16Array(1280));callbacks.get(12000)();await opened;
  assert.match(errors[0][0],/超时/);assert.deepEqual(results,[]);
  assert.equal(connections[0].ws.readyState,3);assert.deepEqual(connections[0].ws.sent,[]);
  assert.equal((await invokeCloud('status',options)).busy,false);
});

// Optional integration: use only an already installed development server library.
// The native client still builds its own handshake, but connects to loopback.
test('native WebSocket sends Bearer header and binary PCM through a loopback provider',{timeout:6500},async t=>{
  const require=createRequire(new URL('../../../source/packages/api/gateway/package.json',import.meta.url));
  let Server;
  try{Server=require('ws').WebSocketServer}catch{return t.skip('No local WebSocket server fixture')}
  const server=new Server({host:'127.0.0.1',port:0});await once(server,'listening');
  const loopback='ws://127.0.0.1:'+server.address().port+'/test';
  const Native=globalThis.WebSocket;let auth=false,regionOK=false,binary,run;
  t.mock.method(globalThis,'WebSocket',function(url,init){
    regionOK=url==='wss://ap-southeast-1.maas.qianwenaiapi.com/api-ws/v1/inference';
    return new Native(loopback,init);
  });
  server.on('connection',(client,req)=>{
    auth=req.headers.authorization==='Bearer '+dummy && req.url==='/test';
    client.on('message',(data,isBinary)=>{
      if(isBinary){binary=Buffer.from(data);return}
      const msg=JSON.parse(data.toString());
      const emit=(event,sentence)=>client.send(JSON.stringify({header:{event,task_id:msg.header.task_id},payload:{output:{sentence}}}));
      if(msg.header.action==='run-task'){run=msg.payload;emit('task-started')}
      else if(msg.header.action==='finish-task'){
        emit('result-generated',{sentence_id:1,sentence_end:true,text:'本机环回。'});emit('task-finished');
      }
    });
  });
  const svc=cloudService({scope:'fixture',credentials:()=>({readRecord:async key=>{
    assert.equal(key,'fixture/asr-ap-southeast-1');return {kind:'api-key',key:dummy};
  }})});
  t.after(async()=>{svc.dispose();for(const c of server.clients)c.terminate();await new Promise(resolve=>server.close(resolve))});
  t.mock.method(globalThis,'fetch',(path,init)=>svc.fetch(new Request('http://dsh.internal'+path,init)));
  const id=crypto.randomUUID();
  await invokeCloud('open',{id,...options,region:'ap-southeast-1'});
  const pcm=new Int16Array(1280).fill(-1234);
  await invokeCloud('audio',{id,seq:0,pcm});
  const final=await invokeCloud('finish',{id,seq:1});
  assert.equal(auth,true);assert.equal(regionOK,true);assert.equal(run.model,'qwen-audio-4-asr-streaming');
  assert.deepEqual(binary,Buffer.from(pcm.buffer));assert.deepEqual(final,{stable:'本机环回。',live:''});
});
