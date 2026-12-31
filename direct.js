// DSH 0.4.0-alpha.1 projects ALL file blocks to read-only file descriptions.
// Keep durable references in DSH. Only the selected user recording in this turn
// is materialized as an audio part in pi-ai's per-request onPayload callback.
import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';

// Select the input schema by the dispatched API, never by provider or model name.
// https://developers.openai.com/api/docs/guides/audio-understanding
// https://developers.openai.com/api/docs/guides/audio-chat-completions
const protocols=new Map([
  ['openai-responses','audio_url'],
  ['openai-codex-responses','audio_url'],
  ['azure-openai-responses','audio_url'],
  ['openai-completions','input_audio'],
  ['google-generative-ai','inlineData'],
]);
const audioName=/^原声直传-\d{1,3}s-[a-f0-9]{16}\.wav$/;
const MAX=44+120*32000;
const unavailable='当前通道无法直传音频，请改用极速或游戏模式。';
const expired='这段原声已失效或来自另一会话，未发送。请重新录音。';
const invalid='原声附件无效，未发送。请删除后重新录音。';

export function parseWave(bytes) {
  if(bytes.length<=44 || bytes.length>MAX || bytes.length%2 || bytes.toString('ascii',0,4)!=='RIFF' ||
    bytes.readUInt32LE(4)!==bytes.length-8 || bytes.toString('ascii',8,16)!=='WAVEfmt ' ||
    bytes.readUInt32LE(16)!==16 || bytes.readUInt16LE(20)!==1 || bytes.readUInt16LE(22)!==1 ||
    bytes.readUInt32LE(24)!==16000 || bytes.readUInt32LE(28)!==32000 || bytes.readUInt16LE(32)!==2 ||
    bytes.readUInt16LE(34)!==16 || bytes.toString('ascii',36,40)!=='data' || bytes.readUInt32LE(40)!==bytes.length-44)
    throw new Error(invalid);
  return bytes;
}

async function loadWave(attachments,ref,signal) {
  const parts=[];
  let n=0;
  for await(const part of attachments.readFileStream(ref,signal)) {
    signal?.throwIfAborted();
    n+=part.byteLength;
    if(n>ref.bytes||n>MAX)throw new Error(invalid);
    parts.push(part);
  }
  if(n!==ref.bytes)throw new Error(invalid);
  return parseWave(Buffer.concat(parts,n)).toString('base64');
}

// Only exact, one-use placeholders created inside the adapter view are eligible.
// Never parse paths, URLs, pasted text or a tool result as an audio source.
export function audioPayload(payload,api,parts) {
  const wire=protocols.get(api);
  if(!wire)throw new Error(unavailable);
  const google=wire==='inlineData';
  const key=google?'contents':wire==='input_audio'?'messages':'input';
  const field=google?'parts':'content';
  if(!Array.isArray(payload?.[key]))throw new Error(unavailable);
  const pending=new Map(parts);
  const messages=payload[key].map(message=>{
    if(message.role!=='user'||!Array.isArray(message[field]))return message;
    return {...message,[field]:message[field].map(item=>{
      if(!pending.has(item.text) || (!google && !['input_text','text'].includes(item.type)))return item;
      const data=pending.get(item.text);pending.delete(item.text);
      if(google)return {inlineData:{mimeType:'audio/wav',data}};
      if(wire==='audio_url')return {type:'input_audio',audio_url:`data:audio/wav;base64,${data}`};
      return {type:'input_audio',input_audio:{format:'wav',data}};
    })};
  });
  if(pending.size)throw new Error('没有找到对应的音频位置，已中止请求。');
  return {...payload,[key]:messages};
}

