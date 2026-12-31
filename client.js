// Generated from src/ by node build.mjs.
window.__ModuleLoader__.load({
  id: "@a-pei-lun/dsh-voice-bridge",
  factory(require) {
    const React = require('react'), h = React.createElement;
    async function openCapture({ onFrame, onError, signal }) {
  const target = 16000;
  const frameSize = 1280; // 80 ms, mono PCM16LE on the browser host.
  const devices = globalThis.navigator?.mediaDevices;
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  const cancelled = () => Object.assign(new Error('录音已取消'), { name: 'AbortError' });
  if (signal?.aborted) throw cancelled();
  if (!devices?.getUserMedia || !Context) throw new Error('当前页面不支持麦克风录音');

  let stream, context, source, node, moduleURL, timer, drain, wake;
  let started = false, closed = false, closing, stopping, failure;
  const interrupted = new Promise(resolve => { wake = resolve; });

  function stopTracks(media) {
    for (const track of media.getTracks()) {
      track.removeEventListener('ended', lostInput);
      track.stop();
    }
  }

  function release() {
    if (closed) return closing;
    closed = true;
    signal?.removeEventListener('abort', release);
    clearTimeout(timer);
    wake();
    drain?.();
    if (moduleURL) URL.revokeObjectURL(moduleURL);
    if (stream) stopTracks(stream);
    if (node?.port) {
      node.port.onmessage = node.port.onmessageerror = node.onprocessorerror = null;
      node.port.close();
    } else if (node) node.onaudioprocess = null;
    source?.disconnect();
    node?.disconnect();
    if (context) context.onstatechange = null;
    closing = (async () => {
      try { if (context && context.state !== 'closed') await context.close(); } catch {}
    })();
    return closing;
  }

  function fail(message) {
    if (closed) return;
    failure = new Error(message);
    release();
    if (started) onError?.(failure);
  }

  function lostInput() { fail('麦克风连接已断开'); }

  let frame = new Int16Array(frameSize), used = 0;
  function sendFrame() {
    const ready = frame;
    frame = new Int16Array(frameSize);
    used = 0;
    try { onFrame(ready); } catch { fail('音频帧处理失败'); }
  }

  function emit(sample) {
    const x = Math.max(-1, Math.min(1, sample));
    frame[used++] = Math.round(x * (x < 0 ? 32768 : 32767));
    if (used === frameSize) sendFrame();
  }

  // Windowed-sinc low-pass with fractional delays. Keep both history and
  // integer clock across blocks, including at non-integral ratios (44.1 kHz).
  function resampler(rate) {
    if (rate === target) return samples => {
      for (let i = 0; !closed && i < samples.length; i++) emit(samples[i]);
    };
    const radius = Math.ceil(16 * Math.max(1, rate / target));
    const cutoff = 0.9 * Math.min(1, target / rate);
    const kernels = Array.from({ length: 65 }, (_, phase) => {
      const taps = new Float32Array(2 * radius + 1);
      let sum = 0;
      for (let i = 0; i < taps.length; i++) {
        const t = i - radius - phase / 64;
        if (Math.abs(t) >= radius) continue;
        const a = Math.PI * t;
        const sinc = t === 0 ? cutoff : Math.sin(a * cutoff) / a;
        taps[i] = sinc * (1 + Math.cos(a / radius)) / 2;
        sum += taps[i];
      }
      for (let i = 0; i < taps.length; i++) taps[i] /= sum;
      return taps;
    });
    let history = new Float32Array(radius), tick = 0;
    return (samples = new Float32Array(radius)) => {
      const block = new Float32Array(history.length + samples.length);
      block.set(history);
      block.set(samples, history.length);
      while (!closed && tick < (block.length - 2 * radius) * target) {
        const i = Math.floor(tick / target);
        const taps = kernels[Math.round((tick % target) * 64 / target)];
        let x = 0;
        for (let j = 0; j < taps.length; j++) x += block[i + j] * taps[j];
        tick += rate;
        emit(x);
      }
      const consumed = Math.floor(tick / target);
      history = block.slice(consumed);
      tick -= consumed * target;
    };
  }

  // The worklet writes no output, so connecting it to the destination keeps
  // the graph pulling without monitoring the microphone through the speakers.
  const processor = `
    class MicInput extends AudioWorkletProcessor {
      constructor() {
        super();
        this.block = new Float32Array(512);
        this.used = 0;
        this.port.onmessage = () => {
          this.done = true;
          if (this.used) this.port.postMessage(this.block.slice(0, this.used));
          this.port.postMessage(null);
        };
      }
      process(inputs) {
        if (this.done) return false;
        const input = inputs[0][0];
        if (input) for (let i = 0; i < input.length; i++) {
          this.block[this.used++] = input[i];
          if (this.used === this.block.length) {
            this.port.postMessage(this.block, [this.block.buffer]);
            this.block = new Float32Array(512);
            this.used = 0;
          }
        }
        return true;
      }
    }
    registerProcessor('qwen-mic-input', MicInput);
  `;

  let feed;
  async function start() {
    const media = await devices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false,
    });
    // The permission prompt cannot be cancelled. A late grant must never start audio.
    if (closed) return stopTracks(media);
    stream = media;
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') return lostInput();
    track.addEventListener('ended', lostInput);
    context = new Context();
    if (context.state !== 'running') {
      timer = setTimeout(() => fail('音频启动超时，请点击重试'), 4000);
      await context.resume();
      clearTimeout(timer);
      if (closed) return;
    }
    source = context.createMediaStreamSource(stream);
    feed = resampler(context.sampleRate);
    if (context.audioWorklet && globalThis.AudioWorkletNode) {
      try {
        moduleURL = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
        await context.audioWorklet.addModule(moduleURL);
        if (closed) return;
        node = new AudioWorkletNode(context, 'qwen-mic-input', {
          channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
        });
      } catch {
        // Some browser policies disallow blob modules. Use ScriptProcessor below.
        if (closed) return;
      } finally {
        if (moduleURL && !closed) URL.revokeObjectURL(moduleURL);
        moduleURL = undefined;
      }
    }
    if (node) {
      node.port.onmessage = ({ data }) => {
        if (closed) return;
        if (data === null) drain?.();
        else feed(data);
      };
      node.onprocessorerror = node.port.onmessageerror = () => fail('音频采集异常');
    } else {
      node = context.createScriptProcessor(512, 1, 1);
      node.onaudioprocess = event => {
        if (closed) return;
        feed(event.inputBuffer.getChannelData(0));
        drain?.();
      };
    }
    context.onstatechange = () => {
      if (context.state !== 'running' && !stopping) fail('录音已中断');
    };
    if (context.state !== 'running') return fail('音频启动失败，请点击重试');
    source.connect(node);
    node.connect(context.destination);
  }

  async function finish() {
    if (closed) return closing;
    try {
      // Worklet posts its tail before the null acknowledgement. Legacy capture
      // delivers one more buffer. Never hold the mic indefinitely for either.
      await new Promise(resolve => {
        drain = resolve;
        timer = setTimeout(resolve, 180);
        node.port?.postMessage('flush');
      });
      if (closed) return;
      if (context.sampleRate !== target) feed(); // zero-extend only the FIR lookahead
      if (!closed && used) sendFrame(); // pad only a non-empty last frame
    } finally {
      await release();
    }
  }

  signal?.addEventListener('abort', release, { once: true });
  try {
    await Promise.race([start(), interrupted]);
    if (closed) throw failure || cancelled();
    started = true;
    return { stop: () => (stopping ??= finish()) };
  } catch (error) {
    await release();
    if (signal?.aborted) throw cancelled();
    if (failure) throw failure;
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') throw new Error('请允许使用麦克风');
    if (error?.name === 'NotFoundError') throw new Error('未找到麦克风');
    if (error?.name === 'NotReadableError') throw new Error('麦克风被占用或不可用');
    throw new Error('无法启动麦克风录音');
  }
}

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
class Dictation {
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

// Record the sound itself, including pauses. Both modes share only the mic
// front-end. Raw voice notes never open a recognizer or send preview packets.
function waveBlob(frames) {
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

class VoiceNote {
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

const {useState,useRef,useEffect,useLayoutEffect}=React;
const prefKey='dsh.voice-bridge.mode.v1';
const NS='dsh-voice-bridge';
const zh={fast:'极速',game:'游戏',gpuFast:'RTX 4070 · 独显',gpuGame:'Intel · 核显',
  direct:'原声直传',noteTarget:'发送给当前模型',noteTitle:'录制原声 · 不转文字',noteStop:'停止并添加语音附件',
  noteInfo:'停止后附到草稿，点发送才会把录音交给当前模型及中转，可能计费。',
  noteSupport:'需双方支持音频。SIWC 订阅共享不支持。',
  noteListen:'正在录制原声 · 停止后附到草稿',noteSaving:'正在添加录音…',noteUnavailable:'此会话暂不支持原声直传',
  notePending:'发送将包含原声，发送前可移除附件。',noteBadge:'含原声',noteRetry:'重新添加',checkingRoute:'检查通道…',noteLabel:'语音输入',
  mode:'语音输入方式',start:'声桥 · 开始本地录音',cancel:'取消录音',stop:'停止并插入草稿',
  ask:'正在打开麦克风…',listen:'正在听…',warm:'正在加载模型…',first:'录音中，可以说话 · 正在加载模型',
  unloading:'正在卸载…',waiting:'已停止录音 · 等待模型加载',cancelled:'切到后台，已取消录音，未写入草稿。',last:'秒后停止',
  back:'返回模式菜单',checking:'检查中…',unknown:'状态不可用',toFast:'加载极速…',toGame:'加载游戏…',
  finishing:'正在定稿…',silent:'没有识别到语音',failed:'本地转写失败，请重试。',
  conflict:'输入框已改变，请确认后插入',insert:'插入',discard:'关闭',retry:'重试',
  release:'卸载模型',load:'提前加载',idle:'按需加载',ready:'就绪',live:'实时预览',native:'增量推理',fallback:'分段预览',
  local:'本地转写 · 空闲 5 分钟释放',recording:'正在录音',preview:'转写预览',busy:'正在使用',close:'关闭模式菜单'};
const en={fast:'Fast',game:'Game',gpuFast:'RTX 4070 · Discrete',gpuGame:'Intel · Integrated',
  direct:'Direct audio',noteTarget:'To current model',noteTitle:'Record audio without transcription',noteStop:'Stop and attach recording',
  noteInfo:'Stop to attach. Send shares the recording with the current model and relay. Charges may apply.',
  noteSupport:'Both must accept audio. SIWC subscription sharing does not.',
  noteListen:'Recording · Stop to attach',noteSaving:'Attaching audio…',noteUnavailable:'Direct audio is not available here',
  notePending:'Audio attached. Remove it before sending if unwanted.',noteBadge:'Audio attached',noteRetry:'Attach again',checkingRoute:'Checking route…',noteLabel:'Voice input',
  mode:'Voice input mode',start:'VoiceBridge · Start local dictation',cancel:'Cancel recording',stop:'Stop and insert into draft',
  ask:'Opening microphone…',listen:'Listening…',warm:'Loading model…',first:'Recording · Speak while the model loads',
  unloading:'Unloading…',waiting:'Stopped · Waiting for model',cancelled:'Tab hidden. Recording cancelled, draft unchanged.',last:'s left',
  back:'Back to modes',checking:'Checking…',unknown:'Unavailable',toFast:'Loading Fast…',toGame:'Loading Game…',
  finishing:'Finalizing…',silent:'No speech recognized',failed:'Local transcription failed. Please try again.',
  conflict:'Draft changed. Confirm before inserting.',insert:'Insert',discard:'Close',retry:'Retry',
  release:'Unload model',load:'Preload',idle:'Load on demand',ready:'Ready',live:'Live preview',native:'Incremental',fallback:'Chunk preview',
  local:'On device · Release after 5 min idle',recording:'Recording',preview:'Transcript preview',busy:'In use',close:'Close mode menu'};
const qcss=`
.qv-box,.qv-row,.qv-menu,.qv-caption{box-sizing:border-box;color:var(--dsw-alias-label-primary);font:inherit}
.qv-box,.qv-row,.qv-options,.qv-bottom,.qv-meta{display:flex;align-items:center;gap:4px}
.qv-box{gap:0;flex:none;height:30px}
.qv-box button,.qv-row button,.qv-menu button{display:inline-flex;align-items:center;justify-content:center;gap:4px;box-sizing:border-box;cursor:pointer;background:none;border:none;border-radius:8px;min-height:28px;padding:4px 7px;color:inherit;font:inherit;font-size:13px;line-height:1.3;white-space:nowrap;flex-shrink:0}
.qv-box button:hover,.qv-row button:hover,.qv-menu button:hover{background:var(--dsw-alias-bg-layer-2)}
.qv-box button:focus-visible,.qv-row button:focus-visible,.qv-menu button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.qv-box button:disabled,.qv-menu button:disabled,.qv-row button:disabled{opacity:.53;cursor:default}
.qv-box .qv-mic{padding:4px 5px;color:var(--dsw-alias-brand-primary)}
.qv-box .qv-switch{font-size:12px;padding:4px;color:var(--dsw-alias-label-secondary);gap:2px}
.qv-pending{font-size:11px;line-height:18px;white-space:nowrap;border-radius:5px;padding:0 4px;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 9%,transparent)}
.qv-menu{position:fixed;z-index:12000;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;width:min(268px,calc(100vw - 24px));padding:10px;box-shadow:0 6px 28px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent);font-size:13px;line-height:1.45;max-height:calc(100dvh - 24px);overflow:auto}
.qv-meta,.qv-bottom{justify-content:space-between;padding:4px 6px;gap:6px}
.qv-meta{font-weight:600;margin-bottom:5px}
.qv-meta span,.qv-sub{font-size:12px;font-weight:400;color:var(--dsw-alias-label-secondary)}
.qv-menu .qv-option{display:flex;width:100%;gap:10px;padding:9px 8px;margin:2px 0;justify-content:flex-start;min-height:40px;font-size:14px;text-align:left}
.qv-option[aria-pressed=true]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-brand-primary)}
.qv-option .qv-sub{flex:1}
.qv-rule{height:1px;background:var(--dsw-alias-border-l1);margin:6px}
.qv-note{display:block;margin:5px 8px 3px;font-size:12px;color:var(--dsw-alias-label-secondary);text-align:left;line-height:1.55;overflow-wrap:anywhere}
.qv-menu .qv-direct{color:var(--dsw-alias-label-primary)}
.qv-box[data-qwen-mode=direct] .qv-mic,.qv-box[data-qwen-mode=direct] .qv-switch{color:var(--dsw-alias-label-primary)}
.qv-box[data-qwen-mode=direct]{background:var(--dsw-alias-bg-layer-1);border-radius:10px}
.qv-tag{max-width:128px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.qv-bottom{margin-top:8px;border-top:1px solid var(--dsw-alias-border-l1);padding:8px 0 0 5px}
.qv-bottom button,.qv-row .qv-link{font-size:12px;color:var(--dsw-alias-brand-primary)}
.qv-row{width:100%;min-width:0;flex:1 1 auto;gap:8px;min-height:30px;overflow:hidden}
.qv-row .qv-circle{width:29px;height:29px;border-radius:50%;padding:4px}
.qv-row .qv-finish,.qv-row .qv-finish:hover{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-base)}
.qv-label,.qv-caption{font-size:14px;line-height:1.45;min-width:0;flex:1;overflow:auto;max-height:4.35em;white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin}
.qv-label{color:var(--dsw-alias-label-secondary);font-size:13px}
.qv-live{color:var(--dsw-alias-label-secondary)}
.qv-meter{display:flex;gap:2px;height:24px;align-items:center;color:var(--dsw-alias-brand-primary)}
.qv-meter i{background:currentColor;border-radius:3px;width:3px;transition:height 80ms linear}
.qv-time{font-variant-numeric:tabular-nums;font-size:12px;color:var(--dsw-alias-label-secondary)}
.qv-spinner{display:inline-block;width:12px;height:12px;flex:none;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;animation:qv-turn 1s linear infinite}
@keyframes qv-turn{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.qv-spinner{animation:none}.qv-meter i{transition:none}}
@media(max-width:560px){.qv-time,.qv-meter{display:none}.qv-row{gap:4px}.qv-box .qv-switch{padding:4px 2px}.qv-box .qv-mic{padding:3px}}
`;
function glyph(kind,size=17){
  const paths={mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3M9 22h6',
    close:'m6 6 12 12M6 18 18 6',down:'m5 9 7 7 7-7',check:'m5 12 5 5 9-10',direct:'M3 10v4m4-8v12m4-15v18m4-14v10m4-7v4m3-3v2',
    fast:'M14 2 4 14h7l-1 8 10-13h-7Z',game:'M7 6h10c3 0 4 4 5 11 0 2-2 3-4 1l-3-3H9l-3 3c-2 2-4 1-4-1C3 10 4 6 7 6ZM6 11h4m-2-2v4m7-2h.2M18 10h.2'};
  return h('svg',{width:size,height:size,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.9,strokeLinecap:'round',strokeLinejoin:'round'},
    kind==='stop'?h('rect',{x:5,y:5,width:14,height:14,fill:'currentColor',stroke:'none',rx:3}):h('path',{d:paths[kind]}));
}
const spin=()=>h('span',{className:'qv-spinner','aria-hidden':true});
const pref=()=>{try{const value=localStorage.getItem(prefKey);return ['direct','game'].includes(value)?value:'fast'}catch{return 'fast'}};
const keyButton=(label,action,child,css,opts={})=>h('button',{type:'button',className:css,title:label,'aria-label':label,
  onMouseDown:e=>e.preventDefault(),onClick:action,...opts},child);

function ModePicker({t,mode,choose,anchor,dismiss,info,model,hasNote}) {
  const ref=useRef(null);
  useLayoutEffect(()=>{
    const popup=ref.current;
    const place=()=>{
      if(!anchor.current)return;
      const r=anchor.current.getBoundingClientRect();
      popup.style.left=Math.max(12,Math.min(innerWidth-12,r.right)-popup.offsetWidth)+'px';
      popup.style.top=Math.max(12,Math.min(innerHeight-popup.offsetHeight-12,r.top-popup.offsetHeight-8))+'px';
    };
    place();
    const outside=e=>{if(!popup.contains(e.target)&&!anchor.current?.contains(e.target))dismiss(false)};
    const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss(true)}};
    document.addEventListener('pointerdown',outside,true); document.addEventListener('focusin',outside,true);
    document.addEventListener('keydown',key,true);window.addEventListener('resize',place);document.addEventListener('scroll',place,true);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside,true);
      document.removeEventListener('keydown',key,true);window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true);
    };
  },[info]);
  useLayoutEffect(()=>{ref.current.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})},[]);
  const ready=!!info?.device;
  return h('div',{ref,className:'qv-menu',role:'group','aria-label':t('mode')},
    h('div',{className:'qv-meta'},'Qwen3-ASR · 1.7B',h('span',{title:info?.device},t(!info?'checking':info.error?'unknown':info.busy?'busy':info.loading?'warm':ready?'native':'idle'))),
    ...['fast','game'].map(k=>h('button',{type:'button',className:'qv-option',key:k,'aria-pressed':k===mode,disabled:!!info?.busy,onClick:()=>choose(k,'warm')},
      glyph(k),t(k),h('span',{className:'qv-sub'},t(k==='fast'?'gpuFast':'gpuGame')),k===mode&&glyph('check',16))),
    mode!=='direct'&&h('div',{className:'qv-bottom'},h('span',{className:'qv-sub'},t('local')),
      h('button',{type:'button',disabled:!info||!!info.busy||!!info.loading,onClick:()=>choose(mode,ready?'release':'warm')},t(ready?'release':'load'))),
    h('div',{className:'qv-rule'}),
    h('button',{type:'button',className:'qv-option qv-direct','aria-pressed':mode==='direct',disabled:!!info?.busy,
      onClick:()=>choose('direct','direct')},glyph('direct'),t('direct'),h('span',{className:'qv-sub'},t('noteTarget')),mode==='direct'&&glyph('check',16)),
    h('div',{className:'qv-note'},model&&h('div',{style:{fontWeight:600}},model.provider+' / '+model.model),
      t('noteInfo'),h('div',null,t('noteSupport')),hasNote&&h('div',null,t('notePending'))));
}

