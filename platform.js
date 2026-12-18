/* Fernwood 網頁版：把遊戲原本向 Claude 要的功能，換成 Gemini、ElevenLabs 和 Supabase。
   兩種玩法：用主辦人發的邀請連結註冊帳號（AI、聲音都走主辦人的額度，透過 Supabase 上的 fw-play 轉送，存檔跟著帳號走、不存在電腦上），
   或填自己的金鑰（金鑰只存在這台電腦，直接送到 Google、ElevenLabs）。
   遊戲透過 window.claude.use(名稱) 取得功能：sample（AI 文字）、tts（語音）、dictation（語音輸入）、db 與 user（雲端存檔）。 */
(function(){
'use strict';
const SKEY='fw-settings';
const NPCS=[['mom','媽媽 Mom'],['okafor','隔壁鄰居 Mr. Okafor'],['jamie','咖啡師 Jamie'],['rivera','小學導師 Ms. Rivera'],['grant','國中導師 Mr. Grant'],['milo','好朋友 Milo'],['nina','家教 Nina'],['dad','爸爸 Dad'],['sis','姊姊 Emma'],['baby','妹妹 Lily'],['joe','爺爺 Grandpa Joe'],['dan','巡警 Officer Dan'],['nurse','護理師 Nurse Gomez'],['doctor','醫生 Dr. Patel'],['rosa','郵差 Rosa'],['hana','韓國觀光客 Hana'],['linda','自駕旅客 Linda'],['marcus','餐車老闆 Marcus'],['priya','慢跑的大學生 Priya'],['leo','滑板少年 Leo'],['betty','鄰居奶奶 Grandma Betty'],['sam','外送員 Sam'],['chloe','遛狗打工 Chloe'],['ray','街頭吉他手 Ray'],['abigail','社區志工 Abigail'],['ethan','新鄰居 Ethan'],['diego','修路工人 Diego'],['nora','旅客 Nora'],['mia','賣檸檬汁的 Mia'],['frank','計程車司機 Frank'],['olivia','影片部落客 Olivia'],['walt','園丁 Walt'],['jasmine','市集攤販 Jasmine'],['driver','司機（闖紅燈時）']];
/* 每個角色一開始的聲音（ElevenLabs 內建聲音，任何金鑰都能用）；玩家可在設定頁改 */
const DEF_VOICES={mom:'EXAVITQu4vr4xnSDxMaL',okafor:'nPczCjzI2devNBz1zQrb',jamie:'FGY2WhTYpPnrIDTdsKH5',rivera:'cgSgspJ2msm6clMCkdW9',grant:'cjVigY5qzO86Huf0OWal',milo:'bIHbv24MWmeRgasZH58o',nina:'XrExE9yKIg1WjnnlVkGX',dad:'iP95p4xoKVk53GoZ742B',sis:'hpp4J3VqNfWAUOO0d1Us',baby:'cgSgspJ2msm6clMCkdW9',joe:'pqHfZKP75CvOlQylNhV4',dan:'CwhRBWXzGAHq8TQ4Fs17',nurse:'SAz9YHcvj6GT2YYXdXww',doctor:'JBFqnCBsd6RMkjVDRZzb',driver:'SOYHLrjzK2X1ezoPC6cr',
 rosa:'EXAVITQu4vr4xnSDxMaL',nora:'EXAVITQu4vr4xnSDxMaL',hana:'cgSgspJ2msm6clMCkdW9',mia:'cgSgspJ2msm6clMCkdW9',linda:'hpp4J3VqNfWAUOO0d1Us',abigail:'hpp4J3VqNfWAUOO0d1Us',priya:'FGY2WhTYpPnrIDTdsKH5',olivia:'FGY2WhTYpPnrIDTdsKH5',betty:'XrExE9yKIg1WjnnlVkGX',chloe:'SAz9YHcvj6GT2YYXdXww',jasmine:'SAz9YHcvj6GT2YYXdXww',
 marcus:'iP95p4xoKVk53GoZ742B',leo:'TX3LPaxmHKxFdv7VOQHJ',sam:'SOYHLrjzK2X1ezoPC6cr',ray:'N2lVS1w4EtoT3dr4eOWO',ethan:'bIHbv24MWmeRgasZH58o',diego:'pNInz6obpgDQGcFmaJgB',frank:'cjVigY5qzO86Huf0OWal',walt:'pqHfZKP75CvOlQylNhV4'};
const DEF_VOICE='cgSgspJ2msm6clMCkdW9';
const VOICE_NAMES={EXAVITQu4vr4xnSDxMaL:'Sarah（女，溫暖安心）',nPczCjzI2devNBz1zQrb:'Brian（男，低沉溫和）',TX3LPaxmHKxFdv7VOQHJ:'Liam（男，年輕有活力）',cgSgspJ2msm6clMCkdW9:'Jessica（女，年輕明亮）',FGY2WhTYpPnrIDTdsKH5:'Laura（女，開朗有個性）',cjVigY5qzO86Huf0OWal:'Eric（男，沉穩可靠）',bIHbv24MWmeRgasZH58o:'Will（男，輕鬆隨和）',XrExE9yKIg1WjnnlVkGX:'Matilda（女，專業溫和）',iP95p4xoKVk53GoZ742B:'Chris（男，親切隨和）',hpp4J3VqNfWAUOO0d1Us:'Bella（女，明亮溫暖）',pqHfZKP75CvOlQylNhV4:'Bill（男，年長睿智）',CwhRBWXzGAHq8TQ4Fs17:'Roger（男，輕鬆自在）',SAz9YHcvj6GT2YYXdXww:'River（中性，平靜）',JBFqnCBsd6RMkjVDRZzb:'George（男，英國腔，溫暖）',SOYHLrjzK2X1ezoPC6cr:'Harry（男，年輕粗獷）',N2lVS1w4EtoT3dr4eOWO:'Callum（男，沙啞俏皮）',pNInz6obpgDQGcFmaJgB:'Adam（男，堅定有力）'};
const DEF={gemSrc:'',elSrc:'',gemKey:'',gemModel:'',gemAuto:'',elKey:'',elModel:'eleven_flash_v2_5',defVoice:DEF_VOICE,voices:{},stability:0.5,similarity:0.75,style:0,font:'atkinson'};
function settings(){let s={};try{s=JSON.parse(localStorage.getItem(SKEY)||'{}')||{}}catch(e){}const mine={};Object.entries((s&&s.voices)||{}).forEach(([k,v])=>{if(v)mine[k]=v});const o=Object.assign({},DEF,s,{defVoice:(s&&s.defVoice)||DEF_VOICE,voices:Object.assign({},DEF_VOICES,mine)});
 /* 以前預設是像素字體，英文難認；沒有自己挑過字體的人一律改成好讀的 Atkinson */
 if(!o.fontPicked)o.font='atkinson';return o}
function saveSettings(s){localStorage.setItem(SKEY,JSON.stringify(s))}

/* ---------- 帳號（邀請連結註冊，帳號名稱＋密碼登入） ---------- */
const CFG=window.FW_CONFIG||{};
const FN=CFG.supabaseUrl?CFG.supabaseUrl.replace(/\/$/,'')+'/functions/v1/':'';
const CKEY='fw-session';
const normCode=c=>String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
/* 舊版的「代碼登入」和存在這台電腦上的進度都不再使用：存檔、對話紀錄只放在帳號裡 */
const LOCAL_GAME=['fernwood-v2','fernwood-chats-v2'];
try{localStorage.removeItem('fw-code');sessionStorage.removeItem('fw-code')}catch(e){}
function codeInfo(){for(const st of [localStorage,sessionStorage]){try{const j=JSON.parse(st.getItem(CKEY)||'null');if(j&&j.token)return j}catch(e){}}return null}
function getCode(){const j=codeInfo();return j?j.token:''}
function setCode(info,remember){clearCode();(remember===false?sessionStorage:localStorage).setItem(CKEY,JSON.stringify(info))}
function clearCode(){localStorage.removeItem(CKEY);sessionStorage.removeItem(CKEY);LOCAL_GAME.forEach(k=>{try{localStorage.removeItem(k)}catch(e){}})}
function gemMode(s){s=s||settings();const c=!!getCode()&&!!FN;if(s.gemSrc==='own')return s.gemKey?'own':(c?'code':null);return c?'code':(s.gemKey?'own':null)}
function elMode(s){s=s||settings();const c=!!getCode()&&!!FN;if(s.elSrc==='own')return s.elKey?'own':(c?'code':null);return c?'code':(s.elKey?'own':null)}
const hasGemini=()=>!!gemMode();
const hasEleven=()=>!!elMode();
const onGate=()=>/code\.html$|settings\.html$|admin\.html$/.test(location.pathname);
function kicked(why){clearCode();if(!onGate())location.replace('code.html?r='+(why==='revoked'?'1':'3'))}
async function call(body,{raw=false,signal}={}){
 if(!FN)throw{code:'no_server',message:'這個網站還沒接上伺服器'};
 const res=await fetch(FN+'fw-play',{method:'POST',signal,headers:{'Content-Type':'application/json',apikey:CFG.supabaseKey},body:JSON.stringify(body)});
 if(res.ok)return raw?res:res.json();
 let j={};try{j=await res.json()}catch(e){}
 throw{code:j.error||('http_'+res.status),message:j.message||('HTTP '+res.status),status:res.status}}
/* 登入後的請求都帶著登入憑證；憑證失效或連結被停用就回到登入頁 */
async function play(action,body,{raw=false,signal}={}){
 const t=getCode();if(!t)throw{code:'need_login',message:'請先登入'};
 try{return await call(Object.assign({},body,{session:t,action}),{raw,signal})}
 catch(e){if(e.code==='need_login'||e.code==='revoked')kicked(e.code);throw e}}
const linkInfo=code=>call({action:'link_info',code:normCode(code)});
async function login(name,pass,remember){const r=await call({action:'login',name,pass});setCode({token:r.token,name:r.name,label:r.label},remember);return r}
async function register(code,name,pass,remember){const r=await call({action:'register',code:normCode(code),name,pass});setCode({token:r.token,name:r.name,label:r.label},remember);return r}
/* 一個表單：名稱存在就登入，不存在就用這台裝置記住的邀請連結建立帳號 */
const INV='fw-invite';
function invite(c){if(c!==undefined){try{c?localStorage.setItem(INV,normCode(c)):localStorage.removeItem(INV)}catch(e){}}try{return localStorage.getItem(INV)||''}catch(e){return ''}}
async function enter(name,pass,remember){const c=invite();const r=await call(Object.assign({action:'enter',name,pass},c?{code:c}:{}));setCode({token:r.token,name:r.name,label:r.label},remember);return r}
async function logout(){const t=getCode();clearCode();if(t)try{await call({action:'logout',session:t})}catch(e){}}
const passwd=(o,n)=>play('passwd',{old:o,new:n});
async function codeStatus(){return play('me',{})}

/* ---------- 雲端存檔（跟著帳號） ---------- */
const LIFE=/^data\/users\/([^/]+)\/life$/,CHAT=/^data\/users\/([^/]+)\/lists\/chat-([^/]+)\/(\d+)$/,CHATS=/^data\/users\/([^/]+)\/lists\/chat-([^/]+)$/;
const snap=(d)=>({exists:d!=null,data:()=>d==null?undefined:d,metadata:{fromCache:false}});
const db={
 doc(path){
  let m;
  if((m=path.match(LIFE)))return{
   async get(){return snap((await play('life_get',{})).data)},
   async set(obj){await play('life_set',{data:obj})}};
  if((m=path.match(CHAT))){const [,,npc,at]=m;return{
   async get(){return snap((await play('chat_get',{npc,at:+at})).data)},
   async set(obj){await play('chat_set',{npc,at:+at,data:obj})}}}
  throw new Error('不支援的路徑：'+path)},
 collection(path){
  const m=path.match(CHATS);if(!m)throw new Error('不支援的路徑：'+path);
  const npc=m[2];const q={before:null,desc:false,limit:50};
  const b={where(f,op,v){if(f==='at'&&op==='<')q.before=v;return b},orderBy(f,dir){q.desc=dir==='desc';return b},limit(n){q.limit=n;return b},
   async get(){const r=await play('chats_query',Object.assign({npc},q));
    return{docs:(r.rows||[]).map(x=>({id:String(x.at),data:()=>x.data})),metadata:{fromCache:false}}}};
  return b}};
const user={id:async()=>{const j=codeInfo();return j?'acct-'+j.name:null}};

/* ---------- Gemini（AI 文字） ---------- */
const GAPI='https://generativelanguage.googleapis.com/v1beta';
async function listGeminiModels(key){
 let all=[],tok='';
 do{const res=await fetch(GAPI+'/models?pageSize=1000'+(tok?'&pageToken='+encodeURIComponent(tok):''),{headers:{'x-goog-api-key':key}});
  const j=await res.json().catch(()=>({}));if(!res.ok){const em=(j.error&&j.error.message)||('HTTP '+res.status),e=new Error('Gemini：'+em);if([400,401,403].includes(res.status))e.code='bad_key';throw e}
  all=all.concat(j.models||[]);tok=j.nextPageToken||''}while(tok);
 return all.filter(m=>(m.supportedGenerationMethods||[]).includes('generateContent')).map(m=>m.name.replace(/^models\//,''))
  .filter(n=>/^gemini/i.test(n)&&!/tts|live|image|embed|audio|robotics|computer|learnlm|exp|customtools/i.test(n))}
function rankModel(n){const v=parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/)||[])[1]||0);return v*10+(/flash/.test(n)?4:0)-(/lite/.test(n)?3:0)-(/pro/.test(n)?2:0)+(/preview/.test(n)?0:1)}
async function geminiModel(s){
 if(s.gemModel)return s.gemModel;if(s.gemAuto)return s.gemAuto;
 const ms=await listGeminiModels(s.gemKey);if(!ms.length)throw new Error('你的 Gemini 金鑰找不到可用的文字模型');
 ms.sort((a,b)=>rankModel(b)-rankModel(a));const cur=settings();cur.gemAuto=ms[0];saveSettings(cur);return ms[0]}
function thinkingFor(model){if(/gemini-2\.5-flash/.test(model))return{thinkingBudget:0};if(/gemini-[3-9]/.test(model))return{thinkingLevel:'low'};return null}
function parseOut(text,json){if(!text)throw new Error('Gemini 沒有回應文字');if(!json)return text;
 try{return JSON.parse(text)}catch(e){const m=text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);if(m)return JSON.parse(m[0]);throw new Error('Gemini 回傳的不是 JSON')}}
