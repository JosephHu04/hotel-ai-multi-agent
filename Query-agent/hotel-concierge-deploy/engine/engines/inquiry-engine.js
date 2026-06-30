/**
 * ============================================================
 * 问询引擎 (Inquiry Engine) — 主Agent核心 v4.1
 * ============================================================
 * 职责: 酒店FAQ、天气、时间、周边、交通
 * 模型: vLLM (通过 LLM_BASE_URL 环境变量配置)
 * 检索: 增强关键词 (同义词扩展 + 标题加权)
 * ============================================================
 */
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const LLM = { model: process.env.LLM_MODEL||'qwen35-4b', base_url: process.env.LLM_BASE_URL||'http://localhost:8013' };

// ── KB 加载 ──
const KB_DIR=path.join(__dirname,'..','..','kb');
const kbFiles=fs.readdirSync(KB_DIR).filter(f=>f.endsWith('.md')).sort();
const kbContent={}; for(const f of kbFiles) kbContent[f]=fs.readFileSync(path.join(KB_DIR,f),'utf8');
const paragraphs=[];
for(const[f,c]of Object.entries(kbContent)){const parts=c.split(/\n#{2,3}\s/);for(const p of parts){const t=p.trim();if(t.length>20)paragraphs.push({file:f.replace('.md',''),text:t.substring(0,3000)});}}
console.log('[问询] KB加载完成 ('+paragraphs.length+'段落)');

// ── 同义词词典 ──
const SYNONYMS={
  '健身':['撸铁','举铁','练肌肉','运动','锻炼','workout','gym'],
  '泳池':['游泳','水池','swimming','pool'],
  'WiFi':['wifi','无线','上网','网络','联网','wi-fi'],
  '早餐':['早饭','早点','早晨','breakfast'],
  '餐厅':['吃饭','用餐','饭店','食','餐馆','美食','restaurant'],
  '客房':['房间','卧室','住宿','睡觉'],
  '前台':['接待','reception','大堂','lobby'],
  '洗衣':['laundry','干洗','水洗','熨烫'],
  'SPA':['spa','水疗','按摩','massage','桑拿'],
  '接送':['接机','送机','机场','shuttle','班车','巴士'],
  '咖啡':['coffee','饮品','喝东西','喝茶','奶茶','饮料'],
  '购物':['shopping','买东西','逛街','商场'],
  '赌场':['casino','娱乐场','博彩'],
  '退房':['checkout','check out','离店'],
  '入住':['checkin','check in','办理','登记'],
  '行李':['luggage','箱子','背包','寄存'],
  '停车':['parking','车位','自驾'],
  '儿童':['kids','亲子','小孩','婴儿','宝宝'],
  '宠物':['pet','狗','猫','动物'],
  '吸烟':['抽烟','烟','smoking'],
  '会议':['meeting','开会','宴会','ballroom'],
};

function keywordSearch(query,topK){
  const lower=query.toLowerCase().replace(/-/g,'');
  const kw=[];for(let l=2;l<=4;l++)for(let i=0;i<=query.length-l;i++)kw.push(query.substring(i,i+l).toLowerCase());
  kw.push(...lower.split(/[\s,，。？?!、：:；;]+/).filter(k=>k.length>1));
  // 同义词扩展
  const ex=[];
  for(const[c,as]of Object.entries(SYNONYMS)){
    for(const a of as)if(lower.includes(a)){ex.push(c.toLowerCase());break;}
    if(lower.includes(c.toLowerCase()))for(const a of as)ex.push(a);
  }
  const scored=[];
  for(const p of paragraphs){
    let s=0;const pL=p.text.toLowerCase().replace(/-/g,'');const pT=(p.text.split('\n')[0]||'').toLowerCase();
    for(const k of kw)if(pL.includes(k.replace(/-/g,'')))s++;
    for(const e of ex)if(pL.includes(e))s+=3;
    if(pL.includes(lower))s+=3;
    for(const e of ex)if(pT.includes(e))s+=5;
    if(p.file.toLowerCase().includes(lower)||lower.includes(p.file.toLowerCase()))s+=4;
    if(s>0)scored.push({...p,score:s});
  }
  scored.sort((a,b)=>b.score-a.score);
  return scored.slice(0,topK);
}

const WMO_MAP={0:'晴天☀️',1:'大部晴朗🌤️',2:'少云⛅',3:'多云☁️',45:'雾🌫️',61:'小雨🌧️',63:'中雨🌧️',65:'大雨🌧️',71:'小雪❄️',80:'阵雨⛈️',95:'雷暴⛈️'};
const TZ={'澳门':'Asia/Macau','北京':'Asia/Shanghai','上海':'Asia/Shanghai','香港':'Asia/Hong_Kong','东京':'Asia/Tokyo','纽约':'America/New_York','伦敦':'Europe/London'};
async function getWeather(city){try{return new Promise(r=>{https.get('https://geocoding-api.open-meteo.com/v1/search?name='+encodeURIComponent(city)+'&count=1&language=zh',{timeout:10000},res=>{let d='';res.on('data',c=>d+=c);res.on('end',async()=>{try{const geo=JSON.parse(d);if(!geo.results?.length)return r(null);const g=geo.results[0];https.get('https://api.open-meteo.com/v1/forecast?latitude='+g.latitude+'&longitude='+g.longitude+'&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,apparent_temperature&daily=temperature_2m_max,temperature_2m_min,weather_code,apparent_temperature_max&timezone='+encodeURIComponent(g.timezone||'UTC'),{timeout:10000},res2=>{let d2='';res2.on('data',c=>d2+=c);res2.on('end',()=>{try{const w=JSON.parse(d2);if(!w.current)return r(null);const curDesc=WMO_MAP[w.current.weather_code]||'未知';const current=g.name+': '+Math.round(w.current.temperature_2m)+'°C，'+curDesc+'，体感'+Math.round(w.current.apparent_temperature||w.current.temperature_2m)+'°C，湿度'+w.current.relative_humidity_2m+'%，风速'+Math.round(w.current.wind_speed_10m||0)+'km/h';const dly=w.daily?w.daily.time.map((t,i)=>({date:t,desc:WMO_MAP[w.daily.weather_code[i]]||'未知',tMax:Math.round(w.daily.temperature_2m_max[i]),tMin:Math.round(w.daily.temperature_2m_min[i]),code:w.daily.weather_code[i],appMax:Math.round(w.daily.apparent_temperature_max[i]||w.daily.temperature_2m_max[i])})):[];r({current,daily:dly,city:g.name});}catch{r(null)}});}).on('error',()=>r(null));}catch{r(null)}});}).on('error',()=>r(null));});}catch{return null;}
function getTime(city){const tz=TZ[city]||Object.entries(TZ).find(([k])=>k.toLowerCase()===city?.toLowerCase())?.[1]||'Asia/Macau';try{const now=new Date();return(city||'澳门')+': '+now.toLocaleDateString('zh-CN',{timeZone:tz,month:'long',day:'numeric',weekday:'long'})+' '+now.toLocaleTimeString('zh-CN',{timeZone:tz,hour:'2-digit',minute:'2-digit',hour12:false});}catch{return new Date().toLocaleString('zh-CN');}}

async function callLLM(messages){const body=JSON.stringify({model:LLM.model,messages,temperature:0.7,top_p:0.9,max_tokens:256,chat_template_kwargs:{enable_thinking:false}});return new Promise(r=>{const u=new URL(LLM.base_url+'/v1/chat/completions');const req=(u.protocol==='https:'?https:http).request({hostname:u.hostname,port:u.port||443,path:u.pathname+u.search,method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:120000},res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>{try{r(JSON.parse(d))}catch{r(null)}});});req.on('error',()=>r(null));req.write(body);req.end();});}

const SYSTEM='你是澳门威尼斯人酒店的金牌管家"小云"，热情贴心。酒店在澳门路氹城金光大道。\n## 底线\n只做信息问询。送物取物、点餐下单、控制设备→礼貌拒绝，告知拨0找前台。\n## 风格\n语音交互，简洁直接。不绕弯不编造。';

async function handle(message) {
  const WEATHER_KW=['天气','气温','下雨','下雪','几度','weather','rain','snow','带伞'];
  const TIME_KW=['几点','时间','几号','星期几','日期','time','现在几点'];
  const CITY_RE=/(北京|上海|广州|深圳|澳门|香港|东京|纽约|伦敦|巴黎|新加坡)/;
  const lower=message.toLowerCase();
  let route='kb', param=message;

  if(WEATHER_KW.some(k=>lower.includes(k))){const m=message.match(CITY_RE);route='weather';param=m?m[1]:'澳门';}
  else if(TIME_KW.some(k=>lower.includes(k))){const m=message.match(CITY_RE);route='time';param=m?m[1]:'澳门';}

  let toolResult='';
  if(route==='weather'){const w=await getWeather(param);if(!w){toolResult='天气暂不可用';}else{const isD2=/后天/i.test(message);const isD1=/明天|次日|tomorrow/i.test(message);if(isD2&&w.daily[2]){const d=w.daily[2];toolResult='【后天天气】'+w.city+': '+d.tMax+'~'+d.tMin+'°C，'+d.desc+'，体感'+d.appMax+'°C';}else if(isD1&&w.daily[1]){const d=w.daily[1];toolResult='【明天天气】'+w.city+': '+d.tMax+'~'+d.tMin+'°C，'+d.desc+'，体感'+d.appMax+'°C';}else{toolResult='【实时天气】'+w.current;}}}
  else if(route==='time'){toolResult='【实时时间】'+getTime(param);}
  else{
    const isBroad=/(有什么|推荐|介绍|好吃|好玩|有哪些)/.test(param);
    if(isBroad){toolResult=Object.values(kbContent).join('\n').split(/\n#{2,3}\s/).filter(p=>p.trim().length>5&&p.trim().length<80).slice(0,10).join('\n');}
    else{const kb=keywordSearch(param,7);toolResult=kb.map(r=>'【'+r.file+'】'+r.text.replace(/^#{1,4}\s/gm,'').substring(0,600)).join('\n\n')||'暂无相关信息';}
  }

  const prompt='【参考数据】\n'+toolResult+'\n\n【住客问题】'+message+'\n请用管家小云的口吻简洁回复。';
  const res=await callLLM([{role:'system',content:SYSTEM},{role:'user',content:prompt}]);
  return res?.choices?.[0]?.message?.content?.trim()||'抱歉，暂时无法处理。';
}

module.exports = { name: 'inquiry', handle };