function Recorder({t,inputActions,locked,onActiveChange,useDocumentPortal,useInput,useSession,voice}) {
  const Portal=useDocumentPortal();
  const [mode,setMode]=useState(pref),[menu,setMenu]=useState(false),[info,setInfo]=useState(null);
  const [phase,setPhase]=useState('idle'),[data,setData]=useState({}),[pending,setPending]=useState('');
  const [message,setMessage]=useState(''),[switching,setSwitching]=useState(false);
  const [modeError,setModeError]=useState(false);
  const [retryBlob,setRetryBlob]=useState(null);
  const ids=useInput(s=>s.attachmentIds),ordinary=useSession(s=>s.subagent===null);
  const direct=mode==='direct';
  const current=useRef(null),anchor=useRef(null),caption=useRef(null),mounted=useRef(false);
  const active=phase!=='idle';
  useLayoutEffect(()=>{onActiveChange(active);return ()=>onActiveChange(false)},[active,onActiveChange]);
  useLayoutEffect(()=>{const el=caption.current;if(el)el.scrollTop=el.scrollHeight},[data.live,data.stable,pending]);
  function dispose() {
    const r=current.current; current.current=null;
    if(r){clearTimeout(r.timer);r.mic.abort();r.stream.cancel();}
  }
  function cancel() {dispose();setPhase('idle');setMenu(false);setMessage('');setPending('');setRetryBlob(null);setModeError(false);setData({});}
  useLayoutEffect(()=>{
    mounted.current=true;
    const hide=()=>{if(document.hidden&&current.current&&!current.current.stopping){cancel();feedback(t('cancelled'))}};
    const esc=e=>{if(e.key==='Escape'&&current.current){e.preventDefault();e.stopPropagation();cancel()}};
    const update=e=>{if(e.key===prefKey&&!current.current)setMode(pref())};
    document.addEventListener('keydown',esc,true);document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',dispose);window.addEventListener('storage',update);
    return ()=>{mounted.current=false;dispose();document.removeEventListener('keydown',esc,true);
      document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',dispose);window.removeEventListener('storage',update)};
  },[]);
  function feedback(msg,text=''){setMessage(msg);setPending(text);setPhase('feedback');}
  const dismiss=focus=>{setMenu(false);if(focus)anchor.current?.focus({preventScroll:true})};
  async function toggle(){
    if(menu)return dismiss(true);
    setInfo(null);setMenu(true);
    try{const next=await invokeVoice('status');if(mounted.current)setInfo(next)}catch{if(mounted.current)setInfo({error:true})}
  }
  async function choose(next,action){
    dismiss(true);setSwitching(action==='direct'?'checkingRoute':action==='release'?'unloading':next==='fast'?'toFast':'toGame');
    try{
      if(action==='direct'){
        if(!ordinary)throw new Error(t('noteUnavailable'));
        await voice.prepareNote();
      }
      const state=action==='direct'?await invokeVoice('release',{mode:'fast'}):await invokeVoice(action,{mode:next});
      if(action==='warm'||action==='direct')try{ localStorage.setItem(prefKey,next) }catch{}
      if(mounted.current){setMode(next);setInfo(state);}
    }catch(e){if(mounted.current){setModeError(true);feedback(e.message||t('failed'));}}
    finally{if(mounted.current)setSwitching(false)}
  }
  async function stage(blob,r){
    if(!r){r={mic:new AbortController(),stream:{cancel(){}},stopping:true};current.current=r;setPhase('final')}
    try{
      await voice.attachNote(blob,inputActions,r.mic.signal);
      if(current.current===r){current.current=null;cancel()}
    }catch(e){
      if(current.current===r){current.current=null;setRetryBlob(blob);feedback(e.message||t('noteUnavailable'))}
    }
  }
  async function start(){
    if(locked||current.current||switching)return;
    if(direct&&!ordinary){setModeError(true);feedback(t('noteUnavailable'));return;}
    setMenu(false);setPending('');setMessage('');setData({});setPhase('asking');
    const r={mic:new AbortController(),target:inputActions.captureInsertion()};
    const owns=()=>current.current===r;
    const Capture=direct?VoiceNote:Dictation;
    r.stream=new Capture({mode,
      notify:patch=>{if(owns())setData(old=>({...old,...patch}))},
      complete:text=>{
        if(!owns())return;
        if(direct){void stage(text,r);return;}
        current.current=null;
        if(!text)return feedback(t('silent'));
        if(!inputActions.insertText(text,r.target))return feedback(t('conflict'),text);
        setData({});setPhase('idle');
      },
      fail:(e,text)=>{if(owns()){dispose();feedback(e?.message||t('failed'),text)}},
    });
    current.current=r;
    try {
      if(direct){await voice.prepareNote(r.mic.signal);if(!owns())return;}
      r.capture=await openCapture({signal:r.mic.signal,onFrame:pcm=>r.stream.frame(pcm),onError:e=>r.stream.error(e)});
      if(!owns())return;
      setPhase('record');
      r.timer=setTimeout(()=>{if(owns())void stop()},120000);
      void r.stream.begin();
    }catch(e){if(owns())r.stream.error(e)}
  }
  async function stop(){
    const r=current.current;
    if(!r?.capture||r.stopping)return;
    r.stopping=true;clearTimeout(r.timer);setPhase('final');
    try{await r.capture.stop(); if(r===current.current)r.stream.finish()}catch(e){r.stream.error(e)}
  }
  function insert(){if(inputActions.insertText(pending,inputActions.captureInsertion()))cancel()}
  const seconds=Math.floor(data.seconds||0);
  const time=seconds>=110?`${Math.max(0,120-seconds)} ${t('last')}`:`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
  const heard=!!(data.stable||data.live);
  const hasNote=!active && voice.hasNote(ids);
  if(!active)return h('div',{className:'qv-box','data-qwen-mode':mode},
    hasNote&&h('span',{role:'status',className:'qv-pending',title:t('notePending'),'aria-label':t('notePending')},t('noteBadge')),
    keyButton(t(direct?'noteTitle':'start')+' · '+t(mode),start,glyph(direct?'direct':'mic',19),'qv-mic',{disabled:!!locked||!!switching}),
    keyButton(switching?t(switching):t('mode')+' · '+t(direct?'direct':mode==='fast'?'gpuFast':'gpuGame'),toggle,
      switching?h('span',{role:'status'},spin(),' ',t(switching)):h(React.Fragment,null,t(mode),glyph('down',12)),'qv-switch',
      {ref:anchor,disabled:!!switching,'aria-expanded':menu}),
    menu&&h(Portal,null,h(ModePicker,{mode,anchor,t,info,choose,dismiss,model:voice.currentModel(),hasNote})));
  const label=phase==='asking'?t('ask'):direct?t(phase==='final'?'noteSaving':'noteListen'):phase==='final'?t(data.ready?'finishing':'waiting'):!data.ready?t('first'):t('listen');
  return h('div',{className:'qv-row','data-qwen-phase':phase},
    keyButton(t(phase==='feedback'?'discard':'cancel'),cancel,glyph('close'),'qv-circle'),
    phase==='feedback' ? h(React.Fragment,null,
      h('div',{className:'qv-label',role:'alert',title:message,ref:caption},message,pending&&h('div',{className:'qv-caption'},pending)),
      modeError ? keyButton(t('back'),()=>{cancel();void toggle()},t('back'),'qv-link') :
      retryBlob ? keyButton(t('noteRetry'),()=>void stage(retryBlob),t('noteRetry'),'qv-link',{disabled:locked}) :
      pending ? keyButton(t('insert'),insert,t('insert'),'qv-link',{disabled:locked}):keyButton(t(direct?'noteTitle':'start'),start,t('retry'),'qv-link',{disabled:locked})) :
    h(React.Fragment,null,
      phase==='record'?h('span',{className:'qv-meter','aria-label':t('recording')},...[8,15,20,13,7].map((v,i)=>h('i',{key:i,style:{height:3+v*(data.level||0)}}))):spin(),
      heard?h('div',{role:'status','aria-label':t('preview'),className:'qv-caption',ref:caption,title:(data.stable||'')+(data.live||'')},data.stable,h('span',{className:'qv-live'},data.live)):
        h('span',{className:'qv-label',role:'status'},label),
      phase==='record'&&h('span',{className:'qv-time'},time),
      phase==='final'&&heard&&h('span',{className:'qv-time'},label),
      phase==='record'&&keyButton(t(direct?'noteStop':'stop'),stop,glyph('stop',18),'qv-circle qv-finish')));
}

function LocalVoice(props){
  return h(React.Fragment,null,h('style',null,qcss),h(Recorder,{...props,key:props.sessionId}));
}
function mountQwen(ctx){
  ctx.effect(()=>ctx.locale.register(NS,{zh,en,ja:en,fr:en,de:en,es:en,pt:en,ru:en}));
  ctx.slots.inject('conversation.input.activity',()=>ctx.slots.register({name:'conversation.input.activity',priority:-20,locale:NS,
    inject:sessionId=>({voice:noteActions(ctx,sessionId)})},LocalVoice));
}

    return {inject:['slots','locale'],apply:mountQwen};
  }
});