async function gemini(prompt,{json=true}={}){
 const s=settings();const mode=gemMode(s);
 if(mode==='code'){let r;try{r=await play('gemini',{prompt,json})}catch(e){const er=new Error(e.message||String(e));er.code=e.code;throw er}LAST_MODEL=r.model||'';return parseOut(String(r.text||'').trim(),json)}
 if(!s.gemKey)throw new Error('沒有 Gemini 金鑰');
 const model=await geminiModel(s);
 const gen={};if(json)gen.responseMimeType='application/json';
 const think=thinkingFor(model);
 const call=async(withThink)=>{const body={contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:Object.assign({},gen,withThink&&think?{thinkingConfig:think}:{})};
  const res=await fetch(GAPI+'/models/'+encodeURIComponent(model)+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':s.gemKey},body:JSON.stringify(body)});
  const j=await res.json().catch(()=>({}));return{res,j}};
 let {res,j}=await call(true);
 if(!res.ok&&think&&res.status===400&&/think/i.test(JSON.stringify(j)))({res,j}=await call(false));
 if(!res.ok){if(res.status===404&&s.gemAuto&&!s.gemModel){const cur=settings();cur.gemAuto='';saveSettings(cur)}
  const em=(j.error&&j.error.message)||('HTTP '+res.status),e=new Error('Gemini：'+em);e.code=([400,401,403].includes(res.status)&&/api.?key|permission|unauthori[sz]ed/i.test(em))?'bad_key':res.status===429?'rate_limited':'http_'+res.status;throw e}
 const parts=(j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts)||[];
 const text=parts.filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('').trim();
 return parseOut(text,json)}
let LAST_MODEL='';
const sample={json:(prompt)=>gemini(prompt,{json:true}),text:(prompt)=>gemini(prompt,{json:false}),model:()=>gemMode()==='code'?Promise.resolve(LAST_MODEL||'主辦人的模型'):geminiModel(settings())};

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
function ttsFetch(s,vid,text,rate,signal){
 if(elMode(s)==='code')return play('tts',{text,voice:vid,rate,vs:{stability:+s.stability,similarity:+s.similarity,style:+s.style}},{raw:true,signal});
 return fetch(EAPI+'/v1/text-to-speech/'+encodeURIComponent(vid)+'/stream?output_format=pcm_'+RATE,{method:'POST',signal,headers:{'xi-api-key':s.elKey,'Content-Type':'application/json'},body:elBody(s,text,rate)})}
function speakEl(text,o={}){
 const s=settings();const vid=o.elVoice||voiceFor(s,o.npc);
 stopCur('viewer_stopped');
 if(!elMode(s))return Promise.reject({code:'not_granted',message:'沒有 ElevenLabs 金鑰'});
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
   const res=await ttsFetch(s,vid,text,o.rate,c.ac.signal);
   if(!res.ok){let m='';try{const j=await res.json();m=(j.detail&&(j.detail.message||j.detail.status))||''}catch(e){}throw{code:'http_'+res.status,message:m}}
   warmAt[vid]=Date.now();
   const rd=res.body.getReader();for(;;){const {done,value}=await rd.read();if(done)break;if(cur!==c)return;if(value&&value.length)play(value)}
   if(cur!==c)return;
   c.poll=setInterval(()=>{if(cur!==c){clearInterval(c.poll);return}if(a.currentTime>=nextT-0.02){clearInterval(c.poll);cur=null;setState('idle','completed');resolve()}},60);
  })().catch(e=>{if(cur!==c)return;cur=null;setState('idle','error');reject(e&&e.code?e:{code:'error',message:String(e&&e.message||e)})});
 })}
