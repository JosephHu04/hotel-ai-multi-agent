/**
 * ============================================================
 * 点餐引擎 (Food Ordering Engine) — 待接入
 * ============================================================
 * 职责: 菜单查询、点单、购物车、套餐配置、下单取消
 * 接口: handle(message) → reply string
 *
 * 【同事接入指南】
 * 1. 修改 keywords 数组
 * 2. 实现 handle() — 你的 order_food 逻辑
 * 3. 可引用 ../../docs/BRD全表.md §12 FoodAgent 规格
 * ============================================================
 */

const keywords = [
  '点餐','菜单','下单','订餐','点菜',
  '吃什么','推荐菜','有什么菜','点单','加菜',
  '购物车','套餐','早餐套餐','欧式','本地','活力',
  '加冰','冰饮','咖啡','茶','果汁',
  'order','food','menu','meal',
];

function canHandle(message) {
  const lower = message.toLowerCase();
  return keywords.some(k => lower.includes(k));
}

const FOOD_URL = process.env.FOOD_AGENT_URL || 'http://localhost:8011/api/chat';

async function handle(message, sessionId, keyInfo) {
  try {
    const sid = sessionId || 'unified-' + Date.now();
    const finalMsg = keyInfo ? `[上下文: ${keyInfo}] ${message}` : message;
    const body = JSON.stringify({ message: finalMsg, session_id: sid });
    return new Promise((resolve) => {
      const u = new URL(FOOD_URL);
      const http = require('http');
      const req = http.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 30000 }, res => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => {
          try { resolve(JSON.parse(d).response || '点餐服务暂不可用'); }
          catch { resolve('点餐服务暂无响应'); }
        });
      });
      req.on('error', () => resolve('点餐服务连接失败'));
      req.on('timeout', function() { this.destroy(); resolve('点餐服务响应超时'); });
      req.write(body);
      req.end();
    });
  } catch { return '点餐服务异常'; }
}

module.exports = { name: 'food', keywords, canHandle, handle };
