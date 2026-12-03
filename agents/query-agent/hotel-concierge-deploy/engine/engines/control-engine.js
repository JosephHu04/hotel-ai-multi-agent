/**
 * ============================================================
 * 设备控制引擎 (Device Control Engine) — 待接入
 * ============================================================
 * 职责: 灯光开关/亮度、空调温度/模式、窗帘开合、电视/音箱
 * 接口: handle(message) → reply string
 *
 * 【同事接入指南】
 * 1. 修改 keywords 数组
 * 2. 实现 handle() — 按 BRD §7 风控红线执行
 * 3. 注意: scope=all 时必须二次确认
 * ============================================================
 */

const keywords = [
  '开灯','关灯','灯光','亮度','调亮','调暗',
  '空调','温度','制冷','制热','调高','调低','几度',
  '窗帘','打开窗帘','关上窗帘','开合',
  '电视','换台','音量','开电视','关电视',
  '音箱','喇叭','音乐','播放','暂停',
  '开关','打开','关闭',
];

function canHandle(message) {
  const lower = message.toLowerCase();
  return keywords.some(k => lower.includes(k));
}

const CONTROL_URL = process.env.CONTROL_AGENT_URL || 'http://localhost:8100/api/device-control';

async function handle(message, sessionId, keyInfo) {
  try {
    const sid = sessionId || 'unified-' + Date.now();
    const finalMsg = keyInfo ? `[上下文: ${keyInfo}] ${message}` : message;
    const body = JSON.stringify({ message: finalMsg, sessionId: sid });
    return new Promise((resolve) => {
      const u = new URL(CONTROL_URL);
      const http = require('http');
      const req = http.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 30000 }, res => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => {
          try { resolve(JSON.parse(d).reply || '控制服务暂不可用'); }
          catch { resolve('控制服务暂无响应'); }
        });
      });
      req.on('error', () => resolve('控制服务连接失败'));
      req.on('timeout', function() { this.destroy(); resolve('控制服务响应超时'); });
      req.write(body);
      req.end();
    });
  } catch { return '控制服务异常'; }
}

module.exports = { name: 'control', keywords, canHandle, handle };
