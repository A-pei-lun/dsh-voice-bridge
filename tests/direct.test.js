import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {audioPayload,parseWave,directService} from '../direct.js';
import {waveBlob,VoiceNote} from '../src/voice-note.js';

test('direct capture keeps pauses and PCM, clips at 120s; cancel produces no draft', async()=>{
  const got=[];
  const create=()=>new VoiceNote({notify(){},complete:b=>got.push(b),fail:assert.fail});
  const a=create();a.begin();a.frame(Int16Array.of(13,-17,0));a.cancel();a.finish();
  assert.equal(got.length,0);
  const b=create();b.begin();b.frame(Int16Array.of(13,-17,0));b.frame(Int16Array.of(0,1));b.finish();
  const bytes=parseWave(Buffer.from(await got[0].arrayBuffer()));
  assert.deepEqual([...bytes.subarray(44)],[13,0,239,255,0,0,0,0,1,0]);
  assert.equal(waveBlob([new Int16Array(16000*121)]).size,44+120*32000);
  bytes[22]=2;assert.throws(()=>parseWave(bytes));assert.throws(()=>waveBlob([]));
});

test('only the expected user part is replaced; missing locations and unknown APIs fail closed',()=>{
  const tags=new Map([['tag','d2F2']]);
  const msg={role:'user',parts:[{text:'hello'},{text:'tag'}]};
  const p=audioPayload({contents:[msg]},'google-generative-ai',tags);
  assert.deepEqual(p.contents[0].parts,[{text:'hello'},{inlineData:{data:'d2F2',mimeType:'audio/wav'}}]);
  assert.equal(msg.parts[1].text,'tag');
  assert.throws(()=>audioPayload({contents:[{...msg,role:'model'}]},'google-generative-ai',tags));
  assert.throws(()=>audioPayload({input:[]},'openai-responses',tags));
  assert.throws(()=>audioPayload({},'unavailable',tags));
});

test('Responses variants inline WAV parts in order, preserving non-audio content',()=>{
  const audio=new Map([['first','AQI='],['second','AwQ=']]);
  const image={type:'input_image',image_url:'data:image/png;base64,AA=='};
  const text={type:'input_text',text:'next'};
  const content=[{type:'input_text',text:'first'},image,text,{type:'input_text',text:'second'}];
  const payload={input:[{role:'user',content}],stream:true};
  for(const api of ['openai-responses','azure-openai-responses','openai-codex-responses']){
    const out=audioPayload(payload,api,audio);
    assert.deepEqual(out.input[0].content,[{type:'input_audio',audio_url:'data:audio/wav;base64,AQI='},image,text,
      {type:'input_audio',audio_url:'data:audio/wav;base64,AwQ='}]);
    assert.equal(out.stream,true);assert.equal(content[0].text,'first');
  }
});

