const cloudZh={
  cloud:'云端识别',cloudSettings:'云端设置',cloudProvider:'千问 · 实时转写',cloudSetup:'配置',
  cloudPrivacy:'录音时即传给千问，可能计费。停止后只插入文字。',
  cloudPolicy:'录音会实时传给所选地域的千问服务，可能计费。取消只能停止后续上传。',
  cloudScope:'仅对当前会话启用，不自动发送消息。',cloudAsk:'准备云端录音…',cloudConnect:'连接千问中，正在录音…',
  cloudRetry:'重新录音并上传',cloudCheck:'重试检查',cloudOnce:'偏好仅本次有效',
  cloudActive:'正在上传 · 千问',cloudEnding:'正在等待云端定稿…',cloudRecord:'云端识别 · 开始录音并实时上传至千问',
  cloudRegion:'服务地域',cloudBeijing:'北京',cloudSingapore:'新加坡',cloudLanguage:'识别语言',cloudAuto:'自动识别',
  cloudZH:'中文',cloudMix:'中文 + 英语',cloudEN:'英语',cloudJA:'日语',cloudKO:'韩语',cloudPolish:'文本润色',
  cloudOff:'关闭 · 保留原话',cloudLight:'轻度 · 去除口头重复',cloudSmart:'智能 · 整理表达',
  cloudHint:'润色可能改写原话，发送前请核对数字和专有名词。',cloudCredential:'千问 API Key',
  cloudPlaceholder:'填写该地域的 API Key',cloudReplace:'已保存 · 留空不更换',cloudKeyInfo:'按地域存入本机 DSH 凭据库，不会回显。保存不验证额度。',
  cloudGet:'获取 API Key',cloudSave:'保存并选用',cloudSaving:'保存中…',cloudClear:'移除密钥',cloudConfirm:'确认移除',
  cloudSaved:'已配置',cloudNone:'未配置',cloudReadOnly:'此凭据库只读。',cloudMissing:'请先配置所选地域的 API Key。',
  cloudStorage:'此浏览器无法保存偏好，当前选择仅本次有效。',cloudBack:'返回',cloudRemoved:'已移除该地域的密钥。',
  cloudInvalid:'请填写有效的 API Key，不要包含空格或换行。',cloudFailed:'云端识别不可用，请检查云端设置。',
};
const cloudEn={
  cloud:'Cloud ASR',cloudSettings:'Cloud settings',cloudProvider:'Qwen · Live text',cloudSetup:'Setup',
  cloudPrivacy:'Audio streams to Qwen as you record. Charges may apply. Stop to insert text.',
  cloudPolicy:'Audio streams to Qwen in this region while recording. Charges may apply. Cancel stops future uploads only.',
  cloudScope:'Selected in this conversation only. Never auto-sends.',cloudAsk:'Preparing cloud recording…',cloudConnect:'Recording · Connecting to Qwen…',
  cloudRetry:'Record & upload again',cloudCheck:'Retry check',cloudOnce:'Temporary settings',
  cloudActive:'Streaming · Qwen',cloudEnding:'Waiting for final transcript…',cloudRecord:'Record and stream audio to Qwen for transcription',
  cloudRegion:'Region',cloudBeijing:'Beijing',cloudSingapore:'Singapore',cloudLanguage:'Language',cloudAuto:'Automatic',
  cloudZH:'Chinese',cloudMix:'Chinese + English',cloudEN:'English',cloudJA:'Japanese',cloudKO:'Korean',cloudPolish:'Text cleanup',
  cloudOff:'Off · Keep original',cloudLight:'Light',cloudSmart:'Smart',cloudHint:'Cleanup may change wording. Check names and numbers before sending.',
  cloudCredential:'Qwen API key',cloudPlaceholder:'API key for this region',cloudReplace:'Saved · Blank to keep',
  cloudKeyInfo:'Stored by region in the local DSH credential store. Never shown again. Saving does not check your quota.',
  cloudGet:'Get API key',cloudSave:'Save & select',cloudSaving:'Saving…',cloudClear:'Remove key',cloudConfirm:'Confirm removal',
  cloudSaved:'Configured',cloudNone:'Not configured',cloudReadOnly:'Credential store is read-only.',cloudMissing:'Configure an API key for the selected region first.',
  cloudStorage:'Preferences cannot persist in this browser.',cloudBack:'Back',cloudRemoved:'Key removed for this region.',
  cloudInvalid:'Enter a valid API key without spaces or line breaks.',cloudFailed:'Cloud ASR unavailable. Check cloud settings.',
};
const cloudCSS=`
.qv-cloud-line{display:flex;align-items:center;gap:2px}
.qv-cloud-line .qv-option{flex:1;min-width:0}
.qv-cloud-line .qv-gear,.qv-cloud-top button,.qv-cloud-foot button{color:var(--dsw-alias-brand-primary);font-size:12px}
.qv-cloud-line .qv-gear{padding:5px}
.qv-cloud-info{margin:0 8px 6px;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary);text-align:left;white-space:normal}
.qv-menu.qv-config{width:min(322px,calc(100vw - 24px));padding:14px;white-space:normal;text-align:left}
.qv-cloud-top,.qv-cloud-foot,.qv-cloud-select,.qv-cloud-key{display:flex;align-items:center;justify-content:space-between;gap:8px}
.qv-cloud-top{margin-bottom:7px}.qv-cloud-top button{padding:3px}
.qv-cloud-top strong{font-size:14px}.qv-cloud-model{display:block;font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:10px}
.qv-config .qv-cloud-select{margin-top:8px;font-size:13px}
.qv-config select,.qv-config input{font:inherit;font-size:13px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 8px;min-width:0;max-width:100%;height:34px}
.qv-config select{width:66%}.qv-config input{width:100%;margin:6px 0}
.qv-config :is(select,input,a):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.qv-config .qv-cloud-key{margin-top:14px}.qv-cloud-key a{color:var(--dsw-alias-brand-primary);font-size:12px}
.qv-config .qv-cloud-info{margin:2px 0 6px;overflow-wrap:anywhere}
.qv-cloud-notice{background:var(--dsw-alias-bg-layer-2);padding:8px 10px;border-radius:8px;margin-top:10px;font-size:12px;line-height:1.5}
.qv-cloud-foot{margin-top:12px;flex-wrap:wrap}.qv-cloud-foot .qv-cloud-save{margin-inline-start:auto;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);padding:7px 12px}
.qv-cloud-foot .qv-cloud-save:hover{background:var(--dsw-alias-brand-primary);filter:brightness(1.09)}
.qv-cloud-foot .qv-remove-key,.qv-cloud-error{color:var(--dsw-alias-state-error-primary);font-size:12px}
.qv-cloud-error{margin-top:8px;overflow-wrap:anywhere}.qv-cloud-upload{font-size:12px;color:var(--dsw-alias-brand-primary);display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.qv-box[data-qwen-mode=cloud] .qv-switch{color:var(--dsw-alias-brand-primary)}
@media(max-width:560px){.qv-cloud-upload span{display:none}}
`;
const regions=[['cn-beijing','cloudBeijing'],['ap-southeast-1','cloudSingapore']];
const languages=[['auto','cloudAuto'],['zh-en','cloudMix'],['zh','cloudZH'],['en','cloudEN'],['ja','cloudJA'],['ko','cloudKO']];
const polishes=[['off','cloudOff'],['light','cloudLight'],['smart','cloudSmart']];
const cloudPrefKey=()=>prefKey+'.cloud-settings';
function readCloudPrefs(){
  let p;try{p=JSON.parse(localStorage.getItem(cloudPrefKey()))}catch{}
  const pick=(list,x)=>list.find(([id])=>id===x)?.[0]??list[0][0];
  return {region:pick(regions,p?.region),language:pick(languages,p?.language),polish:pick(polishes,p?.polish)};
}

