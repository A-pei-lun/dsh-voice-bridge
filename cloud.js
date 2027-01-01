// Only the local DSH owner can reach an exact connection.fetch route. The
// browser supplies PCM, never a destination or an arbitrary credential name.
import {randomUUID} from 'node:crypto';
import {AsrProtocol} from './cloud-asr.js';

const endpoints=new Map([
  ['cn-beijing','wss://cn-beijing.maas.qianwenaiapi.com/api-ws/v1/inference'],
  ['ap-southeast-1','wss://ap-southeast-1.maas.qianwenaiapi.com/api-ws/v1/inference'],
]);
const validId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const MAX_PCM=120*32000, MAX_CHUNK=2560*6;
class PublicError extends Error {
  constructor(message,status=400){super(message);this.status=status}
}
const invalid=()=>new PublicError('云端识别请求格式不正确。');
const cancelled=()=>new PublicError('云端识别已取消。',409);
const disconnected=()=>new PublicError('千问连接中断，请检查网络、地域和 API Key。',502);
const noKey=()=>new PublicError('请先为所选地域配置千问 API Key。',409);
const validKey=value=>typeof value==='string' && /^[\x21-\x7e]{8,512}$/.test(value);
const dial=(url,key)=>new WebSocket(url,{headers:{Authorization:`Bearer ${key}`}});

// One streaming task per host. The client polls the latest hypothesis with
// each ordered audio write; finish is a barrier, not a guess from a preview.
class SpeechTask {
  constructor(id,options,release){
    this.id=id;this.release=release;
    this.protocol=new AsrProtocol({...options,taskId:randomUUID()});
    this.phase='opening';this.seq=0;this.bytes=0;
    this.result={stable:'',live:''};
    this.limit=setTimeout(()=>this.close(new PublicError('云端录音已超时。',408)),155000);
    this.limit.unref?.();
  }
  wait(ms,signal,reason){
    return new Promise((resolve,reject)=>{
      const abort=()=>this.close(cancelled());
      const timer=setTimeout(()=>this.close(new PublicError(reason,504)),ms);
      this.settle=(error,value)=>{
        this.settle=null;clearTimeout(timer);signal?.removeEventListener('abort',abort);
        if(error)reject(error);else resolve(value);
      };
      if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    });
  }
  idle(){
    clearTimeout(this.expiry);
    this.expiry=setTimeout(()=>this.close(new PublicError('未收到新的音频，云端识别已停止。',408)),9000);
    this.expiry.unref?.();
  }
  close(error){
    if(this.phase==='closed')return;
    this.phase='closed';clearTimeout(this.expiry);clearTimeout(this.limit);
    this.release(this,error);
    this.settle?.(error,this.result);
    try{this.socket?.close()}catch{}
    this.socket=null;this.result=null;this.protocol=null;
  }
  send(data){
    if(this.socket?.readyState!==1 || this.socket.bufferedAmount>32000*5)throw disconnected();
    try{this.socket.send(data)}catch{throw disconnected()}
  }
  receive(data){
    if(this.phase==='closed')return;
    try{
      if(typeof data!=='string'||data.length>512*1024)throw invalid();
      const {event,stable,live}=this.protocol.receive(JSON.parse(data));
      if(event==='ignore')return;
      if(event==='started' && this.phase==='opening'){
        this.phase='active';this.idle();this.settle(null,{ready:true});return;
      }
      if(this.phase==='opening'||(event!=='result'&&event!=='finished'))throw invalid();
      if(typeof stable!=='string'||typeof live!=='string'||stable.length+live.length>64000)throw invalid();
      this.result={stable,live};
      if(event==='finished'){
        if(this.phase!=='finishing')throw disconnected();
        this.close();
      }
    }catch(e){this.close(e?.cloudSafe?new PublicError(e.message,502):disconnected())}
  }
  start(signal,readKey,connect,url){
    const ready=this.wait(12000,signal,'连接千问超时，请检查网络、地域和 API Key。');
    void (async()=>{
      const record=await readKey();
      if(this.phase==='closed')return;
      if(record?.kind!=='api-key'||!validKey(record.key))throw noKey();
      const ws=this.socket=connect(url,record.key);
      ws.addEventListener('open',()=>{
        if(this.phase!=='opening')return;
        try{this.send(JSON.stringify(this.protocol.start()))}catch{this.close(disconnected())}
      });
      ws.addEventListener('message',e=>this.receive(e.data));
      ws.addEventListener('error',()=>this.close(disconnected()));
      ws.addEventListener('close',()=>this.close(disconnected()));
    })().catch(e=>this.close(e instanceof PublicError?e:disconnected()));
    return ready;
  }
  feed(action,seq,pcm,signal){
    if(this.phase!=='active'||seq!==this.seq++ ||signal?.aborted){
      this.close(cancelled());throw new PublicError('录音片段顺序发生变化，请重新录制。',409);
    }
    try{
      if(action==='audio'){
        if(!pcm.length||pcm.length%2||pcm.length>MAX_CHUNK||(this.bytes+=pcm.length)>MAX_PCM)throw invalid();
        this.send(pcm);this.idle();return this.result;
      }
      if(action!=='finish'||!this.bytes||pcm.length)throw invalid();
      this.phase='finishing';clearTimeout(this.expiry);
      const done=this.wait(18000,signal,'等待云端定稿超时，未自动插入草稿。');
      try{this.send(JSON.stringify(this.protocol.finish()))}catch{this.close(disconnected())}
      return done;
    }catch(e){this.close(cancelled());throw e}
  }
}

