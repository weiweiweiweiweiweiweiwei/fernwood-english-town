/* Fernwood 網頁版：把遊戲原本向 Claude 要的功能，換成玩家自己的 Gemini、ElevenLabs 金鑰和 Supabase。
   遊戲透過 window.claude.use(名稱) 取得功能；這裡提供同樣的介面：
   sample（AI 文字，Gemini）、tts（語音，ElevenLabs）、dictation（語音輸入，瀏覽器內建）、db 與 user（雲端存檔，Supabase）。 */
(function(){
'use strict';
const SKEY='fw-settings';
const NPCS=[['mom','媽媽 Mom'],['okafor','隔壁鄰居 Mr. Okafor'],['jamie','咖啡師 Jamie'],['rivera','四年級導師 Ms. Rivera'],['grant','八年級導師 Mr. Grant'],['milo','好朋友 Milo']];
/* 每個角色一開始的聲音（ElevenLabs 內建聲音，任何金鑰都能用）；玩家可在設定頁改 */
const DEF_VOICES={mom:'EXAVITQu4vr4xnSDxMaL',okafor:'nPczCjzI2devNBz1zQrb',jamie:'TX3LPaxmHKxFdv7VOQHJ',rivera:'cgSgspJ2msm6clMCkdW9',grant:'cjVigY5qzO86Huf0OWal',milo:'bIHbv24MWmeRgasZH58o'};
const DEF_VOICE='cgSgspJ2msm6clMCkdW9';
const VOICE_NAMES={EXAVITQu4vr4xnSDxMaL:'Sarah（女，溫暖安心）',nPczCjzI2devNBz1zQrb:'Brian（男，低沉溫和）',TX3LPaxmHKxFdv7VOQHJ:'Liam（男，年輕有活力）',cgSgspJ2msm6clMCkdW9:'Jessica（女，年輕明亮）',cjVigY5qzO86Huf0OWal:'Eric（男，沉穩可靠）',bIHbv24MWmeRgasZH58o:'Will（男，輕鬆隨和）'};
const DEF={gemKey:'',gemModel:'',gemAuto:'',elKey:'',elModel:'eleven_flash_v2_5',defVoice:DEF_VOICE,voices:{},stability:0.5,similarity:0.75,style:0,font:'pixel'};
function settings(){let s={};try{s=JSON.parse(localStorage.getItem(SKEY)||'{}')||{}}catch(e){}const mine={};Object.entries((s&&s.voices)||{}).forEach(([k,v])=>{if(v)mine[k]=v});return Object.assign({},DEF,s,{defVoice:(s&&s.defVoice)||DEF_VOICE,voices:Object.assign({},DEF_VOICES,mine)})}
function saveSettings(s){localStorage.setItem(SKEY,JSON.stringify(s))}
const hasGemini=()=>!!settings().gemKey;
const hasEleven=()=>!!settings().elKey;

/* ---------- Supabase ---------- */
const CFG=window.FW_CONFIG||{};
let sb=null;
try{if(CFG.supabaseUrl&&CFG.supabaseKey&&window.supabase&&window.supabase.createClient)sb=window.supabase.createClient(CFG.supabaseUrl,CFG.supabaseKey,{auth:{persistSession:true,autoRefreshToken:true}})}catch(e){console.warn('Supabase 無法啟動',e)}
async function uid(){if(!sb)return null;try{const {data}=await sb.auth.getSession();return data&&data.session&&data.session.user?data.session.user.id:null}catch(e){return null}}

const LIFE=/^data\/users\/([^/]+)\/life$/,CHAT=/^data\/users\/([^/]+)\/lists\/chat-([^/]+)\/(\d+)$/,CHATS=/^data\/users\/([^/]+)\/lists\/chat-([^/]+)$/;
const snap=(row)=>({exists:!!row,data:()=>row?row.data:undefined,metadata:{fromCache:false}});
const db={
 doc(path){
  let m;
  if((m=path.match(LIFE))){const u=m[1];return{
   async get(){const {data,error}=await sb.from('saves').select('data').eq('user_id',u).maybeSingle();if(error)throw error;return snap(data)},
   async set(obj){const {error}=await sb.from('saves').upsert({user_id:u,data:obj,updated_at:new Date().toISOString()});if(error)throw error}}}
  if((m=path.match(CHAT))){const [,u,npc,at]=m;return{
   async get(){const {data,error}=await sb.from('chats').select('data').eq('user_id',u).eq('npc',npc).eq('at',+at).maybeSingle();if(error)throw error;return snap(data)},
   async set(obj){const {error}=await sb.from('chats').upsert({user_id:u,npc,at:+at,data:obj,updated_at:new Date().toISOString()});if(error)throw error}}}
  throw new Error('不支援的路徑：'+path)},
 collection(path){
  const m=path.match(CHATS);if(!m)throw new Error('不支援的路徑：'+path);
  const [,u,npc]=m;const q={lt:null,desc:false,lim:50};
  const b={where(f,op,v){if(f==='at'&&op==='<')q.lt=v;return b},orderBy(f,dir){q.desc=dir==='desc';return b},limit(n){q.lim=n;return b},
   async get(){let r=sb.from('chats').select('at,data').eq('user_id',u).eq('npc',npc);if(q.lt!=null)r=r.lt('at',q.lt);
    const {data,error}=await r.order('at',{ascending:!q.desc}).limit(q.lim);if(error)throw error;
    return{docs:(data||[]).map(x=>({id:String(x.at),data:()=>x.data})),metadata:{fromCache:false}}}};
  return b}};
const user={id:uid};

/* ---------- Gemini（AI 文字） ---------- */
const GAPI='https://generativelanguage.googleapis.com/v1beta';
async function listGeminiModels(key){
 let all=[],tok='';
 do{const res=await fetch(GAPI+'/models?pageSize=1000'+(tok?'&pageToken='+encodeURIComponent(tok):''),{headers:{'x-goog-api-key':key}});
  const j=await res.json().catch(()=>({}));if(!res.ok)throw new Error((j.error&&j.error.message)||('HTTP '+res.status));
  all=all.concat(j.models||[]);tok=j.nextPageToken||''}while(tok);
 return all.filter(m=>(m.supportedGenerationMethods||[]).includes('generateContent')).map(m=>m.name.replace(/^models\//,''))
  .filter(n=>/^gemini/i.test(n)&&!/tts|live|image|embed|audio|robotics|computer|learnlm|exp|customtools/i.test(n))}
function rankModel(n){const v=parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/)||[])[1]||0);return v*10+(/flash/.test(n)?4:0)-(/lite/.test(n)?3:0)-(/pro/.test(n)?2:0)+(/preview/.test(n)?0:1)}
async function geminiModel(s){
 if(s.gemModel)return s.gemModel;if(s.gemAuto)return s.gemAuto;
 const ms=await listGeminiModels(s.gemKey);if(!ms.length)throw new Error('你的 Gemini 金鑰找不到可用的文字模型');
 ms.sort((a,b)=>rankModel(b)-rankModel(a));const cur=settings();cur.gemAuto=ms[0];saveSettings(cur);return ms[0]}
function thinkingFor(model){if(/gemini-2\.5-flash/.test(model))return{thinkingBudget:0};if(/gemini-[3-9]/.test(model))return{thinkingLevel:'low'};return null}
async function gemini(prompt,{json=true}={}){
 const s=settings();if(!s.gemKey)throw new Error('沒有 Gemini 金鑰');
 const model=await geminiModel(s);
 const gen={};if(json)gen.responseMimeType='application/json';
 const think=thinkingFor(model);
 const call=async(withThink)=>{const body={contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:Object.assign({},gen,withThink&&think?{thinkingConfig:think}:{})};
  const res=await fetch(GAPI+'/models/'+encodeURIComponent(model)+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':s.gemKey},body:JSON.stringify(body)});
  const j=await res.json().catch(()=>({}));return{res,j}};
 let {res,j}=await call(true);
 if(!res.ok&&think&&res.status===400&&/think/i.test(JSON.stringify(j)))({res,j}=await call(false));
 if(!res.ok){if(res.status===404&&s.gemAuto&&!s.gemModel){const cur=settings();cur.gemAuto='';saveSettings(cur)}
  const e=new Error('Gemini：'+((j.error&&j.error.message)||('HTTP '+res.status)));e.code='http_'+res.status;throw e}
 const parts=(j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts)||[];
 const text=parts.filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('').trim();
 if(!text)throw new Error('Gemini 沒有回應文字');
 if(!json)return text;
 try{return JSON.parse(text)}catch(e){const m=text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);if(m)return JSON.parse(m[0]);throw new Error('Gemini 回傳的不是 JSON')}}
const sample={json:(prompt)=>gemini(prompt,{json:true}),text:(prompt)=>gemini(prompt,{json:false}),model:()=>geminiModel(settings())};

/* ---------- ElevenLabs（語音） ---------- */
const EAPI='https://api.elevenlabs.io';
const RATE=24000;
let actx=null;
function audio(){if(!actx)actx=new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume();return actx}
const voiceFor=(s,npc)=>(npc&&s.voices[npc])||s.defVoice||'';
function elBody(s,text,rate){const vs={stability:+s.stability,similarity_boost:+s.similarity,style:+s.style,use_speaker_boost:true};
 if(rate&&Math.abs(rate-1)>0.01)vs.speed=Math.min(1.2,Math.max(0.7,rate));return JSON.stringify({text,model_id:s.elModel||'eleven_flash_v2_5',voice_settings:vs})}
const stateCbs=[];let cur=null;
function setState(state,reason){stateCbs.forEach(cb=>{try{cb({state,reason})}catch(e){}})}
function stopCur(reason){if(!cur)return;const c=cur;cur=null;try{c.ac.abort()}catch(e){}c.srcs.forEach(x=>{try{x.stop()}catch(e){}});clearInterval(c.poll);
 const err={code:reason||'viewer_stopped'};c.reject(err);setState('idle',reason||'viewer_stopped')}
const warmAt={};
function speakEl(text,o={}){
 const s=settings();const vid=o.elVoice||voiceFor(s,o.npc);
 stopCur('viewer_stopped');
 if(!s.elKey)return Promise.reject({code:'not_granted',message:'沒有 ElevenLabs 金鑰'});
 if(!vid)return Promise.reject({code:'no_voice',message:'這個角色還沒設定聲音 ID'});
 const a=audio();
 return new Promise((resolve,reject)=>{
  const c={ac:new AbortController(),srcs:[],reject,poll:null};cur=c;let nextT=0,left=null,started=false;
  const play=u=>{if(left){const m=new Uint8Array(left.length+u.length);m.set(left);m.set(u,left.length);u=m;left=null}
   if(u.length%2){left=u.slice(u.length-1);u=u.slice(0,u.length-1)}const n=u.length>>1;if(!n)return;
   const dv=new DataView(u.buffer,u.byteOffset,u.length);const buf=a.createBuffer(1,n,RATE);const ch=buf.getChannelData(0);
   for(let i=0;i<n;i++)ch[i]=dv.getInt16(i*2,true)/32768;
   const src=a.createBufferSource();src.buffer=buf;src.connect(a.destination);const at=Math.max(a.currentTime+0.03,nextT);src.start(at);nextT=at+buf.duration;c.srcs.push(src);
   if(!started){started=true;setState('speaking')}};
  (async()=>{
   const res=await fetch(EAPI+'/v1/text-to-speech/'+encodeURIComponent(vid)+'/stream?output_format=pcm_'+RATE,{method:'POST',signal:c.ac.signal,
    headers:{'xi-api-key':s.elKey,'Content-Type':'application/json'},body:elBody(s,text,o.rate)});
   if(!res.ok){let m='';try{const j=await res.json();m=(j.detail&&(j.detail.message||j.detail.status))||''}catch(e){}throw{code:'http_'+res.status,message:m}}
   warmAt[vid]=Date.now();
   const rd=res.body.getReader();for(;;){const {done,value}=await rd.read();if(done)break;if(cur!==c)return;if(value&&value.length)play(value)}
   if(cur!==c)return;
   c.poll=setInterval(()=>{if(cur!==c){clearInterval(c.poll);return}if(a.currentTime>=nextT-0.02){clearInterval(c.poll);cur=null;setState('idle','completed');resolve()}},60);
  })().catch(e=>{if(cur!==c)return;cur=null;setState('idle','error');reject(e&&e.code?e:{code:'error',message:String(e&&e.message||e)})});
 })}
/* 熱身：ElevenLabs 第一次用某個聲音會慢很多，先用很短的字叫醒它（約 3 個字元的額度） */
function warmVoice(vid){const s=settings();if(!s.elKey||!vid)return;if(warmAt[vid]&&Date.now()-warmAt[vid]<4*60*1000)return;warmAt[vid]=Date.now();
 fetch(EAPI+'/v1/text-to-speech/'+encodeURIComponent(vid)+'/stream?output_format=pcm_'+RATE,{method:'POST',headers:{'xi-api-key':s.elKey,'Content-Type':'application/json'},body:elBody(s,'Hi.',1)})
  .then(r=>r.ok?r.arrayBuffer():Promise.reject(r.status)).catch(()=>{delete warmAt[vid]})}
function warm(npc){warmVoice(voiceFor(settings(),npc))}
function warmAll(){const s=settings();const ids=new Set([s.defVoice,...Object.values(s.voices)].filter(Boolean));[...ids].forEach((id,i)=>setTimeout(()=>warmVoice(id),i*400))}
const tts={speak:speakEl,stop(){stopCur('viewer_stopped');return Promise.resolve()},onState(cb){stateCbs.push(cb);return()=>{const i=stateCbs.indexOf(cb);if(i>=0)stateCbs.splice(i,1)}},setRate(){}};

/* ---------- 語音輸入（瀏覽器內建，Chrome、Edge 可用） ---------- */
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
let dict=null;
if(SR){const cb={partial:[],final:[],state:[]};let rec=null;const emit=(k,v)=>cb[k].forEach(f=>{try{f(v)}catch(e){}});
 dict={onPartial(f){cb.partial.push(f)},onFinal(f){cb.final.push(f)},onState(f){cb.state.push(f)},
  start(){return new Promise((ok,fail)=>{if(rec)try{rec.abort()}catch(e){}
   const r=new SR();rec=r;r.lang='en-US';r.continuous=true;r.interimResults=true;let opened=false;
   r.onstart=()=>{opened=true;emit('state',{state:'listening'});ok()};
   r.onresult=e=>{let interim='';for(let i=e.resultIndex;i<e.results.length;i++){const t=e.results[i][0].transcript;if(e.results[i].isFinal)emit('final',{text:t.trim()});else interim+=t}emit('partial',{text:interim.trim()})};
   r.onerror=e=>{if(!opened){fail({code:/not-allowed|service-not-allowed/.test(e.error)?'not_granted':'error',message:e.error})}};
   r.onend=()=>{if(rec===r)rec=null;emit('state',{state:'idle'})};
   try{r.start()}catch(e){fail({code:'error',message:String(e)})}})},
  stop(){if(rec)try{rec.stop()}catch(e){}return Promise.resolve()}}}

/* ---------- 對外 ---------- */
window.claude={use(name){
 switch(name){
  case 'sample':return Promise.resolve(hasGemini()?sample:null);
  case 'tts':return Promise.resolve(hasEleven()?tts:null);
  case 'dictation':return Promise.resolve(dict);
  case 'db':return Promise.resolve(sb?db:null);
  case 'user':return Promise.resolve(sb?user:null);
  default:return Promise.resolve(null)}}};
/* ---------- 英文字體（中文一律用 Noto Sans TC） ---------- */
const FONTS={
 pixel:{n:'像素字體（原本的）',css:'"Pixelify Sans"',g:''},
 andika:{n:'Andika：專為初學閱讀設計，a、g 都是課本寫法',css:'"Andika"',g:'Andika:wght@400;700'},
 atkinson:{n:'Atkinson Hyperlegible：每個字母都很好分辨',css:'"Atkinson Hyperlegible"',g:'Atkinson+Hyperlegible:wght@400;700'},
 lexend:{n:'Lexend：字距寬，讀起來輕鬆',css:'"Lexend"',g:'Lexend:wght@400;600'},
 nunito:{n:'Nunito：圓潤可愛',css:'"Nunito"',g:'Nunito:wght@400;700'},
 system:{n:'電腦內建字體',css:'system-ui,"Segoe UI",Arial',g:''}};
function loadFont(k){const f=FONTS[k];if(!f||!f.g||document.getElementById('fwfont-'+k))return;const l=document.createElement('link');l.id='fwfont-'+k;l.rel='stylesheet';l.href='https://fonts.googleapis.com/css2?family='+f.g+'&display=swap';document.head.appendChild(l)}
function applyFont(k){k=FONTS[k]?k:'pixel';loadFont(k);if(k==='pixel')document.documentElement.style.removeProperty('--f');else document.documentElement.style.setProperty('--f',FONTS[k].css+',"Noto Sans TC",system-ui,sans-serif')}
applyFont(settings().font);
window.FW={FONTS,loadFont,applyFont,NPCS,DEF_VOICES,DEF_VOICE,VOICE_NAMES,settings,saveSettings,hasGemini,hasEleven,warm,warmAll,sb,uid,gemini,listGeminiModels,rankModel,speakEl,stopVoice:()=>stopCur('viewer_stopped'),voiceFor,EAPI};
if(hasEleven())setTimeout(warmAll,1500);
})();
