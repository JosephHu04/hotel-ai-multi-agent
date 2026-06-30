/**
 * ============================================================
 * 酒店问询 Agent — LangGraph 状态图引擎 (v4.1)
 * ============================================================
 * 架构: classify → execute → generate 三节点
 * 模型: vLLM (通过 LLM_BASE_URL 环境变量配置)
 * 检索: 增强关键词 (同义词扩展 + 标题加权)
 * ============================================================
 */
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const LLM = { model: process.env.LLM_MODEL||'qwen35-4b', base_url: process.env.LLM_BASE_URL||'http://localhost:8013' };

// ── KB ──
const KB_DIR=path.join(__dirname,'..','kb');
const kbFiles=fs.readdirSync(KB_DIR).filter(f=>f.endsWith('.md')).sort();
const kbContent={}; for(const f of kbFiles) kbContent[f]=fs.readFileSync(path.join(KB_DIR,f),'utf8');
const paragraphs=[];
for(const[f,c]of Object.entries(kbContent)){const parts=c.split(/\n#{2,3}\s/);for(const p of parts){const t=p.trim();if(t.length>20)paragraphs.push({file:f.replace('.md',''),text:t.substring(0,3000)});}}
console.log('[KB] 知识库加载完成 ('+paragraphs.length+'段落, '+kbFiles.length+'文件)');

// ── 同义词词典 (酒店场景) ──
const SYNONYMS={
  '健身':['撸铁','举铁','练肌肉','运动','锻炼','workout','gym','健身中心'],
  '泳池':['游泳','水池','swimming','pool'],
  'WiFi':['wifi','无线','上网','网络','联网','wi-fi','无线网'],
  '早餐':['早饭','早点','早晨','早餐券','breakfast'],
  '餐厅':['吃饭','用餐','饭店','食','餐馆','美食','restaurant','dining'],
  '客房':['房间','卧室','住宿','睡觉','bedroom','room'],
  '前台':['接待','reception','大堂','lobby'],
  '洗衣':['laundry','干洗','水洗','熨烫','洗衣服'],
  'SPA':['spa','水疗','按摩','massage','桑拿'],
  '接送':['接机','送机','机场','shuttle','班车','巴士'],
  '咖啡':['coffee','饮品','喝东西','喝茶','奶茶','饮料','drink'],
  '购物':['shopping','买东西','逛街','商场','商店'],
  '赌场':['casino','娱乐场','博彩'],
  '退房':['checkout','check out','离店'],
  '入住':['checkin','check in','办理','登记'],
  '行李':['luggage','箱子','背包','寄存','baggage'],
  '停车':['parking','车位','自驾'],
  '儿童':['kids','亲子','小孩','婴儿','宝宝','children'],
  '宠物':['pet','狗','猫','动物'],
  '吸烟':['抽烟','烟','smoking'],
  '会议':['meeting','开会','宴会','ballroom','活动'],
  '设施':['设备','配套','配备','配置'],
};

function expandQuery(query){
  const lower=query.toLowerCase();
  const terms=new Set();
  // 原始词
  terms.add(lower);
  // 同义词扩展
  for(const[canonical,aliases]of Object.entries(SYNONYMS)){
    // 如果 query 包含同义词 → 加入标准词
    for(const a of aliases){
      if(lower.includes(a)){terms.add(canonical.toLowerCase());break;}
    }
    // 如果 query 包含标准词 → 加入所有同义词
    if(lower.includes(canonical.toLowerCase())){
      for(const a of aliases)terms.add(a);
    }
  }
  return [...terms];
}

// ── 增强关键词检索 ──
function keywordSearch(query,topK){
  const expandedTerms=expandQuery(query);
  const lower=query.toLowerCase().replace(/-/g,'');

  // 提取关键词: n-gram (2-4字) + 分词
  const kw=[];
  for(let len=2;len<=4;len++)for(let i=0;i<=query.length-len;i++)kw.push(query.substring(i,i+len).toLowerCase());
  kw.push(...lower.split(/[\s,，。？?!、：:；;]+/).filter(k=>k.length>1));

  const scored=[];
  for(const p of paragraphs){
    let score=0;
    const pL=p.text.toLowerCase().replace(/-/g,'');
    const pTitle=(p.text.split('\n')[0]||'').toLowerCase();

    // 关键词匹配
    for(const k of kw){
      if(pL.includes(k.replace(/-/g,'')))score++;
    }
    // 完整查询匹配 (原始 + 扩展)
    for(const t of expandedTerms){
      if(pL.includes(t))score+=3;
      // 标题命中加权
      if(pTitle.includes(t))score+=5;
    }
    // 文件名匹配
    if(p.file.toLowerCase().includes(lower)||lower.includes(p.file.toLowerCase()))score+=4;

    if(score>0)scored.push({...p,score});
  }
  scored.sort((a,b)=>b.score-a.score);
  return scored.slice(0,topK);
}

// ── 天气/时间 ──
const WMO_MAP={0:'晴天☀️',1:'大部晴朗🌤️',2:'少云⛅',3:'多云☁️',45:'雾🌫️',48:'雾凇🌫️',51:'小毛毛雨🌧️',53:'毛毛雨🌧️',55:'大毛毛雨🌧️',61:'小雨🌧️',63:'中雨🌧️',65:'大雨🌧️',71:'小雪❄️',73:'中雪❄️',75:'大雪❄️',80:'阵雨⛈️',81:'中阵雨⛈️',82:'大阵雨⛈️',95:'雷暴⛈️',96:'雷暴+冰雹⚡',99:'强雷暴+冰雹⚡'};
const TZ={'澳门':'Asia/Macau','北京':'Asia/Shanghai','上海':'Asia/Shanghai','香港':'Asia/Hong_Kong','新加坡':'Asia/Singapore','东京':'Asia/Tokyo','纽约':'America/New_York','伦敦':'Europe/London'};
const weatherCache=new Map();const WEATHER_CACHE_TTL=5*60*1000;
async function getWeather(city){const ck=(city||'澳门').toLowerCase();const cached=weatherCache.get(ck);if(cached&&Date.now()-cached.ts<WEATHER_CACHE_TTL)return cached.data;try{return new Promise(r=>{https.get('https://geocoding-api.open-meteo.com/v1/search?name='+encodeURIComponent(city)+'&count=1&language=zh',{timeout:10000},res=>{let d='';res.on('data',c=>d+=c);res.on('end',async()=>{try{const geo=JSON.parse(d);if(!geo.results?.length)return r(null);const g=geo.results[0];https.get('https://api.open-meteo.com/v1/forecast?latitude='+g.latitude+'&longitude='+g.longitude+'&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,apparent_temperature&daily=temperature_2m_max,temperature_2m_min,weather_code,apparent_temperature_max&timezone='+encodeURIComponent(g.timezone||'UTC'),{timeout:10000},res2=>{let d2='';res2.on('data',c=>d2+=c);res2.on('end',()=>{try{const w=JSON.parse(d2);if(!w.current)return r(null);const fmt=(code,tMax,tMin,tApp)=>WMO_MAP[code]||'未知';const curDesc=WMO_MAP[w.current.weather_code]||'未知';const current=g.name+': '+Math.round(w.current.temperature_2m)+'°C，'+curDesc+'，体感'+Math.round(w.current.apparent_temperature||w.current.temperature_2m)+'°C，湿度'+w.current.relative_humidity_2m+'%，风速'+Math.round(w.current.wind_speed_10m||0)+'km/h';const dly=w.daily?w.daily.time.map((t,i)=>({date:t,desc:fmt(w.daily.weather_code[i],w.daily.temperature_2m_max[i],w.daily.temperature_2m_min[i],w.daily.apparent_temperature_max[i]),tMax:Math.round(w.daily.temperature_2m_max[i]),tMin:Math.round(w.daily.temperature_2m_min[i]),code:w.daily.weather_code[i],appMax:Math.round(w.daily.apparent_temperature_max[i]||w.daily.temperature_2m_max[i])})):[];const result={current,daily:dly,city:g.name};weatherCache.set(ck,{data:result,ts:Date.now()});r(result);}catch{r(null)}});}).on('error',()=>r(null));}catch{r(null)}});}).on('error',()=>r(null));});}catch{return null;}}
function getTime(city){const tz=TZ[city]||Object.entries(TZ).find(([k])=>k.toLowerCase()===city?.toLowerCase())?.[1]||'Asia/Macau';try{const now=new Date();return (city||'澳门')+': '+now.toLocaleDateString('zh-CN',{timeZone:tz,month:'long',day:'numeric',weekday:'long'})+' '+now.toLocaleTimeString('zh-CN',{timeZone:tz,hour:'2-digit',minute:'2-digit',hour12:false});}catch{return new Date().toLocaleString('zh-CN');}}

// ── LLM调用(vLLM OpenAI) ──
async function callLLM(messages){const body=JSON.stringify({model:LLM.model,messages,temperature:0.8,top_p:0.95,max_tokens:60,chat_template_kwargs:{enable_thinking:false}});return new Promise(r=>{const u=new URL(LLM.base_url+'/v1/chat/completions');const req=(u.protocol==='https:'?https:http).request({hostname:u.hostname,port:u.port||443,path:u.pathname+u.search,method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:120000},res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>{try{r(JSON.parse(d))}catch{r(null)}});});req.on('error',()=>r(null));req.on('timeout',function(){this.destroy();r(null)});req.write(body);req.end();});}