/* 熱身：ElevenLabs 第一次用某個聲音會慢很多，先用很短的字叫醒它（約 3 個字元的額度） */
function warmVoice(vid){const s=settings();if(!elMode(s)||!vid)return;if(warmAt[vid]&&Date.now()-warmAt[vid]<4*60*1000)return;warmAt[vid]=Date.now();
 ttsFetch(s,vid,'Hi.',1).then(r=>r.ok?r.arrayBuffer():Promise.reject(r.status)).catch(()=>{delete warmAt[vid]})}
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
  case 'db':return Promise.resolve(getCode()&&FN?db:null);
  case 'user':return Promise.resolve(getCode()&&FN?user:null);
  default:return Promise.resolve(null)}}};
/* ---------- 英文字體（中文一律用 Noto Sans TC） ---------- */
const FONTS={
 pixel:{n:'像素字體（復古，但有些字母比較難認）',css:'"Pixelify Sans"',g:''},
 andika:{n:'Andika：專為初學閱讀設計，a、g 都是課本寫法',css:'"Andika"',g:'Andika:wght@400;700'},
 atkinson:{n:'Atkinson Hyperlegible：每個字母都很好分辨',css:'"Atkinson Hyperlegible"',g:'Atkinson+Hyperlegible:wght@400;700'},
 lexend:{n:'Lexend：字距寬，讀起來輕鬆',css:'"Lexend"',g:'Lexend:wght@400;600'},
 nunito:{n:'Nunito：圓潤可愛',css:'"Nunito"',g:'Nunito:wght@400;700'},
 system:{n:'電腦內建字體',css:'system-ui,"Segoe UI",Arial',g:''}};
