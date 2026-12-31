// Record the sound itself, including pauses. Both modes share only the mic
// front-end. Raw voice notes never open a recognizer or send preview packets.
export function waveBlob(frames) {
  const n=Math.min(120*16000,frames.reduce((s,v)=>s+v.length,0));
  if(!n)throw new Error('录音为空，请重新录制。');
  const out=new ArrayBuffer(44+2*n),v=new DataView(out);
  const ascii=(i,t)=>{for(const c of t)v.setUint8(i++,c.charCodeAt(0))};
  const uint=(i,x)=>v.setUint32(i,x,true),short=(i,x)=>v.setUint16(i,x,true);
  ascii(0,'RIFF');uint(4,36+2*n);ascii(8,'WAVEfmt ');uint(16,16);short(20,1);short(22,1);
  uint(24,16000);uint(28,32000);short(32,2);short(34,16);ascii(36,'data');uint(40,2*n);
  const samples=new Int16Array(out,44,n);
  let i=0;
  for(const a of frames){const used=Math.min(n-i,a.length);samples.set(a.subarray(0,used),i);i+=used;if(i===n)break;}
  return new Blob([out],{type:'audio/wav'});
}

export class VoiceNote {
  constructor({notify,complete,fail}) {Object.assign(this,{notify,complete,fail});this.frames=[];}
  begin() {this.notify({ready:true})}
  frame(samples) {
    if(this.closed||this.frames.length>=1500)return;
    this.frames.push(samples);
    let power=0;for(const x of samples)power+=x*x;
    this.notify({level:Math.min(1,Math.sqrt(Math.sqrt(power/samples.length)/2600)),seconds:this.frames.length*.08});
  }
  finish() {
    if(this.closed)return;
    try{const wav=waveBlob(this.frames);this.frames=[];this.complete(wav)}catch(e){this.error(e)}
  }
  error(e){if(!this.closed){this.cancel();this.fail(e,'')}}
  cancel(){this.closed=true;this.frames=[]}
}

async function noteRequest(action,selection,details={},signal) {
  if(!selection?.provider||!selection?.model)throw new Error('请先选择对话模型。');
  const r=await fetch('/api/voiceBridge/direct',{method:'POST',credentials:'same-origin',mode:'same-origin',
    cache:'no-store',redirect:'error',signal,headers:{'Content-Type':'application/json','X-QV-Version':'1'},
    body:JSON.stringify({action,provider:selection.provider,model:selection.model,...details})});
  const result=await r.json().catch(()=>null);
  if(!r.ok || !result || result.supported===false)throw new Error(result?.error||'当前通道未接入原声直传，请选用本地转写。');
  return result;
}

function noteActions(ctx,sessionId) {
  const selection=()=>ctx.get('modelDirectories')?.directoryFor(sessionId).store.getSnapshot().current;
  const conversation=()=>ctx.get('conversation');
  return {
    currentModel:selection,
    async prepareNote(signal){
      if(!conversation()?.createDrafts)throw new Error('当前版本不支持语音附件。');
      return noteRequest('probe',selection(),{},signal);
    },
    async attachNote(blob,actions,signal){
      const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
      const digest=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
      const {name}=await noteRequest('issue',selection(),{sessionId,bytes:blob.size,digest},signal);
      signal.throwIfAborted();
      const store=conversation();
      const file=new File([blob],name,{type:'audio/wav'});
      const drafts=store.createDrafts(sessionId,[file],true);
      let accepted=false;
      try{
        accepted=actions.addAttachments(drafts.map(v=>v.id));
        if(!accepted)throw new Error('草稿正在提交，暂时不能附加语音。');
      }finally{if(!accepted)store.releaseDraftAttachments(drafts)}
    },
    hasNote(ids){return !!ids?.length && conversation()?.resolveDraftAttachments(ids)?.some(a=>/^原声直传-\d+s-[a-f0-9]{16}\.wav$/.test(a.file?.name))},
  };
}