// ── SYSTEM ──
const HOUR_TIPS=[[6,10,'☀️ 早上好！Bambu沨竹自助餐厅06:30开始供应早餐。'],[10,12,'🛶 大运河购物中心已开门，贡多拉游船11:00开始。'],[12,14,'🍽️ 午餐时间！大运河美食广场和Portofino意餐厅都在营业。'],[14,17,'☕ 下午茶时间！大堂咖啡廊和Lady M都在等你。'],[17,20,'🌅 傍晚推荐去永利皇宫坐免费缆车看日落喷泉。'],[20,24,'🌙 巴黎人铁塔夜景超美，湖畔酒吧营业到凌晨2点。']];
const HOUR_TIPS_EN=[[6,10,'☀️ Good morning! Bambu buffet breakfast starts at 06:30.'],[10,12,'🛶 The Grand Canal Shoppes are open, gondola rides start at 11:00.'],[12,14,'🍽️ Lunch time! The food court and Portofino are ready to serve.'],[14,17,'☕ Afternoon tea! The Lobby Café and Lady M are waiting.'],[17,20,'🌅 Evening time! Take the free cable car at Wynn Palace for sunset views.'],[20,24,'🌙 The Eiffel Tower night view is stunning. Lakeside Bar open till 2AM.']];
function getTip(locale){const h=new Date().getHours();const tips=locale==='en-US'?HOUR_TIPS_EN:HOUR_TIPS;for(const[s,e,t]of tips)if(h>=s&&h<e)return t;return locale==='en-US'?'🏨 Complimentary access to V Fitness Center & V Pool.':'🏨 住客免费使用V健身中心和V泳池。';}
const SYSTEM_ZH='你是威尼斯人酒店管家"小云"，客人不叫小云。\n## 规则\n只做信息问询。服务请求→拒绝并告知拨0找前台。\n## 红线\n只根据参考数据回答，严禁编造。数据没写的就直接说不知道，绝不推理补全。\n## 风格\n语音播报，简短自然。禁止换行、编号、markdown。不自我介绍不客套不加收尾。\n💡 ';
const SYSTEM_EN='You are "Xiao Yun", concierge of The Venetian Macao. Guest is NOT named Xiao Yun.\n## Rules\nOnly answer info inquiries. Service→decline & dial 0.\n## Red Line\nONLY use reference data. Never invent. If data doesn\'t say it, don\'t say it.\n## Format\nOne sentence, max 20 words. No lists, no markdown, no self-intro, no follow-ups.\n💡 ';
function getSystem(locale){const prefix=locale==='en-US'?SYSTEM_EN:SYSTEM_ZH;return prefix+getTip(locale);}

