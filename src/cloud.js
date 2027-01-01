// HTTP stays on the authenticated DSH origin. Only open() on the host can
// dial the provider. Neither the selected model nor the chat draft is sent.
export async function invokeCloud(action,{id='',seq=0,pcm,signal,...data}={}) {
  const binary=['audio','finish','cancel'].includes(action);
  const timeout=AbortSignal.timeout(action==='finish'?22000:action==='open'?16000:9000);
  let response;
  try{
    response=await fetch('/api/voiceBridge/cloud',{
      method:'POST',mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'Content-Type':binary?'application/octet-stream':'application/json','X-QV-Version':'1',
        'X-QV-Action':action,'X-QV-Id':id,'X-QV-Seq':String(seq)},
      body:binary?pcm:JSON.stringify(data),keepalive:action==='cancel',
      signal:signal?AbortSignal.any([signal,timeout]):timeout,
    });
  }catch{throw new Error('无法连接本机云端识别服务，请检查 DSH 连接。')}
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw new Error(result?.error||'云端识别不可用，请检查插件和访问权限。');
  return result;
}

export class CloudDictation {
  constructor({options,notify,complete,fail,transport=invokeCloud}){
    // The recording never owns an API key. Snapshot the non-secret settings.
    const {region,language,polish}=options;
    Object.assign(this,{options:{region,language,polish},notify,complete,fail,transport});
    this.id=crypto.randomUUID();this.abort=new AbortController();this.seq=0;
    this.frames=0;this.queue=[];this.stable='';this.live='';
  }
  async begin(){
    if(this.closed||this.opened)return;
    this.opened=true;
    try{
      const response=await this.transport('open',{...this.options,id:this.id,signal:this.abort.signal});
      if(this.closed)return;
      if(!response.ready)throw new Error('云端识别未就绪。');
      this.ready=true;this.notify({ready:true});void this.pump();
    }catch(e){this.error(e)}
  }
  frame(samples){
    if(this.closed||this.finishing||this.frames>=1500)return;
    if(this.queue.length>=150)return this.error(new Error('云端连接过慢，已停止录音。'));
    let power=0;for(const x of samples)power+=x*x;
    this.notify({seconds:++this.frames*.08,level:Math.min(1,Math.sqrt(Math.sqrt(power/samples.length)/2600))});
    // Keep silence for server-side VAD. Never send an ever-growing recording.
    this.queue.push(samples);void this.pump();
  }
  finish(){
    if(this.closed||this.finishing)return;
    this.finishing=true;
    if(!this.frames)return this.error(new Error('录音为空，请重新录制。'));
    void this.pump();
  }
  async pump(){
    if(!this.ready||this.closed||this.busy)return;
    this.busy=true;
    try{
      while(!this.closed){
        const n=this.queue.length;
        if(!this.finishing&&n<2)return;
        let pcm;
        if(n){
          const frames=this.queue.splice(0,Math.min(n,6));
          pcm=new Int16Array(frames.reduce((s,v)=>s+v.length,0));
          let offset=0;for(const frame of frames){pcm.set(frame,offset);offset+=frame.length}
        }
        const result=await this.transport(n?'audio':'finish',{id:this.id,seq:this.seq++,pcm,signal:this.abort.signal});
        if(this.closed)return;
        if(typeof result.stable!=='string'||typeof result.live!=='string')throw new Error('云端识别返回了无效结果。');
        this.stable=result.stable;this.live=result.live;
        if(!n){
          this.closed=true;
          this.complete((this.stable+this.live).trim());return;
        }
        this.notify({stable:this.stable,live:this.live});
      }
    }catch(e){this.error(e)}finally{this.busy=false}
  }
  error(e){
    if(this.closed)return;
    this.cancel();this.fail(e,(this.stable+this.live).trim());
  }
  cancel(){
    if(this.closed)return;
    this.closed=true;this.queue=[];this.abort.abort();
    if(this.opened)void this.transport('cancel',{id:this.id}).catch(()=>{});
  }
}
