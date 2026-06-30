const https=require('https'),http=require('http'),fs=require('fs'),path=require('path');
const LLM_URL=(process.env.LLM_BASE_URL||'http://localhost:8013')+'/v1/chat/completions';
const LLM_MODEL=process.env.LLM_MODEL||'qwen35-4b';

// ── 知识库检索 ──
const KB_DIR=path.join(__dirname,'..','kb');
const kbFiles=fs.readdirSync(KB_DIR).filter(f=>f.endsWith('.md')).sort();
const kbContent={};for(const f of kbFiles)kbContent[f]=fs.readFileSync(path.join(KB_DIR,f),'utf8');
const paragraphs=[];
for(const[f,c]of Object.entries(kbContent)){const ps=c.split(/\n#{2,3}\s/);for(const p of ps){const t=p.trim();if(t.length>20)paragraphs.push({file:f.replace('.md',''),text:t.substring(0,3000)});}}
function searchKB(q){const l=q.toLowerCase();const kw=[];for(let i=2;i<=4;i++)for(let j=0;j<=q.length-i;j++)kw.push(q.substring(j,j+i).toLowerCase());const SYN={健身:['撸铁','举铁','练肌肉','运动','锻炼','workout','gym'],泳池:['游泳','水池','swimming','pool'],WiFi:['wifi','无线','上网','网络','联网','wi-fi'],早餐:['早饭','早点','早晨'],餐厅:['吃饭','用餐','饭店','食','餐馆','美食','restaurant'],客房:['房间','卧室','住宿','睡觉'],前台:['接待','reception','大堂','lobby'],洗衣:['laundry','干洗','水洗','熨烫'],SPA:['spa','水疗','按摩','massage','桑拿'],接送:['接机','送机','机场','shuttle','班车','巴士'],咖啡:['coffee','饮品','喝东西','喝茶','奶茶','饮料'],购物:['shopping','买东西','逛街','商场'],赌场:['casino','娱乐场','博彩'],退房:['checkout','check out','离店'],入住:['checkin','check in','办理','登记'],行李:['luggage','箱子','背包','寄存'],停车:['parking','车位','自驾'],儿童:['kids','亲子','小孩','婴儿','宝宝'],宠物:['pet','狗','猫','动物'],吸烟:['抽烟','烟','smoking'],会议:['meeting','开会','宴会','ballroom']};const ex=[];for(const[c,as]of Object.entries(SYN)){for(const a of as)if(l.includes(a)){ex.push(c.toLowerCase());break;}if(l.includes(c.toLowerCase()))for(const a of as)ex.push(a);}const rs=[];for(const p of paragraphs){let s=0;const pL=p.text.toLowerCase();for(const k of kw)if(pL.includes(k))s++;for(const e of ex)if(pL.includes(e))s+=3;if(pL.includes(l))s+=3;const pT=(p.text.split('\n')[0]||'').toLowerCase();for(const e of ex)if(pT.includes(e))s+=5;if(p.file.toLowerCase().includes(l)||l.includes(p.file.toLowerCase()))s+=4;if(s>0)rs.push({...p,score:s});}rs.sort((a,b)=>b.score-a.score);return rs.slice(0,7).map(r=>'【'+r.file+'】'+r.text.substring(0,600)).join('\n\n');}

const engines={
  control:require('./engines/control-engine'),
  food:require('./engines/food-engine'),
  service:require('./engines/service-engine'),
  inquiry:{name:'inquiry',handle:async(msg,sid,ctx,history)=>{
    const SYS=`你是澳门威尼斯人酒店的金牌管家小云。酒店在澳门路氹城金光大道。
你热情、贴心，聊天像老朋友。底线：只做信息问询，不假装执行服务。
说话方式：语音交互，一次就两三句。客人说得模糊就自然反问一句，说得具体就精准答。错了就认，不编造。`;
    const kbData=searchKB(msg);const userContent=kbData?'【酒店信息】
'+kbData+'

【住客问题】'+msg:'【住客问题】'+msg;const msgs=[{role:'system',content:SYS},...(history||[]).slice(-10),{role:'user',content:userContent}];
    const body=JSON.stringify({model:LLM_MODEL,messages:msgs,temperature:0.7,max_tokens:512,chat_template_kwargs:{enable_thinking:false}});
    return new Promise(r=>{
      const u=new URL(LLM_URL);
      const req=(u.protocol==='https:'?https:http).request({hostname:u.hostname,port:u.port||443,path:u.pathname+u.search,method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:60000},res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>{try{r(JSON.parse(d).choices?.[0]?.message?.content?.trim()||'抱歉');}catch{r('抱歉');}});});
      req.on('error',()=>r('问询服务不可用'));req.on('timeout',function(){this.destroy();r('问询服务超时')});req.write(body);req.end();
    });
  }},
};

async function callLLM(sysPrompt,userMsg){
  const body=JSON.stringify({model:LLM_MODEL,messages:[{role:'system',content:sysPrompt},{role:'user',content:userMsg}],temperature:0.3,max_tokens:600,chat_template_kwargs:{enable_thinking:false}});
  return new Promise(r=>{
    const u=new URL(LLM_URL);
    const req=(u.protocol==='https:'?https:http).request({hostname:u.hostname,port:u.port||443,path:u.pathname+u.search,method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:60000},res=>{let d='';res.on('data',c=>d+=c);res.on('end',()=>{try{r(JSON.parse(d).choices?.[0]?.message?.content?.trim()||'');}catch{r('');}});});
    req.on('error',()=>r(''));req.on('timeout',function(){this.destroy();r('')});req.write(body);req.end();
  });
}