// ── 路由 ──
const WEATHER_KW=['天气','气温','下雨','下雪','刮风','晴天','阴天','多云','几度','热不热','冷不热','weather','rain','snow','temperature','带伞'];
const TIME_KW=['几点','时间','几号','星期几','日期','time','what day','几月','现在几点'];
const REJECT_RE=/(送.+到|送伞|送毛巾|送咖啡|送水|送餐|帮我订|帮我买|帮我拿|帮我送|帮我准备|给我来|给我拿|给我准备|来一杯|来一份|准备|收拾|打扫|洗衣|缝补|修鞋|下单|付款|支付|送餐到|客房服务|叫醒|开灯|关灯|开空调|关空调|开电视|关电视|开窗帘|关窗帘|调温度|调灯光|调亮度|打开.{0,3}灯|关闭.{0,3}灯|打开.{0,3}空调|关闭.{0,3}空调)/;
const REJECT_VERBS=['送','拿','帮订','帮买','帮准备','代购','代买','代取'];
// 问句豁免: 含疑问标记 → 优先判定为信息问询, 跳过关键词拒绝
const QUESTION_RE=/吗|？|\?|有没有|是否|提供|几点|怎么|什么|如何|请问|哪里|在哪|多远|多久|多少钱|几点|几时|介绍|推荐/;
const CITY_RE=/(北京|上海|广州|深圳|杭州|成都|重庆|武汉|南京|天津|西安|三亚|昆明|哈尔滨|大连|厦门|青岛|长沙|郑州|苏州|东莞|宁波|佛山|合肥|福州|南昌|南宁|贵阳|兰州|海口|银川|拉萨|乌鲁木齐|呼和浩特|沈阳|长春|济南|太原|石家庄|香港|澳门|台北|高雄|台中|纽约|伦敦|巴黎|东京|首尔|曼谷|迪拜|悉尼|新加坡|洛杉矶|柏林|莫斯科|多伦多)/;