// Preserve the current provider, endpoint, retry chain, tool history and SDK.
// pi-ai has a public onPayload option but DSH does not yet expose it. Scope
// the compatibility bridge to a single adapter instance, never global fetch.
function bridge(adapter,scope) {
  const own=Object.getOwnPropertyDescriptor(adapter,'streamWithSnapshot');
  const original=adapter.streamWithSnapshot;
  function stream(options,snapshot) {
    const ticket=scope.getStore();
    if(!ticket || options.sessionId!==ticket.sessionId || options.purpose!==undefined ||
      ticket.model!==options.model || ticket.provider!==options.provider) return original.call(this,options,snapshot);
    const models=snapshot.models;
    const selected=models.getModel(options.provider,options.model);
    if(!selected|| (ticket.clips.size && !protocols.has(selected.api)))throw new Error(unavailable);
    const messages=options.messages.map(m=>{
      if(!ticket.markers.has(m.id))return m;
      const markers=ticket.markers.get(m.id);
      return {...m,content:m.content.map((b,i)=>{
        if(!markers.has(i))return b;
        const {expected,text}=markers.get(i);
        if(b.type!=='text'||b.text!==expected)throw new Error('原声附件位置发生变化，已中止请求。');
        return {type:'text',text};
      })};
    });
    if(!ticket.clips.size)return original.call(this,{...options,messages},snapshot);
    const view=Object.create(models);
    view.streamSimple=(model,context,options)=>models.streamSimple(model,context,{
      ...options,
      onPayload:async(payload,destination)=>{
        if(model.id!==ticket.model || model.provider!==ticket.provider || model.api!==selected.api)throw new Error(unavailable);
        const base=await options?.onPayload?.(payload,destination)??payload;
        const audio=new Map();
        for(const [tag,ref] of ticket.clips)audio.set(tag,await loadWave(ticket.attachments,ref,options.signal));
        return audioPayload(base,model.api,audio);
      },
    });
    return original.call(this,{...options,messages},{...snapshot,models:view});
  }
  if(typeof original!=='function'||!Object.isExtensible(adapter))throw new Error(unavailable);
  Object.defineProperty(adapter,'streamWithSnapshot',{value:stream,writable:true,configurable:true});
  return ()=>{
    if(adapter.streamWithSnapshot!==stream)return;
    if(own)Object.defineProperty(adapter,'streamWithSnapshot',own);
    else delete adapter.streamWithSnapshot;
  };
}

function fail(message){return (async function*(){yield {type:'finish',reason:{kind:'error',failure:{code:'UNSUPPORTED_CONTENT',message}}}})()}

// Explain this explicit relay rejection without retrying or changing providers.
function explainRejection(step){
  const chunk=step.value,reason=chunk?.reason,failure=reason?.failure;
  if(chunk?.type!=='finish'||reason?.kind!=='error'||!failure?.message?.includes('subscription_sharing_unsupported_capability')||
    !failure.message.includes('input_audio'))return step;
  const message='当前订阅共享通道不支持原声直传（input_audio）。请手动选择支持音频的通道，或用极速 / 游戏重新录音。未自动转写或改道。';
  return {...step,value:{...chunk,reason:{...reason,failure:{...failure,message}}}};
}