const DECOMPOSE_PROMPT=`你是一个意图分类器。将用户请求拆成子任务。
可用类型: [control]设备控制 [food]点餐/送餐 [service]客房送物/打扫 [inquiry]酒店问询/咨询

规则:
- 每行一个子任务，格式: type: 简短的子查询
- 如果只有一个意图，只输出一行
- 点餐/送餐/早餐/午餐/晚餐/夜宵/下午茶/菜品/饮料 → food
- 送矿泉水/送毛巾/送拖鞋/加被子/打扫/补充洗漱品 → service
- 开灯/关灯/空调具体度数/窗帘/电视/新风/地暖具体操作 → control
- 咨询/查询/价格/时间/政策/能否/怎么/笼统感受(太热/饿了/渴了/累了/困了/吵了) → inquiry

示例:
用户: "帮我订个葡国菜"
food: 订葡国菜

用户: "空调调到24度，送两瓶矿泉水，早餐粥明天7点送到房间"
control: 空调调到24度
service: 送两瓶矿泉水
food: 早餐粥明天7点送到房间

用户: "泳池在哪"
inquiry: 泳池在哪`;

async function decompose(message){
  const plan=await callLLM(DECOMPOSE_PROMPT,message);
  const tasks=[];
  if(plan){
    for(const line of plan.split('\n')){
      const m=line.trim().match(/^(control|food|service|inquiry)\s*[:：]\s*(.+)/i);
      if(m)tasks.push({type:m[1].toLowerCase(),query:m[2].trim()});
    }
  }
  // 互补: 关键词检测遗漏的意图类型
  const hasType=(ts,type)=>ts.some(t=>t.type===type);
  const addIf=(type,re)=>!hasType(tasks,type)&&re.test(message)&&tasks.push({type,query:message});
  addIf('control',/(开|关|调|度|温度|灯|空调|窗帘|电视|新风|地暖|风扇)/);
  addIf('food',/(送餐|点餐|甜品|咖啡|果汁|牛排|面|粥|馄饨|水饺|早餐|午餐|晚餐|宵夜)/);
  addIf('service',/(打扫|送毛巾|送水|加被|加枕|补充|更换|上门|保洁|清理|洗衣)/);
  if(!tasks.length)tasks.push({type:'inquiry',query:message});
  return tasks;
}

const MERGE_PROMPT=`你是酒店管家小云。把几个服务的回复自然地串成一段话，像聊天一样。不超5句。如果某个服务问了反问（比如"哪个房间""多少度"），保留它。别啰嗦，别编造。`;

async function merge(replies,originalMsg){
  if(replies.length===1)return replies[0];
  const ctx=replies.map((r,i)=>`[${i+1}] ${r}`).join('\n');
  const merged=await callLLM(MERGE_PROMPT,`原始请求: ${originalMsg}\n\n各服务回复:\n${ctx}`);
  return merged||replies.join(' ');
}

const HISTORY_DIR=path.join(__dirname,'logs','sessions'),cache=new Map();
function loadH(id){try{const f=path.join(HISTORY_DIR,id+'.json');return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):[];}catch{return[];}}
function saveH(id,h){try{if(!fs.existsSync(HISTORY_DIR))fs.mkdirSync(HISTORY_DIR,{recursive:true});fs.writeFileSync(path.join(HISTORY_DIR,id+'.json'),JSON.stringify(h.slice(-30)),'utf8');}catch{}}

async function chat(userMessage,locale,sessionId){
  const ck=userMessage.trim().toLowerCase();
  if(cache.has(ck))return cache.get(ck);
  const history=sessionId?loadH(sessionId):[];
  const keyInfo=history.slice(-6).filter(m=>m.role==='user').map(m=>m.content).join('; ');
  // 注入历史上下文给 decompose
  const tasks=await decompose(userMessage);
  const results=await Promise.all(tasks.map(async t=>{
    const engine=engines[t.type];
    if(!engine)return`[${t.type}] 无此引擎`;
    try{return await engine.handle(t.query,sessionId,keyInfo,history);}
    catch{return`[${t.type}] 执行失败`;}
  }));
  // 多轮上下文补充（仅子引擎回复太短时）
  if(history.length>=2 && results.every(r=>r.length<20)){
    const extraCtx=await engines.inquiry.handle(userMessage,sessionId,keyInfo,history);
    results.push('[上下文] '+extraCtx);
  }
  // 兜底: 子引擎回复死板时用 inquiry 补救
  for(let i=0;i<results.length;i++){
    if(/(已处于目标|无需重复|暂不支持|不支持该设备)/.test(results[i]) && history.length>=2){
      results[i]=await engines.inquiry.handle(userMessage,sessionId,keyInfo,history);
    }
  }
  const reply=await merge(results,userMessage);
  const engineTrace=tasks.map((t,i)=>({type:t.type,query:t.query,reply:(results[i]||'').substring(0,200)}));
  if(sessionId){history.push({role:'user',content:userMessage},{role:'assistant',content:reply});saveH(sessionId,history);}
  const skipCache=/(推荐|好吃|好玩|中餐|葡国|去哪|吃什么|订|买|关|开|送|打扫|问)/.test(userMessage);
  const ret={reply,traces:engineTrace};
  if(!skipCache)cache.set(ck,ret);
  return ret;
}

let total=0;function trackQuery(){total++;}
function getAnalytics(){return{total,cacheSize:cache.size,engine:'Pipeline v5.1',engines:Object.keys(engines)};}
console.log('[Pipeline Agent] 已加载: '+Object.keys(engines).join(', '));
module.exports={chat,trackQuery,getAnalytics};