const FACILITY_KW=['泳池','游泳','健身','餐厅','早餐','晚餐','午餐','SPA','桑拿','咖啡','酒吧','酒廊','购物','商铺','巴士','班车','接驳','儿童','乐园','高尔夫','teamLab','大运河'];const GREET_RE=/^(hi|hello|hey|你好|您好|嗨|哈喽|早|早上好|下午好|晚上好|good\s?(morning|afternoon|evening)|morning|evening)[\s!！。.,，]*$/i;function classifyNode(state){const msg=state.messages[state.messages.length-1].content;const lower=msg.toLowerCase();if(GREET_RE.test(msg.trim()))return{...state,route:'greet',toolParam:msg.trim()};const isQuestion=QUESTION_RE.test(msg);const isFacility=FACILITY_KW.some(k=>lower.includes(k));if(!isQuestion&&(REJECT_RE.test(msg)||REJECT_VERBS.some(v=>lower.startsWith(v)||lower.includes(' '+v))))return{...state,route:'reject',toolParam:msg};if(WEATHER_KW.some(k=>lower.includes(k))&&!isFacility){const m=msg.match(CITY_RE);return{...state,route:'weather',toolParam:m?m[1]:'澳门'};}if(TIME_KW.some(k=>lower.includes(k))&&!isFacility){const m=msg.match(CITY_RE);return{...state,route:'time',toolParam:m?m[1]:'澳门'};}return{...state,route:'kb',toolParam:msg};}

