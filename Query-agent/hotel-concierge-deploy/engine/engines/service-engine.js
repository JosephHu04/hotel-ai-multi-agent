/**
 * ============================================================
 * 客房服务引擎 (Service Engine) — 待接入
 * ============================================================
 * 职责: 送物取物、打扫清理、洗衣缝补、叫醒服务等
 * 接口: handle(message) → reply string
 *
 * 【同事接入指南】
 * 1. 修改 keywords 数组 — 添加你的触发词
 * 2. 实现 handle() 函数 — 你的业务逻辑
 * 3. 测试: node -e "require('./engines/service-engine').handle('送毛巾')"
 * ============================================================
 */

const keywords = [
  '送毛巾','送水','送拖鞋','送牙刷','送东西',
  '打扫','清理','收拾','洗衣','缝补','修鞋',
  '叫醒','换床单','更换','补充','加床',
  '客房服务','housekeeping','room service',
];

function canHandle(message) {
  const lower = message.toLowerCase();
  return keywords.some(k => lower.includes(k));
}

const SERVICE_URL = process.env.SERVICE_AGENT_URL || 'http://localhost:8000/api/chat';

async function handle(message, sessionId, keyInfo) {
  try {
    const sid = sessionId || 'unified-' + Date.now();
    const finalMsg = keyInfo ? `[上下文: ${keyInfo}] ${message}` : message;
    const body = JSON.stringify({ message: finalMsg, session_id: sid });
    return new Promise((resolve) => {
      const u = new URL(SERVICE_URL);
      const http = require('http');
      const req = http.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 30000 }, res => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => {
          try { resolve(JSON.parse(d).response || '客房服务暂不可用'); }
          catch { resolve('客房服务暂无响应'); }
        });
      });
      req.on('error', () => resolve('客房服务连接失败'));
      req.on('timeout', function() { this.destroy(); resolve('客房服务响应超时'); });
      req.write(body);
      req.end();
    });
  } catch { return '客房服务异常'; }
}

module.exports = { name: 'service', keywords, canHandle, handle };
