// Builds a one-shot DevTools callable for a fresh, unsent local draft. The real
// microphone is never requested. Use only on a dedicated DSH test tab.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
if(!process.env.VOICEBRIDGE_FIXTURES)throw new Error('Set VOICEBRIDGE_FIXTURES to a test-only directory with a synthetic tech2.wav');
const fixture=join(process.env.VOICEBRIDGE_FIXTURES,'tech2.wav');
const audio=(await readFile(fixture)).toString('base64');
async function replay(encoded, cancel, conflict) {
  const editor=document.querySelector('[contenteditable=true][role=textbox]');
  if(!editor || editor.textContent.trim() || !document.querySelector('.qv-mic') || document.querySelector('.qv-mic').disabled) return 'requires an empty draft';
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const ctl=navigator.mediaDevices;
  const old=Object.getOwnPropertyDescriptor(ctl,'getUserMedia');
  const context=new AudioContext({sampleRate:48000});
  let samples=[],tracker,source,track,requested=false,edits=0;
  try {
    await context.resume();
    const wav=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));
    const buffer=await context.decodeAudioData(wav.buffer);
    const out=context.createMediaStreamDestination();track=out.stream.getAudioTracks()[0];
    Object.defineProperty(ctl,'getUserMedia',{configurable:true,value:async()=>{
      requested=true;source=context.createBufferSource();source.buffer=buffer;source.connect(out);source.start(context.currentTime+.24);return out.stream;
    }});
    const start=performance.now();
    const read=()=>{
      const row=document.querySelector('.qv-row');
      const s=row?.querySelector('.qv-caption,.qv-label')?.textContent||'';
      if(s&&s!==samples.at(-1)?.[1])samples.push([+((performance.now()-start)/1000).toFixed(2),s]);
    };
    document.querySelector('.qv-mic').click();
    tracker=setInterval(read,90);
    for(let n=0;n<450&&!document.querySelector('.qv-finish')&&!document.querySelector('.qv-row [role=alert]');n++)await wait(20);
    if(!requested)return {problem:'input was not stubbed',samples};
    if(conflict){editor.focus();document.execCommand('insertText',false,'保留我');edits++}
    if(cancel){await wait(1520);document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))}
    else {
      await wait((buffer.duration+.38)*1000);
      document.querySelector('.qv-finish')?.click();
    }
    for(let n=0;n<380&&!document.querySelector('.qv-box')&&!document.querySelector('.qv-row [role=alert]');n++)await wait(100);
    await wait(200);read();
    return {samples,editor:editor.innerText,phase:document.querySelector('.qv-row')?.getAttribute('data-qwen-phase'),track:track.readyState,edits,visible:document.visibilityState};
  } finally {
    clearInterval(tracker);
    if(old)Object.defineProperty(ctl,'getUserMedia',old);else delete ctl.getUserMedia;
    track?.stop();await context.close();
  }
}
for (const mode of ['normal','cancel','conflict']) {
  const target=join(process.env.VOICEBRIDGE_FIXTURES,`qv-replay-${mode}.js`);
  await writeFile(target,`async()=>(${replay.toString()})('${audio}',${mode==='cancel'},${mode==='conflict'})`,{flag:'wx'});
}