async function executeNode(state){let toolResult='';switch(state.route){case'weather':{const w=await getWeather(state.toolParam||'澳门');if(!w){toolResult='天气数据暂不可用';break;}const q=state.messages[state.messages.length-1].content;const isD2=/后天/i.test(q);const isD1=/明天|次日|tomorrow/i.test(q);if(isD2&&w.daily[2]){const d=w.daily[2];toolResult='【后天天气】'+w.city+': '+d.tMax+'~'+d.tMin+'°C，'+d.desc+'，体感'+d.appMax+'°C';}else if(isD1&&w.daily[1]){const d=w.daily[1];toolResult='【明天天气】'+w.city+': '+d.tMax+'~'+d.tMin+'°C，'+d.desc+'，体感'+d.appMax+'°C';}else{toolResult='【实时天气】'+w.current;}}break;case'time':toolResult='【实时时间】'+getTime(state.toolParam||'澳门');break;case'kb':const isBroad=/(推荐|好吃|好玩|中餐|西餐|葡国|去哪|逛逛|吃什么|周边|特色)/.test(state.toolParam);const isExplore=/(推荐|好吃|好玩|去哪|逛逛|吃什么|周边|特色|必打卡|必去|景点|打卡)/.test(state.toolParam);if(isBroad){const all=Object.values(kbContent).join('\n').split(/\n#{2,3}\s/).filter(p=>p.trim().length>5&&p.trim().length<80);for(let i=all.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[all[i],all[j]]=[all[j],all[i]];}toolResult=all.slice(0,10).join('\n');}else{let kb=keywordSearch(state.toolParam,8);if(isExplore){for(let i=kb.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[kb[i],kb[j]]=[kb[j],kb[i]];}}toolResult=kb.map(r=>'【'+r.file+'】'+r.text.replace(/^#{1,4}\s/gm,'').substring(0,600)).join('\n\n')||'暂无相关信息';}break;case'greet':case'reject':default:toolResult='';}return{...state,toolResult};}

async function generateNode(state){const loc=state.locale||'zh-CN';const isEn=loc==='en-US';if(state.route==='greet'){const g=state.toolParam||'';const isGreetEn=/^(hi|hello|hey|good|morning|evening)/i.test(g);return{...state,finalReply:isGreetEn?'Hello! How can I help you today?':'您好，有什么可以帮您的？'};}if(state.route==='reject')return{...state,finalReply:isEn?'Sorry, this is outside my scope. Please dial 0 to reach the front desk — they will be happy to assist!':'抱歉，这属于客房服务范围。您可以拨打房间电话0联系前台，他们会为您安排～'};const userMsg=state.messages[state.messages.length-1].content;const isExplore=/(推荐|必打卡|必去|打卡|好玩|好吃|逛逛|景点|有哪些)/.test(userMsg);const variety=isExplore?'每次优先推荐不同的内容，挑1-2个重点说不要全列。':'';const prompt=isEn?'【Reference Data】\n'+state.toolResult+'\n\n【Guest Question】'+userMsg+'\nReply as Xiao Yun in English. ⚠️ ONLY use info from reference data. ONE sentence, max 20 words.':'【参考数据】\n'+state.toolResult+'\n\n【住客问题】'+userMsg+'\n用管家小云口吻回复。⚠️只能用参考数据里的信息。'+variety+'控制在30字左右，连贯一段不换行。';const res=await callLLM([{role:'system',content:getSystem(loc)},...state.messages.slice(-4),{role:'user',content:prompt}]);let reply=res?.choices?.[0]?.message?.content?.trim()||(isEn?'Sorry, unable to process.':'抱歉，暂时无法处理。');const boundaryRe=/(已为您准备|已为您安排|已为您送|已为您订|马上送到|马上安排|已通知客房|I have prepared|I have arranged|I have sent|I have ordered)/;if(boundaryRe.test(reply))reply=isEn?'Sorry, this is outside my scope. Please dial 0 to reach the front desk!':'抱歉，这属于客房服务范围。您可以拨打房间电话0联系前台，他们会为您安排～';reply=reply.replace(/[。，,\.]?\s*(?:若需|如需|如有|若有|倘若|如果|需要|若需要|如有需要|如果需要|请|可).*?(?:拨\s*0|联系前台|找前台).*?[。]?/g,'').replace(/[。，,\.]?\s*(?:If you need|Please|You (?:can|may)).*?(?:dial\s*0|front desk).*?\.?/gi,'').trim();return{...state,finalReply:reply};}

// ── Runner ──
const HISTORY_DIR=path.join(__dirname,'logs','sessions');const cache=new Map();const CACHE_MAX=200;const CACHE_TTL=30*60*1000;
function loadHistory(id){try{const f=path.join(HISTORY_DIR,id+'.json');return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):[];}catch{return[];}}
function saveHistory(id,h){try{if(!fs.existsSync(HISTORY_DIR))fs.mkdirSync(HISTORY_DIR,{recursive:true});fs.writeFileSync(path.join(HISTORY_DIR,id+'.json'),JSON.stringify(h.slice(-30)),'utf8');}catch{}}

async function chat(userMessage,locale,sessionId){const ck=userMessage.trim().toLowerCase();const ce=cache.get(ck);if(ce&&Date.now()-ce.ts<CACHE_TTL)return ce.data;if(ce)cache.delete(ck);const history=sessionId?loadHistory(sessionId):[];const lastUser=history.filter(m=>m.role==='user').pop();const dedupHistory=lastUser&&lastUser.content.trim()===userMessage.trim()?history.slice(0,-2):history;const messages=[...dedupHistory.slice(-6),{role:'user',content:userMessage}];let state={messages,route:'',toolParam:'',toolResult:'',finalReply:'',locale:locale||'zh-CN'};state=classifyNode(state);state=await executeNode(state);state=await generateNode(state);const reply=state.finalReply;if(sessionId){history.push({role:'user',content:userMessage},{role:'assistant',content:reply});saveHistory(sessionId,history);}const skipCache=/(推荐|好吃|好玩|中餐|西餐|葡国|去哪|逛逛|吃什么|有什么|怎么|哪里|怎样|介绍|周边|附近|特色|好玩|适合|可以|带.*玩|有哪些|哪|在哪里)/.test(userMessage);if(!skipCache){if(cache.size>=CACHE_MAX){const old=Array.from(cache.keys()).slice(0,50);for(const k of old)cache.delete(k);}cache.set(ck,{data:reply,ts:Date.now()});}return reply;}

let total=0;function trackQuery(){total++;}
function getAnalytics(){return{total,cacheSize:cache.size,cacheMax:CACHE_MAX,model:LLM.model,engine:'LangGraph v4.1',server:LLM.base_url,kb:{paragraphs:paragraphs.length,files:kbFiles.length}};}

module.exports={chat,trackQuery,getAnalytics,getTime,getTip,classifyNode,executeNode,generateNode,loadHistory,saveHistory,_test:{WEATHER_KW,TIME_KW,REJECT_RE,REJECT_VERBS,CITY_RE,WMO_MAP,TZ,HOUR_TIPS,LLM}};