function mockResponse(){
  const id='resp_fixture';
  const item={type:'message',role:'assistant',id:'msg_fixture',content:[{type:'output_text',text:'ok',annotations:[]}]};
  const events=[{type:'response.created',response:{id}},
    {type:'response.output_item.added',output_index:0,item},
    {type:'response.output_item.done',output_index:0,item},
    {type:'response.completed',response:{id,status:'completed',output:[item],usage:{input_tokens:3,output_tokens:1,total_tokens:4}}}];
  return new Response(events.map(e=>`data: ${JSON.stringify(e)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}});
}

// Exercise the actual installed DSH and SDK in an isolated test process. The
// dummy provider has no credentials, uses a loopback URL and a fake transport.
const pkg=new URL('../../../source/packages/llm/llm-pi-ai/package.json',import.meta.url);
const installed=existsSync(pkg);
const cases=[
  {api:'openai-responses',provider:'fixture-a',audioOnly:true},
  {api:'openai-responses',provider:'voice-fixture'},
  {api:'openai-responses',provider:'fixture-b',reject:true},
  {api:'openai-completions',provider:'fixture-a',reject:true},
];
for(const {api,provider,audioOnly,reject} of cases)test(`${provider} / ${api}: isolated SDK HTTP body`,{skip:!installed},async t=>{
  const req=createRequire(pkg),load=id=>import(pathToFileURL(req.resolve(id)));
  const {Context}=await load('@deepseek-ai/cordis');
  const {LlmRuntime,markAgentLoopRequest,createUserMessage}=await load('@deepseek-ai/dsh-llm');
  const pi=await import(new URL('./lib/index.js',pkg));
  const ctx=new Context(),requests=[];
  t.after(()=>ctx.fiber.dispose());
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push({url:String(url),body:JSON.parse(init.body)});
    if(!reject)return mockResponse();
    return Response.json({error:{code:'subscription_sharing_unsupported_capability',message:'SIWC subscription sharing does not support input_audio',type:'invalid_request_error'}},{status:400});
  });
  const data=Buffer.from(await waveBlob([Int16Array.of(1,2,3,4)]).arrayBuffer());
  const digest=createHash('sha256').update(data).digest('hex');
  let reads=0;
  ctx.provide('attachments',{fileHostPath(){},async *readFileStream(){reads++;yield data.subarray(0,10);yield data.subarray(10)}});
  await ctx.plugin(LlmRuntime);
  const model='gpt-6.3-astra',sessionId='voice-session';
  const route={provider,model};
  await ctx.plugin(pi,{providers:{[provider]:{api,baseURL:'http://127.0.0.1:9/v1',models:[{id:model,contextWindow:8192,maxTokens:1024}]}}});
  const adapter=ctx.llm.adapters.get(provider).adapter;
  adapter.config.resolveApiKey=async()=>'test-only';
  const original=adapter.streamWithSnapshot;
  const svc=directService(ctx);
  ctx.on('llm/stream',svc.around);
  const responses=api==='openai-responses';
  assert.deepEqual(svc.probe(route),{api,supported:true,audioField:responses?'audio_url':'input_audio'});
  const {name}=svc.issue({...route,sessionId,bytes:data.length,digest});
  const ref={attachmentId:`sha256:${digest}`,name,bytes:data.length};
  const text={type:'text',text:'hello'};
  const user=(...content)=>createUserMessage({content,source:{kind:'user'}});
  const msg=user(...(audioOnly?[]:[text]),{type:'file',attachment:ref});
  async function run(messages,extra={}){
    const prepared=await ctx.llm.prepareCall(route);
    const options=markAgentLoopRequest(Object.freeze({...prepared.config,messages:Object.freeze(messages),sessionId,...extra}));
    return (await Array.fromAsync(prepared.stream(options))).at(-1)?.reason;
  }
  const bad=await run([msg],{sessionId:'elsewhere'});
  assert.equal(bad.failure.code,'UNSUPPORTED_CONTENT');
  await run([user({type:'file',attachment:{...ref,bytes:9}})]);
  assert.equal(requests.length,0);
  const result=await run([msg]);
  assert.equal(requests.length,1,JSON.stringify(result));
  const {body,url}=requests[0];
  assert.equal(url,'http://127.0.0.1:9/v1/'+(api==='openai-responses'?'responses':'chat/completions'));
  assert.equal(body.model,model);
  const encoded=data.toString('base64');
  assert.deepEqual((responses?body.input:body.messages).at(-1).content,[
    ...(audioOnly?[]:[{type:responses?'input_text':'text',text:'hello'}]),
    responses?{type:'input_audio',audio_url:`data:audio/wav;base64,${encoded}`}
      :{type:'input_audio',input_audio:{format:'wav',data:encoded}}]);
  assert.equal(JSON.stringify(body).split(encoded).length,2);
  assert.ok(!JSON.stringify(body).includes(name));
  if(reject)assert.match(result.failure.message,/订阅共享通道不支持原声直传/);
  else assert.equal(result.kind,'stop',JSON.stringify(result));
  assert.equal(msg.content.at(-1).type,'file');
  await run([msg,user(text)]);
  assert.ok(!JSON.stringify(requests.at(-1).body).includes(name));
  await run([msg],{purpose:'title'});
  await run([user({type:'file',attachment:{...ref,name:'regular.wav'}})]);
  assert.equal(reads,1);
  assert.equal(requests.length,4);
  assert.ok(requests.slice(1).every(r=>!JSON.stringify(r.body).includes('input_audio')&&!JSON.stringify(r.body).includes(encoded)));
  svc.dispose();assert.equal(adapter.streamWithSnapshot,original);
});
