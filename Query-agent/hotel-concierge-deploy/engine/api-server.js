/**
 * ============================================================
 * 酒店问询 Agent — HTTP API 服务
 * ============================================================
 *
 * 端点:
 *   GET  /              → 服务状态
 *   GET  /health        → 健康检查 + 分析数据
 *   GET  /chat          → Web聊天界面
 *   POST /engine/chat   → 对话接口 { message, locale?, sessionId? }
 *
 * 依赖: agent-langgraph.js (核心) + conversation-logger.js (日志)
 * 启动: node api-server.js [ENGINE_PORT=3009]
 * ============================================================
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const agent = require('./agent-langgraph');
const convLogger = require('./conversation-logger');

const AUTH_ENABLED = process.env.AUTH_ENABLED !== 'false';
const API_TOKENS = (process.env.API_TOKENS || 'change-me-in-production').split(',');

function checkAuth(req) {
  if (!AUTH_ENABLED) return true;
  return API_TOKENS.includes((req.headers['authorization'] || '').replace('Bearer ', ''));
}

const rateMap = new Map();
function checkRateLimit(ip) {
  const now = Date.now();
  let e = rateMap.get(ip);
  if (!e || now > e.reset) { e = { count: 0, reset: now + 60000 }; rateMap.set(ip, e); }
  e.count++;
  return e.count <= 60;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of rateMap) { if (now > v.reset) rateMap.delete(k); } }, 60000);

function start(port = 3009) {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

    const url = new URL(req.url, `http://localhost:${port}`);
    const clientIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
    const isWebUI = req.headers['referer']?.includes('/chat');

    // Health + Analytics
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200);
      res.end(JSON.stringify({ status: 'ok', version: '4.0.0', ...agent.getAnalytics() }));
      return;
    }

    // Analytics dashboard data
    if (req.method === 'GET' && url.pathname === '/analytics') {
      res.writeHead(200);
      res.end(JSON.stringify(agent.getAnalytics()));
      return;
    }

    // Rate limit
    if (!isWebUI && url.pathname !== '/health' && url.pathname !== '/') {
      if (!checkRateLimit(clientIP)) { res.writeHead(429); res.end(JSON.stringify({ error: '请求过于频繁' })); return; }
    }

    // Auth
    if (url.pathname === '/engine/chat' && req.method === 'POST' && !isWebUI) {
      if (!checkAuth(req)) { res.writeHead(401); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
    }

    // GET /
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/engine')) {
      res.writeHead(200);
      res.end(JSON.stringify({ name: '酒店问询Agent v4.1', status: 'running', features: 'KeywordRAG+Synonyms+Cache+Recommend+History' }));
      return;
    }

    // GET /chat
    if (req.method === 'GET' && url.pathname === '/chat') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'web-ui.html'), 'utf8'));
      return;
    }

    // GET /dashboard
    if (req.method === 'GET' && url.pathname === '/dashboard') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'dashboard.html'), 'utf8'));
      return;
    }

    // GET /logs — 对话日志查询
    if (req.method === 'GET' && url.pathname === '/logs') {
      const date = url.searchParams.get('date') || new Date().toISOString().split('T')[0];
      const dir = path.join(__dirname, 'logs', date);
      if (!fs.existsSync(dir)) { res.writeHead(200); res.end(JSON.stringify([])); return; }
      const files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
      const sessions = [];
      for (const f of files.slice(-50)) {
        const content = fs.readFileSync(path.join(dir, f), 'utf8');
        const turns = [];
        const lines = content.split('\n');
        let current = null;
        for (const line of lines) {
          if (line.startsWith('### 🕐')) { if (current) turns.push(current); current = { time: line.replace('### 🕐 ', '').trim() }; }
          else if (line.startsWith('**👤 住客**:')) { if (current) current.user = line.replace('**👤 住客**: ', '').trim(); }
          else if (line.startsWith('**🤖 小云**:')) { if (current) current.reply = line.replace('**🤖 小云**: ', '').trim(); }
        }
        if (current && current.user) turns.push(current);
        const sid = f.replace('.md', '');
        const dateMatch = content.match(/\*\*日期\*\*: (.+)/);
        sessions.push({ sessionId: sid, date: dateMatch ? dateMatch[1] : date, turns });
      }
      sessions.reverse(); // 最新对话在前
      res.writeHead(200);
      res.end(JSON.stringify(sessions));
      return;
    }

    // GET /logs/dates — 获取有日志的日期列表
    if (req.method === 'GET' && url.pathname === '/logs/dates') {
      const logDir = path.join(__dirname, 'logs');
      const dates = fs.existsSync(logDir)
        ? fs.readdirSync(logDir).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse().slice(0, 14)
        : [];
      res.writeHead(200);
      res.end(JSON.stringify(dates));
      return;
    }

    // POST /engine/chat
    if (req.method === 'POST' && url.pathname === '/engine/chat') {
      try {
        const input = JSON.parse(await readBody(req));
        const { message, locale, sessionId: sid } = input;
        if (!message) { res.writeHead(400); res.end(JSON.stringify({ error: '请提供 message' })); return; }
        // 未传locale时自动检测输入语言
        const resolvedLocale = locale || (/^[a-zA-Z\s\d\?\!\.\,\'\"]+$/.test(message.trim()) ? 'en-US' : 'zh-CN');

        const sessionId = sid || 'web-' + Date.now();
        agent.trackQuery(message);

        const reply = await agent.chat(message, resolvedLocale, sessionId);
        convLogger.log(sessionId, message, reply);

        res.writeHead(200);
        res.end(JSON.stringify({ result_type: 'execute', reply, session: { id: sessionId } }));
      } catch (e) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: e.message }));
      }
      return;
    }

    res.writeHead(404); res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.listen(port, '0.0.0.0', () => { console.log(`🏨 Agent v4.0: http://0.0.0.0:${port}`); });
  return server;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

if (require.main === module) start(process.env.ENGINE_PORT || 3009);
module.exports = { start };
