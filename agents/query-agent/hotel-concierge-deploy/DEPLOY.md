# 🚀 酒店问询 Agent — 部署指南 (v4.1)

## 一、环境要求

| 组件 | 要求 |
|------|------|
| Node.js | 16+ (推荐22) |
| LLM 服务 | vLLM (OpenAI 兼容 API)，通过 `LLM_BASE_URL` 环境变量配置 |

> **无需 Ollama、GPU、npm install。** 所有代码仅依赖 Node.js 内置模块。

## 二、文件结构

```
hotel-concierge-deploy/
├── README.md                    # 项目说明
├── VERSION.md                   # 版本说明
├── DEPLOY.md                    # 本文件 — 部署指南
├── package.json                 # Node.js 项目配置
├── .gitignore
├── 多意图测试.txt
│
├── engine/                      # 引擎核心
│   ├── api-server.js            # ★ 主入口 — HTTP API 服务
│   ├── agent-langgraph.js       # ★ 核心引擎 — LangGraph 状态图 (v4.1)
│   ├── agent-toolcall.js        # 备选引擎 — Tool Call 版本
│   ├── agent-unified.js         # 统一引擎
│   ├── web-ui.html              # Web 聊天界面
│   ├── dashboard.html           # 监控面板
│   ├── conversation-logger.js   # 对话日志 (MD格式)
│   ├── session-store.js         # 会话持久化
│   ├── fix-sys.js               # 系统修复工具
│   ├── ecosystem.config.js      # PM2 进程守护配置
│   └── engines/                 # 子引擎模块
│       ├── control-engine.js
│       ├── food-engine.js
│       ├── inquiry-engine.js
│       └── service-engine.js
│
├── kb/                          # 知识库 (6文件, 91段落)
│   ├── 01-酒店基本信息.md
│   ├── 02-房间与设施信息.md
│   ├── 03-餐饮服务信息.md
│   ├── 04-周边信息与旅游推荐.md
│   ├── 05-常见问题与紧急处理.md
│   └── 06-酒店政策与附加服务.md
│
├── docs/                        # 项目文档
└── _tests_/                     # 测试套件
```

## 三、快速部署

### 3.1 启动服务

```bash
# 1. 进入引擎目录
cd engine

# 2. 直接启动 (前台运行)
node api-server.js
# 输出: [KB] 知识库加载完成 (91段落, 6文件)
# 输出: 🏨 Agent v4.1: http://0.0.0.0:3009

# 3. 或使用 PM2 守护 (生产环境推荐)
npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup    # 设置开机自启
```

### 3.2 验证服务

```bash
# 健康检查
curl http://localhost:3009/health
# → {"status":"ok","version":"4.0.0","total":0,"cacheSize":0,"model":"qwen35-4b",...}

# 打开 Web 聊天界面
# 浏览器访问: http://localhost:3009/chat
```

## 四、配置说明

### 4.1 环境变量

| 变量 | 默认值 | 说明 |
|------|------|------|
| `ENGINE_PORT` | `3009` | 服务端口 |
| `LLM_MODEL` | `qwen35-4b` | vLLM 模型名 |
| `LLM_BASE_URL` | `http://localhost:8013` | vLLM 服务地址 |
| `AUTH_ENABLED` | `true` | 是否启用 API 鉴权 |
| `API_TOKENS` | (自定义) | 有效 token 列表(逗号分隔) |

### 4.2 修改 LLM 地址

```bash
# 指定不同的 vLLM 服务器
LLM_BASE_URL=http://your-vllm-server:8013 LLM_MODEL=your-model node api-server.js
```

### 4.3 PM2 配置

编辑 `engine/ecosystem.config.js` 中的 `env` 字段修改环境变量。

## 五、API 端点

| 方法 | 路径 | 功能 | 鉴权 |
|------|------|------|:--:|
| `GET` | `/` | 服务状态 | 否 |
| `GET` | `/health` | 健康检查 | 否 |
| `GET` | `/chat` | Web 聊天界面 | 否 |
| `POST` | `/engine/chat` | 对话 API | Bearer Token |

### 对话请求示例

```bash
curl -X POST http://localhost:3009/engine/chat \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-api-token" \
  -d '{"message":"泳池在哪","locale":"zh-CN","sessionId":"room1201"}'
```

## 六、运行时目录

部署后自动创建：

| 目录 | 用途 |
|------|------|
| `engine/logs/YYYY-MM-DD/` | 对话日志 (按日归档) |
| `engine/logs/sessions/` | 会话持久化数据 |
| `engine/logs/pm2-*.log` | PM2 进程日志 |

## 七、故障排查

### 服务启动但 LLM 调用失败
- 确认 vLLM 服务器可达: `curl $LLM_BASE_URL/v1/models`
- 确认模型名正确: 默认 `qwen35-4b`

### API 返回 401
- 检查 `AUTH_ENABLED` 环境变量
- Web UI (`/chat`) 免鉴权，可直接用浏览器访问
- API 调用需带 `Authorization: Bearer <token>` (由 `API_TOKENS` 环境变量设置)

### 修改知识库
- 编辑 `kb/` 目录下的 `.md` 文件
- 重启服务生效

## 八、运行测试

```bash
cd _tests_

# 单元测试
node unit-test.js

# 多意图测试
node multi-intent-test.js
```