export function directService(ctx) {
  const issued=new Map(),bindings=new Map(),scope=new AsyncLocalStorage();
  const adapterFor=provider=>ctx.llm.adapters?.get(provider)?.adapter;
  function probe({provider,model}) {
    const adapter=adapterFor(provider);
    if(typeof adapter?.streamWithSnapshot!=='function'||typeof adapter.current!=='function')return {supported:false};
    const models=adapter.current()?.models;
    const api=models?.getModel(provider,model)?.api;
    const supported=typeof models?.streamSimple==='function' && protocols.has(api) && Object.isExtensible(adapter) && !!ctx.get('attachments');
    return {api,supported,audioField:supported?protocols.get(api):undefined};
  }
  function issue(meta) {
    if(!probe(meta).supported)throw new Error(unavailable);
    const {sessionId,bytes,digest}=meta;
    if(!Number.isSafeInteger(bytes)||bytes<=44||bytes>MAX||bytes%2||typeof sessionId!=='string'||
      !sessionId || sessionId.length>200 || !/^[a-f0-9]{64}$/.test(digest))throw new Error(invalid);
    const name=`原声直传-${Math.ceil((bytes-44)/32000)}s-${randomUUID().replaceAll('-','').slice(0,16)}.wav`;
    if(issued.size>=512)issued.delete(issued.keys().next().value);
    issued.set(name,{sessionId,bytes,attachmentId:`sha256:${digest}`,until:Date.now()+24*3600000});
    return {name};
  }
  function around(options,next) {
    if(options.purpose!==undefined || !options.sessionId)return next();
    const markers=new Map(),clips=new Map();
    let answered=false, total=0, newerUser=false;
    const grants=[];
    for(let i=options.messages.length-1;i>=0;i--){
      const m=options.messages[i];
      if(m.role==='assistant' && !m.content.some(b=>b.type==='tool-call'))answered=true;
      if(m.role!=='user'||m.source?.kind!=='user'||!m.id)continue;
      for(let j=0;j<m.content.length;j++) {
        const b=m.content[j];
        if(b.type!=='file'||!audioName.test(b.attachment.name))continue;
        const ref=b.attachment;
        let text='[之前的语音消息，音频未重复发送]';
        const grant=issued.get(ref.name);
        // A new message after an unsuccessful attempt must not replay its audio.
        // Multiple fresh inputs batched before the first dispatch remain eligible.
        if(!answered && !(newerUser && (!grant || grant.messageId))){
          if(!grant||grant.sessionId!==options.sessionId||grant.until<Date.now()||grant.bytes!==ref.bytes||grant.attachmentId!==ref.attachmentId)return fail(expired);
          if(grant.messageId && grant.messageId!==m.id)return fail(expired);
          if(grant.provider && (grant.provider!==options.provider||grant.model!==options.model))return fail('会话已更换模型，未再次转发原声。请重新录制。');
          grants.push({grant,id:m.id});
          if((total+=ref.bytes)>MAX*3)return fail('一次请求中的语音过长，请分开发送。');
          text=`[qv-audio:${randomUUID()}]`;
          clips.set(text,ref);
        }
        if(!markers.has(m.id))markers.set(m.id,new Map());
        markers.get(m.id).set(j,{expected:ctx.llm.fileRequestText(ref),text});
      }
      newerUser=true;
    }
    if(!markers.size)return next();
    const adapter=adapterFor(options.provider);
    if(clips.size && !probe(options).supported)return fail(unavailable);
    if(typeof adapter?.streamWithSnapshot!=='function' || typeof adapter.current!=='function')return next();
    try{if(!bindings.has(adapter))bindings.set(adapter,bridge(adapter,scope))}
    catch{return clips.size?fail(unavailable):next()}
    for(const {grant,id} of grants)Object.assign(grant,{provider:options.provider,model:options.model,messageId:id});
    const ticket={model:options.model,provider:options.provider,sessionId:options.sessionId,markers,clips,attachments:ctx.attachments};
    const source=scope.run(ticket,next);
    return { [Symbol.asyncIterator]() {
      const iterator=scope.run(ticket,()=>source[Symbol.asyncIterator]());
      return {
        async next(){const step=await scope.run(ticket,()=>iterator.next());return clips.size?explainRejection(step):step},
        return:async()=>iterator.return?.()??{done:true},
      };
    }};
  }
  const dispose=()=>{for(const release of bindings.values())release();bindings.clear();issued.clear();scope.disable()};
  return {probe,issue,around,dispose};
}

export function mountDirect(ctx) {
  const direct=directService(ctx);
  ctx.effect(()=>direct.dispose,'qv: direct voice');
  ctx.on('llm/stream',direct.around);
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/voiceBridge/direct',methods:['POST'],requestBody:'streaming',
    async fetch(req){
      const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
      if(req.headers.get('content-type')!=='application/json'||req.headers.get('x-qv-version')!=='1')return reply({error:invalid},415);
      let bytes=0;const chunks=[];
      try{
        if(req.body)for await(const c of req.body){if((bytes+=c.byteLength)>4096)return reply({error:invalid},413);chunks.push(c)}
        const meta=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(!meta||typeof meta.provider!=='string'||typeof meta.model!=='string')return reply({error:unavailable},400);
        if(meta.action==='probe')return reply(direct.probe(meta));
        if(meta.action==='issue')return reply(direct.issue(meta));
        return reply({error:invalid},400);
      }catch{return reply({error:unavailable},400)}
    }}),'qv: direct audio declarations');
}