function loadFont(k){const f=FONTS[k];if(!f||!f.g||document.getElementById('fwfont-'+k))return;const l=document.createElement('link');l.id='fwfont-'+k;l.rel='stylesheet';l.href='https://fonts.googleapis.com/css2?family='+f.g+'&display=swap';document.head.appendChild(l)}
function applyFont(k){k=FONTS[k]?k:'atkinson';loadFont(k);document.documentElement.style.setProperty('--f',FONTS[k].css+',"Noto Sans TC",system-ui,sans-serif')}
applyFont(settings().font);
window.FW={FONTS,loadFont,applyFont,NPCS,DEF_VOICES,DEF_VOICE,VOICE_NAMES,settings,saveSettings,hasGemini,hasEleven,gemMode,elMode,getCode,codeInfo,clearCode,linkInfo,login,register,enter,invite,logout,passwd,codeStatus,play,normCode,FN,warm,warmAll,gemini,listGeminiModels,rankModel,speakEl,stopVoice:()=>stopCur('viewer_stopped'),voiceFor,EAPI};
if(hasEleven())setTimeout(warmAll,1500);
/* 每次開網頁確認還在登入狀態；憑證失效或連結被停用就回到登入頁 */
if(getCode()&&FN&&!onGate())codeStatus().catch(()=>{});
})();
