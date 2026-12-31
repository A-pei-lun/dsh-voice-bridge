import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ownLib = join(here,'native','transcribe.dll');
const maxPCM = 30 * 32000;
const issue = (message, status=400) => Object.assign(new Error(message), {status, public:true});
const allowedMode = m => m==='fast' || m==='game';

// One native context for the whole profile. Never run two Vulkan decoders on a session.
class Decoder {
  constructor(processes, config, mode) {
    this.mode = mode;
    this.stopped = false;
    this.seq = 0;
    const lib = ownLib;
    if (!existsSync(config.python) || !existsSync(config.model) || !existsSync(lib)) {
      throw issue('请检查本机 Python、千问 1.7B 模型和识别库路径。',503);
    }
    const child = this.child = processes.spawn({
      argv:[config.python,'-I','-B','-u',join(here,'worker.py'),'--model',config.model,'--lib',lib,'--mode',mode],
      cwd:here, stdio:{stdin:'pipe',stdout:'pipe',stderr:{maxBytes:2048}}, graceMs:500,
    });
    this.ready = this.wait(null, 90000);
    let tail = '';
    const died = () => this.fail(issue('识别进程已退出，请检查显卡或重新加载。',503));
    child.stdin.on('error',died);
    child.stdout.on('error',died);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data=>{
      tail += data;
      if (tail.length>256*1024) return died();
      let i;
      while ((i=tail.indexOf('\n'))!==-1) {
        const line=tail.slice(0,i); tail=tail.slice(i+1);
        let msg;
        try { msg=JSON.parse(line); } catch { return died(); }
        const p=this.pending;
        if (!p || !msg || (p.id!==null && p.id!==msg.id)) return died();
        if (msg.error) return this.fail(issue(String(msg.error).slice(0,240),503));
        if (p.id===null) {
          if (!msg.ready || msg.mode!==this.mode || !msg.device) return died();
          if (!msg.native) return this.fail(issue('此识别库不支持千问增量接口，请检查插件文件。',503));
          this.info={mode,device:msg.device,native:true};
        } else if(typeof msg.text!=='string') return died();
        clearTimeout(p.timer); this.pending=null; p.resolve(msg);
      }
    });
    this.done=child.done.then(died,died);
  }
  wait(id,ms) {
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.fail(issue('本地识别超时，请重试。',504)),ms);
      this.pending={resolve,reject,id,timer};
    });
  }
  fail(error) {
    if (this.stopped) return;
    this.stopped=true;
    if (this.pending) {
      clearTimeout(this.pending.timer); this.pending.reject(error); this.pending=null;
    }
    try { this.child.stdin.end(); } catch {}
    try { this.child.terminate(); } catch {}
  }
  async close() {
    this.fail(issue('录音已取消。',409));
    await this.done;
  }
  call(pcm,op) {
    if (this.stopped || this.pending) throw issue('识别器暂不可用。',409);
    const id=++this.seq;
    const p=this.wait(id,60000);
    try { this.child.stdin.write(JSON.stringify({id,op,pcm:pcm.toString('base64')})+'\n'); }
    catch { this.fail(issue('本地识别进程不可用。',503)); }
    return p;
  }
}

export class Engine {
  constructor(processes,config,make=(mode)=>new Decoder(processes,config,mode)) {
    this.make=make; this.delay=Math.max(30,Math.min(1800,Number(config.idleSeconds)||300))*1000;
  }
  state() {
    return {busy:!!this.lease, loading:!!this.decoder&&!this.decoder.stopped&&!this.decoder.info,
      ...(this.decoder&&!this.decoder.stopped ? this.decoder.info : {})};
  }
  shutdown() {
    clearTimeout(this.idle);
    if(this.closing)return this.closing;
    const d=this.decoder;
    if(!d)return Promise.resolve();
    this.closing=d.close().finally(()=>{
      if(d===this.decoder)this.decoder=null;
      this.closing=null;
    });
    return this.closing;
  }
  async dispose() {
    this.disposed=true;
    clearTimeout(this.expiry);this.lease=null;
    await this.shutdown();
  }
  keepWarm() {
    clearTimeout(this.idle);
    if (!this.disposed && !this.lease) this.idle=setTimeout(()=>{void this.shutdown()},this.delay);
  }
  async prepare(mode, owner) {
    clearTimeout(this.idle);
    if (this.closing || (this.decoder && (this.decoder.stopped || this.decoder.mode!==mode))) await this.shutdown();
    if(this.disposed) throw issue('语音插件已停用。',503);
    if(owner && owner!==this.lease) throw issue('录音已取消。',409);
    if (!this.decoder) this.decoder=this.make(mode);
    const d=this.decoder;
    await d.ready;
    if(d.stopped || d!==this.decoder) throw issue('加载已取消。',409);
    return d;
  }
  release(lease,cancel) {
    if (this.lease!==lease) return;
    clearTimeout(this.expiry); this.lease=null;
    if(cancel && (lease.length || lease.inFlight)) void this.shutdown();
    else this.keepWarm();
  }
  refresh(lease) {
    clearTimeout(this.expiry);
    this.expiry=setTimeout(()=>this.release(lease,true),150000);
  }
  async handle({action,id,mode,seq,pcm,signal}) {
    if (this.disposed) throw issue('语音插件已停用。',503);
    if (action==='status') return this.state();
    if (action==='cancel') {
      if(this.lease && this.lease.id===id) this.release(this.lease,true);
      return {ok:true};
    }
    if (this.changing) throw issue('正在切换显卡，请稍候。',409);
    if (action==='release' || action==='warm') {
      if(this.lease) throw issue('请先结束正在进行的录音。',409);
      if(!allowedMode(mode)) throw issue('模式错误。');
      this.changing=true;
      try {
        if(action==='warm') {await this.prepare(mode); this.keepWarm();}
        else await this.shutdown();
        return this.state();
      } finally {this.changing=false;}
    }
    if(!/^[a-z0-9-]{24,64}$/i.test(id)) throw issue('录音编号错误。');
    if(action==='open') {
      if(this.lease) throw issue('另一个窗口正在录音，请先结束录音。',409);
      if(!allowedMode(mode)) throw issue('模式错误。');
      const lease=this.lease={id,next:0,length:0,inFlight:true};
      this.refresh(lease);
      try {
        const d=await this.prepare(mode,lease);
        if (this.lease!==lease || signal?.aborted) throw issue('录音已取消。',409);
        lease.inFlight=false; lease.decoder=d;
        return this.state();
      } catch (e) {this.release(lease,true);throw e;}
    }
    const lease=this.lease;
    if(!lease || lease.id!==id) throw issue('录音已过期，请重试。',409);
    if(lease.inFlight || seq!==lease.next) throw issue('音频片段顺序错误。',409);
    if(action==='end' && !lease.length) { this.release(lease,false);return {ok:true}; }
    if(!['preview','final'].includes(action)) throw issue('录音状态错误。');
    const size=lease.length+pcm.length;
    if(!size || size>maxPCM || pcm.length%2 || (!pcm.length&&action==='preview')) throw issue('音频片段大小不合法。');
    this.refresh(lease);
    lease.next++;lease.inFlight=true;lease.length=size;
    const d=lease.decoder;
    try {
      // Send new samples only. The native session owns the utterance cache.
      const msg=await d.call(pcm,action);
      if(this.lease!==lease || signal?.aborted) throw issue('录音已取消。',409);
      if(action==='final')lease.length=0;
      lease.inFlight=false;
      return {text:msg.text,ms:msg.ms,cached:msg.cached};
    } catch(e){ this.release(lease,true);throw e; }
  }
}
