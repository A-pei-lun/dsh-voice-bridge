const {useState,useRef,useEffect,useLayoutEffect}=React;
const prefKey='dsh.voice-bridge.mode.v1';
const NS='dsh-voice-bridge';
const zh={...cloudZh,fast:'极速',game:'游戏',gpuFast:'RTX 4070 · 独显',gpuGame:'Intel · 核显',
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
const en={...cloudEn,fast:'Fast',game:'Game',gpuFast:'RTX 4070 · Discrete',gpuGame:'Intel · Integrated',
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
.qv-menu{position:fixed;z-index:12000;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;width:min(298px,calc(100vw - 24px));padding:10px;box-shadow:0 6px 28px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent);font-size:13px;line-height:1.45;max-height:calc(100dvh - 24px);overflow:auto}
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
    cloud:'M6 18a4.5 4.5 0 0 1-.5-9A6.6 6.6 0 0 1 18 8a5 5 0 0 1 0 10M12 21V11m-3 3 3-3 3 3',
    settings:'M3 7h9m4 0h5M3 17h4m4 0h10M16 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    fast:'M14 2 4 14h7l-1 8 10-13h-7Z',game:'M7 6h10c3 0 4 4 5 11 0 2-2 3-4 1l-3-3H9l-3 3c-2 2-4 1-4-1C3 10 4 6 7 6ZM6 11h4m-2-2v4m7-2h.2M18 10h.2'};
  return h('svg',{width:size,height:size,viewBox:'0 0 24 24','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.9,strokeLinecap:'round',strokeLinejoin:'round'},
    kind==='stop'?h('rect',{x:5,y:5,width:14,height:14,fill:'currentColor',stroke:'none',rx:3}):h('path',{d:paths[kind]}));
}
const spin=()=>h('span',{className:'qv-spinner','aria-hidden':true});
const pref=()=>{try{const value=localStorage.getItem(prefKey);return ['direct','game'].includes(value)?value:'fast'}catch{return 'fast'}};
const keyButton=(label,action,child,css,opts={})=>h('button',{type:'button',className:css,title:label,'aria-label':label,
  onMouseDown:e=>e.preventDefault(),onClick:action,...opts},child);

function ModePicker({t,mode,choose,anchor,dismiss,info,model,hasNote,cloudPrefs,showSettings}) {
  const ref=useRef(null);
  const [config,setConfig]=useState(showSettings),[cloudState,setCloudState]=useState(null);
  useEffect(()=>{
    if(config)return;
    const ctl=new AbortController();
    invokeCloud('status',{region:cloudPrefs.region,signal:ctl.signal}).then(s=>{if(!ctl.signal.aborted)setCloudState(s)},()=>{if(!ctl.signal.aborted)setCloudState({error:true})});
    return ()=>ctl.abort();
  },[config,cloudPrefs.region]);
  useLayoutEffect(()=>{
    const popup=ref.current;
    const place=()=>{
      if(!anchor.current)return;
      const r=anchor.current.getBoundingClientRect();
      popup.style.left=Math.max(12,Math.min(innerWidth-12,r.right)-popup.offsetWidth)+'px';
      popup.style.top=Math.max(12,Math.min(innerHeight-popup.offsetHeight-12,r.top-popup.offsetHeight-8))+'px';
    };
    place();const observer=new ResizeObserver(place);observer.observe(popup);
    const outside=e=>{if(!popup.contains(e.target)&&!anchor.current?.contains(e.target))dismiss(false)};
    const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(config)setConfig(false);else dismiss(true)}};
    document.addEventListener('pointerdown',outside,true); document.addEventListener('focusin',outside,true);
    document.addEventListener('keydown',key,true);window.addEventListener('resize',place);document.addEventListener('scroll',place,true);
    return ()=>{
      observer.disconnect();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside,true);
      document.removeEventListener('keydown',key,true);window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true);
    };
  },[config,info]);
  useLayoutEffect(()=>{ref.current.scrollTop=0;ref.current.querySelector(config?'select':'[aria-pressed=true]')?.focus({preventScroll:true})},[config]);
  const ready=!!info?.device;
  const selectCloud=prefs=>choose('cloud','cloud',prefs);
  const setup=()=>setConfig(true);
  const region=t(cloudPrefs.region==='cn-beijing'?'cloudBeijing':'cloudSingapore');
  if(config)return h('div',{ref,className:'qv-menu qv-config',role:'group','aria-label':t('cloudSettings')},
    h(CloudSettings,{t,initial:cloudPrefs,back:()=>setConfig(false),select:selectCloud,refresh:(id,state)=>{if(id===cloudPrefs.region)setCloudState(state)}}));
  return h('div',{ref,className:'qv-menu',role:'group','aria-label':t('mode')},
    h('div',{className:'qv-meta'},'Qwen3-ASR · 1.7B',h('span',{title:info?.device},t(!info?'checking':info.error?'unknown':info.busy?'busy':info.loading?'warm':ready?'native':'idle'))),
    ...['fast','game'].map(k=>h('button',{type:'button',className:'qv-option',key:k,'aria-pressed':k===mode,disabled:!!info?.busy,onClick:()=>choose(k,'warm')},
      glyph(k),t(k),h('span',{className:'qv-sub'},t(k==='fast'?'gpuFast':'gpuGame')),k===mode&&glyph('check',16))),
    (mode==='fast'||mode==='game')&&h('div',{className:'qv-bottom'},h('span',{className:'qv-sub'},t('local')),
      h('button',{type:'button',disabled:!info||!!info.busy||!!info.loading,onClick:()=>choose(mode,ready?'release':'warm')},t(ready?'release':'load'))),
    h('div',{className:'qv-rule'}),
    h('div',{className:'qv-cloud-line'},
      h('button',{type:'button',className:'qv-option qv-cloud','aria-pressed':mode==='cloud',disabled:!!info?.busy,
        onClick:()=>cloudState?.configured?selectCloud(cloudPrefs):setup()},glyph('cloud'),t('cloud'),
        h('span',{className:'qv-sub'},cloudState?.configured?region+' · '+t('cloudSaved'):t('cloudProvider')),mode==='cloud'&&glyph('check',15)),
      keyButton(t('cloudSettings'),setup,cloudState?.configured?glyph('settings',16):t('cloudSetup'),'qv-gear')),
    h('div',{className:'qv-cloud-info'},t('cloudPrivacy')),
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
  const [cloudPrefs,setCloudPrefs]=useState(readCloudPrefs),[showSettings,setShowSettings]=useState(false);
  const ids=useInput(s=>s.attachmentIds),ordinary=useSession(s=>s.subagent===null);
  const direct=mode==='direct',cloud=mode==='cloud';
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
    const update=e=>{if(e.key===prefKey&&!current.current)setMode(old=>old==='cloud'?old:pref())};
    document.addEventListener('keydown',esc,true);document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',dispose);window.addEventListener('storage',update);
    return ()=>{mounted.current=false;dispose();document.removeEventListener('keydown',esc,true);
      document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',dispose);window.removeEventListener('storage',update)};
  },[]);
  function feedback(msg,text=''){setMessage(msg);setPending(text);setPhase('feedback');}
  const dismiss=focus=>{setMenu(false);if(focus)anchor.current?.focus({preventScroll:true})};
  async function toggle(settings=false){
    if(menu)return dismiss(true);
    setShowSettings(settings===true);setInfo(null);setMenu(true);
    try{const next=await invokeVoice('status');if(mounted.current)setInfo(next)}catch{if(mounted.current)setInfo({error:true})}
  }
  async function choose(next,action,prefs){
    const remote=action==='direct'||action==='cloud';
    dismiss(true);setSwitching(remote?'checkingRoute':action==='release'?'unloading':next==='fast'?'toFast':'toGame');
    try{
      if(action==='direct'){
        if(!ordinary)throw new Error(t('noteUnavailable'));
        await voice.prepareNote();
      }
      if(action==='cloud'){
        const status=await invokeCloud('status',{region:prefs.region});
        if(!status.configured)throw new Error(t('cloudMissing'));
        if(status.busy)throw new Error(t('busy'));
      }
      const state=remote?await invokeVoice('release',{mode:'fast'}):await invokeVoice(action,{mode:next});
      // Never switch other tabs to a mode which uploads audio while recording.
      if(action==='cloud'&&mounted.current)setCloudPrefs(prefs);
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
    const Capture=cloud?CloudDictation:direct?VoiceNote:Dictation;
    r.stream=new Capture({mode,options:cloudPrefs,
      notify:patch=>{if(owns())setData(old=>({...old,...patch}))},
      complete:text=>{
        if(!owns())return;
        if(direct){void stage(text,r);return;}
        current.current=null;
        if(!text)return feedback(t('silent'));
        if(!inputActions.insertText(text,r.target))return feedback(t('conflict'),text);
        setData({});setPhase('idle');
      },
      fail:(e,text)=>{if(owns()){dispose();if(cloud&&!text)setModeError(true);feedback(e?.message||t(cloud?'cloudFailed':'failed'),text)}},
    });
    current.current=r;
    try {
      if(direct){await voice.prepareNote(r.mic.signal);if(!owns())return;}
      if(cloud){
        const state=await invokeCloud('status',{region:cloudPrefs.region,signal:r.mic.signal});
        if(!owns())return;
        if(!state.configured)throw new Error(t('cloudMissing'));
        if(state.busy)throw new Error(t('busy'));
      }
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
  const recordLabel=t(cloud?'cloudRecord':direct?'noteTitle':'start');
  if(!active)return h('div',{className:'qv-box','data-qwen-mode':mode},
    cloud&&cloudPrefs.temporary&&h('span',{role:'status',className:'qv-pending',title:t('cloudStorage')},t('cloudOnce')),
    hasNote&&h('span',{role:'status',className:'qv-pending',title:t('notePending'),'aria-label':t('notePending')},t('noteBadge')),
    keyButton(recordLabel+' · '+t(mode),start,glyph(cloud?'cloud':direct?'direct':'mic',19),'qv-mic',{disabled:!!locked||!!switching}),
    keyButton(switching?t(switching):t('mode')+' · '+t(cloud?'cloud':direct?'direct':mode==='fast'?'gpuFast':'gpuGame'),toggle,
      switching?h('span',{role:'status'},spin(),' ',t(switching)):h(React.Fragment,null,t(mode),glyph('down',12)),'qv-switch',
      {ref:anchor,disabled:!!switching,'aria-expanded':menu}),
    menu&&h(Portal,null,h(ModePicker,{mode,anchor,t,info,choose,dismiss,model:voice.currentModel(),hasNote,cloudPrefs,showSettings})));
  const label=cloud?t(phase==='asking'?'cloudAsk':phase==='final'?'cloudEnding':data.ready?'listen':'cloudConnect'):
    phase==='asking'?t('ask'):direct?t(phase==='final'?'noteSaving':'noteListen'):phase==='final'?t(data.ready?'finishing':'waiting'):!data.ready?t('first'):t('listen');
  return h('div',{className:'qv-row','data-qwen-phase':phase},
    keyButton(t(phase==='feedback'?'discard':'cancel'),cancel,glyph('close'),'qv-circle'),
    phase==='feedback' ? h(React.Fragment,null,
      h('div',{className:'qv-label',role:'alert',title:message,ref:caption},message,pending&&h('div',{className:'qv-caption'},pending)),
      modeError ? keyButton(t(cloud?'cloudSettings':'back'),()=>{cancel();void toggle(cloud)},t(cloud?'cloudSettings':'back'),'qv-link') :
      retryBlob ? keyButton(t('noteRetry'),()=>void stage(retryBlob),t('noteRetry'),'qv-link',{disabled:locked}) :
      pending ? keyButton(t('insert'),insert,t('insert'),'qv-link',{disabled:locked}):keyButton(recordLabel,start,t(cloud?'cloudRetry':'retry'),'qv-link',{disabled:locked})) :
    h(React.Fragment,null,
      cloud&&phase!=='asking'&&h('span',{className:'qv-cloud-upload',title:t('cloudPrivacy')},glyph('cloud',16),h('span',null,t(phase==='record'&&data.ready?'cloudActive':'cloud'))),
      phase==='record'?h('span',{className:'qv-meter','aria-label':t('recording')},...[8,15,20,13,7].map((v,i)=>h('i',{key:i,style:{height:3+v*(data.level||0)}}))):spin(),
      heard?h('div',{role:'status','aria-label':t('preview'),className:'qv-caption',ref:caption,title:(data.stable||'')+(data.live||'')},data.stable,h('span',{className:'qv-live'},data.live)):
        h('span',{className:'qv-label',role:'status'},label),
      phase==='record'&&h('span',{className:'qv-time'},time),
      phase==='final'&&heard&&h('span',{className:'qv-time'},label),
      phase==='record'&&keyButton(t(direct?'noteStop':'stop'),stop,glyph('stop',18),'qv-circle qv-finish')));
}

function LocalVoice(props){
  return h(React.Fragment,null,h('style',null,qcss+cloudCSS),h(Recorder,{...props,key:props.sessionId}));
}
function mountQwen(ctx){
  ctx.effect(()=>ctx.locale.register(NS,{zh,en,ja:en,fr:en,de:en,es:en,pt:en,ru:en}));
  ctx.slots.inject('conversation.input.activity',()=>ctx.slots.register({name:'conversation.input.activity',priority:-20,locale:NS,
    inject:sessionId=>({voice:noteActions(ctx,sessionId)})},LocalVoice));
}