async function body(req,max){
  const chunks=[];let size=0;
  if(req.body)for await(const c of req.body){
    if((size+=c.byteLength)>max)throw new PublicError('云端请求过大。',413);
    chunks.push(c);
  }
  if(req.signal.aborted)throw cancelled();
  return Buffer.concat(chunks,size);
}

export function cloudService({credentials,scope,connect=dial}){
  let task,closed=false,lastError,changing=false;
  const reply=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store'}});
  function release(current,error){
    if(task===current){task=null;lastError=error?{id:current.id,error}:null}
  }
  async function handle(req){
    const h=req.headers,action=h.get('x-qv-action'),id=h.get('x-qv-id');
    if(closed)throw cancelled();
    if(req.method!=='POST'||h.get('x-qv-version')!=='1'||(h.has('sec-fetch-site')&&h.get('sec-fetch-site')!=='same-origin'))throw invalid();
    if(['audio','finish','cancel'].includes(action)){
      if(h.get('content-type')!=='application/octet-stream'||!validId.test(id))throw invalid();
      const pcm=await body(req,action==='audio'?MAX_CHUNK:0);
      if(action==='cancel'){
        if(task?.id===id)task.close(cancelled());
        return {ok:true};
      }
      const raw=h.get('x-qv-seq');
      if(!/^\d{1,5}$/.test(raw))throw invalid();
      if(!task||id!==task.id)throw lastError?.id===id?lastError.error:cancelled();
      return task.feed(action,Number(raw),pcm,req.signal);
    }
    if(h.get('content-type')!=='application/json'||!['status','save','clear','open'].includes(action))throw invalid();
    const bytes=await body(req,2048);
    let data;
    try{data=JSON.parse(bytes.toString('utf8'))}catch{throw invalid()}
    if(!endpoints.has(data?.region))throw invalid();
    const {region,language,polish}=data;
    const key=`${scope}/asr-${region}`;
    const store=credentials();
    if(!store)throw new PublicError('当前 DSH 没有可用的凭据存储，无法使用云端识别。',503);
    if(action==='status'){
      const info=await store.describeRecord(key);
      return {configured:info.configured && info.kind==='api-key',writable:!!info.writable,busy:!!task||changing};
    }
    if(closed)throw cancelled();
    if(changing||task)throw new PublicError('另一项云端操作正在进行，请先结束再试。',409);
    if(action==='open'){
      if(!validId.test(id)||!['auto','zh','en','zh-en','ja','ko'].includes(language)||!['off','light','smart'].includes(polish))throw invalid();
      task=new SpeechTask(id,{language,polish},release);
      lastError=null;
      return task.start(req.signal,()=>store.readRecord(key),connect,endpoints.get(region));
    }
    changing=true;
    try{
      const info=await store.describeRecord(key);
      if(closed||req.signal.aborted)throw cancelled();
      if(!info.writable||(info.configured&&info.kind!=='api-key'))throw new PublicError('当前凭据不可编辑。',403);
      if(action==='clear'){
        if(data.confirm!==true)throw invalid();
        await store.deleteRecord(key);
      }else{
        const value=typeof data.apiKey==='string'?data.apiKey.trim():'';
        if(!validKey(value))throw new PublicError('请填写有效的 API Key，不要包含空格或换行。');
        await store.modifyRecord(key,async()=>({kind:'api-key',key:value}));
      }
      return {configured:action==='save',writable:true,busy:false};
    }finally{changing=false}
  }
  return {
    async fetch(req){
      try{return reply(await handle(req))}
      catch(e){return e instanceof PublicError?reply({error:e.message},e.status):reply({error:'云端识别服务暂不可用，请检查本机凭据存储。'},503)}
    },
    dispose(){closed=true;task?.close(cancelled());lastError=null},
  };
}

export function mountCloud(ctx,scope,path){
  const service=cloudService({credentials:()=>ctx.get('credentials'),scope});
  ctx.effect(()=>()=>service.dispose(),'VoiceBridge: cloud session');
  ctx.effect(()=>ctx.connection.fetch.register({path,methods:['POST'],requestBody:'streaming',fetch:service.fetch}),
    'VoiceBridge: owner-only ASR');
}
