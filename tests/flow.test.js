import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Dictation} from '../src/stream.js';
import {Engine} from '../engine.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const speak=(voice,n,loud=true)=>{for(let i=0;i<n;i++)voice.frame(new Int16Array(1280).fill(loud?500:0))};
function fixture(mode='fast') {
  const events=[],texts=[],errors=[];
  const stream=new Dictation({mode,transport:async(action,{seq,pcm})=>{
    events.push([action,seq,pcm?.length]);return {text:action==='preview'?'预览':'结果。'};
  },notify:()=>{},complete:s=>texts.push(s),fail:e=>errors.push(e)});
  return {stream,events,texts,errors};
}
test('only new samples are sent; one pending preview; stop is never a stale preview',async()=>{
  const {stream,events,texts,errors}=fixture();await stream.begin();
  speak(stream,38);stream.finish();await tick();
  assert.deepEqual(events,[['open',0,undefined],['preview',0,9*1280],['final',1,29*1280],['end',2,undefined]]);
  assert.deepEqual(texts,['结果。']);assert.deepEqual(errors,[]);
});
test('game mode coalesces partial results, supports zero-delta final',async()=>{
  const {stream,events,texts}=fixture('game');await stream.begin();speak(stream,15);await tick();
  assert.equal(events.length,1);speak(stream,1);await tick();speak(stream,32);await tick();stream.finish();await tick();
  assert.deepEqual(events.slice(1,4),[['preview',0,16*1280],['preview',1,32*1280],['final',2,0]]);
  assert.deepEqual(texts,['结果。']);
});
test('mute, cancellation, long dictation, and late model load',async()=>{
  for(const scenario of ['silence','cancel','long','pause']){
    const {stream,events,texts,errors}=fixture();
    if(scenario==='silence')speak(stream,50,false);
    if(scenario==='cancel'){await stream.begin();speak(stream,10);stream.cancel();await tick();assert.deepEqual(texts,[]);assert.equal(events.at(-1)[0],'cancel');continue;}
    if(scenario==='long')speak(stream,525);
    if(scenario==='pause'){speak(stream,20);speak(stream,11,false);speak(stream,5);}
    stream.finish();await stream.begin();await tick();assert.deepEqual(errors,[]);
    assert.deepEqual(texts,['结果。'.repeat(({silence:0,long:3,pause:2})[scenario])]);
  }
});
test('mode change, lease exclusion, sequence errors, no concurrent devices and cancellation',async()=>{
  let live=0;const calls=[];
  const engine=new Engine(null,{},mode=>{
    assert.equal(live++,0);return {mode,ready:Promise.resolve(),info:{mode,native:true},
      async call(pcm,op){calls.push([pcm.length,op]);return {text:'已接收'}},
      async close(){if(!this.stopped){this.stopped=true;await tick();--live;}}};
  });
  const id=crypto.randomUUID();const request=(action,data={})=>engine.handle({action,id,mode:'fast',seq:0,...data});
  try {
    await request('warm');await request('open');
    await assert.rejects(request('warm',{mode:'game'}));await assert.rejects(request('open',{id:crypto.randomUUID()}));
    await assert.rejects(request('preview',{seq:10,pcm:Buffer.alloc(2)}));
    await assert.rejects(request('preview',{pcm:Buffer.alloc(960002)}));
    await request('preview',{pcm:Buffer.alloc(2048)});await request('final',{seq:1,pcm:Buffer.alloc(0)});
    assert.deepEqual(calls,[[2048,'preview'],[0,'final']]);await request('end',{seq:2});
    assert.equal((await request('warm',{mode:'game'})).mode,'game');
    await request('open',{mode:'game'});await request('preview',{pcm:Buffer.alloc(2048)});await request('cancel');
    await request('open');assert.equal(engine.state().mode,'fast');
  }finally{await engine.dispose()}
  assert.equal(live,0);
});