function CloudSettings({t,initial,back,select,refresh}){
  const [prefs,setPrefs]=useState(initial),[state,setState]=useState(null),[saving,setSaving]=useState(false);
  const [error,setError]=useState(''),[remove,setRemove]=useState(false),[notice,setNotice]=useState('');
  const [checkError,setCheckError]=useState(''),[attempt,recheck]=useState(0);
  const secret=useRef(null),alive=useRef(false);
  useLayoutEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[]);
  const {region}=prefs;
  useEffect(()=>{
    const ctl=new AbortController();setCheckError('');
    invokeCloud('status',{region,signal:ctl.signal}).then(s=>{if(!ctl.signal.aborted)setState(s)},e=>{
      if(!ctl.signal.aborted)setCheckError(e.message||t('cloudFailed'));
    });
    return ()=>ctl.abort();
  },[region,attempt]);
  const field=(k,label,values)=>h('label',{className:'qv-cloud-select'},t(label),
    h('select',{value:prefs[k],disabled:saving,'aria-label':t(label),onChange:e=>{
      setRemove(false);setError('');setNotice('');
      if(k==='region'){secret.current.value='';setState(null)}
      setPrefs(old=>({...old,[k]:e.target.value}));
    }},...values.map(([id,n])=>h('option',{key:id,value:id},t(n)))));
  async function update(clear){
    if(!state||saving)return;
    if(clear&&!remove){setRemove(true);return}
    const apiKey=secret.current.value.trim();
    if(!clear&&!apiKey&&!state.configured){setError(t('cloudMissing'));secret.current.focus();return}
    if(!clear&&apiKey&&!/^[\x21-\x7e]{8,512}$/.test(apiKey)){setError(t('cloudInvalid'));return}
    setError('');setNotice('');setSaving(true);setRemove(false);
    try{
      const status=clear?await invokeCloud('clear',{region,confirm:true}):apiKey?await invokeCloud('save',{region,apiKey}):await invokeCloud('status',{region});
      if(!alive.current)return;
      secret.current.value='';setState(status);refresh(region,status);
      if(clear){setNotice(t('cloudRemoved'));return}
      if(!status.configured)throw new Error(t('cloudMissing'));
      let temporary=false;
      try{localStorage.setItem(cloudPrefKey(),JSON.stringify({region,language:prefs.language,polish:prefs.polish}))}catch{temporary=true}
      select({...prefs,temporary});
    }catch(e){if(alive.current)setError(e.message||t('cloudFailed'))}
    finally{if(alive.current)setSaving(false)}
  }
  return h('div',{className:'qv-cloud-form',onKeyDown:e=>{if(e.key!=='Escape')e.stopPropagation()},
    onPaste:e=>e.stopPropagation(),onCopy:e=>e.stopPropagation(),onCut:e=>e.stopPropagation()},
    h('div',{className:'qv-cloud-top'},h('strong',null,t('cloudSettings')),keyButton(t('cloudBack'),back,t('cloudBack'),'qv-back',{disabled:saving})),
    h('span',{className:'qv-cloud-model'},'Qwen-Audio-4-ASR-Streaming'),
    field('region','cloudRegion',regions),field('language','cloudLanguage',languages),field('polish','cloudPolish',polishes),
    prefs.polish!=='off'&&h('div',{className:'qv-cloud-info'},t('cloudHint')),
    h('div',{className:'qv-cloud-key'},h('span',null,t('cloudCredential')),h('a',{href:'https://platform.qianwenai.com/home/api-keys',target:'_blank',rel:'noopener noreferrer'},t('cloudGet'),' ↗')),
    h('input',{ref:secret,key:region,type:'password',autoComplete:'new-password',autoCapitalize:'none',spellCheck:false,maxLength:512,
      disabled:saving||!state?.writable,'aria-label':t('cloudCredential'),placeholder:t(checkError?'unknown':!state?'checking':state.configured?'cloudReplace':'cloudPlaceholder'),
      onChange:()=>{setRemove(false);setError('');setNotice('')},onKeyDown:e=>{if(e.key==='Enter')e.preventDefault()}}),
    h('div',{className:'qv-cloud-info'},t(state&&!state.writable?'cloudReadOnly':'cloudKeyInfo')),
    h('div',{className:'qv-cloud-notice'},t('cloudPolicy'),' ',t('cloudScope')),
    (checkError||error)&&h('div',{role:'alert',className:'qv-cloud-error'},checkError||error),notice&&h('div',{role:'status',className:'qv-cloud-info'},notice),
    h('div',{className:'qv-cloud-foot'},state?.configured&&state.writable&&keyButton(t(remove?'cloudConfirm':'cloudClear'),()=>void update(true),t(remove?'cloudConfirm':'cloudClear'),'qv-remove-key',{disabled:saving}),
      checkError?keyButton(t('cloudCheck'),()=>recheck(n=>n+1),t('cloudCheck'),'qv-cloud-save'):
        keyButton(t('cloudSave'),()=>void update(false),t(saving?'cloudSaving':'cloudSave'),'qv-cloud-save',{disabled:saving||!state||(!state.configured&&!state.writable)})));
}
