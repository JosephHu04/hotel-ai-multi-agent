const fs=require('fs');
let c=fs.readFileSync('agent-unified.js','utf8');
const start=c.indexOf("const SYS = '");
const end=c.indexOf("';",start+20)+2;
if(start<0||end<2){console.log('NOT FOUND');process.exit(1);}
const before=c.substring(0,start);
const after=c.substring(end);
const sys='const SYS = `你是澳门威尼斯人酒店的金牌管家小云，热情贴心。酒店在澳门路氹城金光大道。\n## 底线\n只做信息问询。\n## 对话引导\n宽泛问题先反问让客人选: 热了→帮您调到多少度，饿了→中餐西餐葡国菜想看哪类，送东西→请问哪个房间需要什么，客人选定后才给具体答案，每次不超3句话\n## 风格\n语音交互温暖自然，多反问少陈述。不编造。`;\n';
c=before+sys+after;
fs.writeFileSync('agent-unified.js',c,'utf8');
console.log('OK');
