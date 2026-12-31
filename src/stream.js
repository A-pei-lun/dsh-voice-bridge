// Only newly acquired PCM is transferred. Never serialize recordings into a DSH turn.
async function invokeVoice(action,{mode='fast',id='',seq=0,pcm,signal}={}) {
  const response=await fetch('/api/voiceBridge/voice',{
    method:'POST',mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/octet-stream','X-QV-Version':'1','X-QV-Action':action,
      'X-QV-Id':id,'X-QV-Mode':mode,'X-QV-Seq':String(seq)},
    body:pcm,signal,keepalive:action==='cancel',
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok || !result) throw new Error(result?.error||`HTTP ${response.status}`);
  return result;
}

// 80 ms frames; there is only ever one outstanding decode. While it runs the
// microphone keeps appending, but no stale intermediate hypotheses are queued.
export class Dictation {
  constructor({mode,notify,complete,fail,transport=invokeVoice}) {
    Object.assign(this,{mode,notify,complete,fail,transport});
    this.id=crypto.randomUUID();this.abort=new AbortController();
    this.seq=0;this.frames=0;this.queue=[];this.before=[];this.stable='';this.live='';
  }
  async begin() {
    try {
      const info=await this.send('open');
      if(this.closed) return;
      this.ready=true;this.notify({ready:true,device:info.device,native:info.native});
      this.pump();
    } catch(e) {this.error(e)}
  }
  send(action,pcm) {
    return this.transport(action,{mode:this.mode,id:this.id,seq:this.seq,pcm,signal:this.abort.signal});
  }
  frame(samples) {
    if(this.closed||this.finishing) return;
    let power=0;
    for(const x of samples) power+=x*x;
    const rms=Math.sqrt(power/samples.length);
    const voiced=rms>=100;
    this.notify({level:Math.min(1,Math.sqrt(rms/2600)),seconds:++this.frames*.08});
    let seg=this.current;
    if (!seg) {
      if(!voiced) {
        this.before.push(samples);if(this.before.length>3)this.before.shift();
        return;
      }
      seg=this.current={data:this.before,sent:0,voice:0,silence:0,sealed:false};
      this.queue.push(seg);this.before=[];
    }
    seg.data.push(samples);
    if(voiced){seg.voice++;seg.silence=0;}else seg.silence++;
    const n=seg.data.length;
    if(seg.silence>=10 || (n>=120 && seg.silence>=5) || n>=250) {
      seg.sealed=true;this.current=null;
    }
    this.pump();
  }
  finish() {
    if(this.closed||this.finishing)return;
    this.finishing=true;
    if(this.current)this.current.sealed=true;
    this.pump();
  }
  async pump() {
    if(!this.ready||this.closed||this.inFlight) return;
    this.inFlight=true;
    try {
      while(!this.closed) {
        const seg=this.queue[0];
        if (!seg) {
          if(this.finishing) {
            await this.send('end');
            if(!this.closed){this.closed=true;this.complete(this.stable);}
          }
          return;
        }
        if (seg.sealed && seg.voice<2 && !seg.sent) {this.queue.shift();continue;}
        const count=seg.data.length;
        const interval=this.mode==='game' ? (seg.sent ? 32:16) : (seg.sent>125 ? 15:9);
        if(!seg.sealed && (seg.voice<2 || count-seg.sent<interval || seg.silence>=4 || this.finishing)) return;
        const final=seg.sealed;
        const pcm=new Int16Array((count-seg.sent)*1280);
        for(let i=seg.sent;i<count;i++) pcm.set(seg.data[i],(i-seg.sent)*1280);
        seg.sent=count;
        const result=await this.send(final?'final':'preview',pcm);
        if(this.closed) return;
        this.seq++;
        this.live=result.text.trim();
        if(final) {
          if(this.stable && /[a-z.!?]$/i.test(this.stable) && /^[a-z]/i.test(this.live)) this.stable+=' ';
          this.stable+=this.live;this.live='';this.queue.shift();
        }
        this.notify({stable:this.stable,live:this.live});
      }
    } catch(e) {this.error(e)}
    finally {this.inFlight=false;}
  }
  error(e) {
    if(this.closed)return;
    this.cancel();this.fail(e,this.stable+this.live);
  }
  cancel() {
    if(this.closed)return;
    this.closed=true;this.abort.abort();this.queue=[];this.before=[];this.current=null;
    void this.transport('cancel',{id:this.id,mode:this.mode}).catch(()=>{});
  }
}
