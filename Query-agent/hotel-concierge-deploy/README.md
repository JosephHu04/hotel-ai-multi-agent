# 🏨 酒店问询 Agent

基于 **LangGraph 状态图 + vLLM 远程推理 + 增强关键词RAG** 的澳门威尼斯人酒店智能问询系统。

---

## 一、项目结构

```
hotel-concierge/
│
├── engine/                           # 引擎核心
│   ├── agent-langgraph.js            # ★ 状态图引擎 (v4.1)
│   ├── agent-toolcall.js             # 备选引擎 — Tool Call 版本
│   ├── agent-unified.js              # 统一引擎
│   ├── api-server.js                 # HTTP API 服务
│   ├── web-ui.html                   # Web聊天界面
│   ├── dashboard.html                # 监控面板
│   ├── conversation-logger.js        # MD对话日志
│   ├── session-store.js              # 会话持久化
│   └── ecosystem.config.js           # PM2进程守护
│
├── kb/                               # 知识库 (6文件, 91段落)
│   ├── 01-酒店基本信息.md             # 地址/交通/特色/前台服务
│   ├── 02-房间与设施信息.md           # 房型/泳池/健身房/SPA/WiFi
│   ├── 03-餐饮服务信息.md             # 餐厅/菜单/价格/营业时间
│   ├── 04-周边信息与旅游推荐.md       # 景点/购物/官也街/交通指南
│   ├── 05-常见问题与紧急处理.md       # FAQ/医疗/失物/投诉
│   └── 06-酒店政策与附加服务.md       # 预订/取消/支付/禁烟/宠物
│
├── _tests_/                          # 测试套件
│   ├── unit-test.js                  # 单元测试 (31项)
│   ├── multi-intent-test.js          # 多意图测试
│   └── __tests__/                    # 测试数据/报告
│
├── docs/                             # 项目文档
│   ├── BRD全表.md                    # 需求规格说明书
│   ├── 项目周报-酒店问询Agent.md      # 开发周报
│   ├── Agent架构升级报告-v2-vs-v3.md  # 架构演进
│   └── Agent规则手册.md
│
├── package.json                      # 项目配置
└── README.md                         # 本文件
```

---

## 二、引擎详解

### 2.1 agent-langgraph.js — 核心状态图引擎

**三节点架构**:

```
用户输入
  │
  ▼
┌─────────────────────────────────────────┐
│ Node 1: classifyNode — 意图分类          │
│   关键词路由: weather / time / kb / reject│
└─────────────────────────────────────────┘
  │
  ▼
┌─────────────────────────────────────────┐
│ Node 2: executeNode — 工具执行           │
│   weather  → Open-Meteo API (免费天气)   │
│   time     → 系统时钟 + IANA 时区映射     │
│   kb       → 增强关键词检索 (同义词+标题) │
│   reject   → 直接跳过                    │
└─────────────────────────────────────────┘
  │
  ▼
┌─────────────────────────────────────────┐
│ Node 3: generateNode — LLM生成回复       │
│   组装 System Prompt + 工具结果 + 历史    │
│   调用 vLLM (OpenAI 兼容 API)            │
│   双重边界保险: 回复后检测越界            │
└─────────────────────────────────────────┘
  │
  ▼
输出回复
```

**检索机制 (v4.1 增强关键词)**:

| 特性 | 说明 |
|------|------|
| N-gram 分词 | 2-4字滑动窗口 + 标点分词 |
| 同义词扩展 | 21组酒店场景同义词 ("撸铁"→"健身") |
| 标题加权 | 段落标题命中 +5分 |
| 文件名匹配 | 跨文件关联 +4分 |
| 召回数量 | top 7 (无语义精排，多给 LLM 上下文) |
| 宽泛问题 | 只给分类标题 (≤80字)，引导客人选择 |
| 具体问题 | top7 段落 (每段≤600字) |

**同义词词典覆盖**:

| 标准词 | 覆盖的同义/近义表达 |
|------|------|
| 健身 | 撸铁、举铁、练肌肉、运动、锻炼、workout、gym |
| 泳池 | 游泳、水池、swimming、pool |
| WiFi | wifi、无线、上网、网络、联网、wi-fi |
| 餐厅 | 吃饭、用餐、饭店、食、餐馆、美食、restaurant |
| 客房 | 房间、卧室、住宿、睡觉、bedroom、room |
| 咖啡 | coffee、饮品、喝东西、喝茶、奶茶、饮料、drink |
| ... | 共21组 |

**服务边界规则**:

| 被拒绝的请求 | 回复话术 |
|------|------|
| 送物取物 (毛巾/伞/水...) | "这属于客房服务，拨0找前台" |
| 点餐下单 | "需要餐饮部处理，帮您转接" |
| 控制设备 (开灯/关空调) | 礼貌拒绝 + 指引正确渠道 |
| 生成工单/预订 | 转接对应部门 |

**环境变量**:

| 变量 | 默认值 | 说明 |
|------|------|------|
| `LLM_MODEL` | `qwen35-4b` | vLLM 模型名 |
| `LLM_BASE_URL` | `http://localhost:8013` | vLLM 服务地址 |

---

### 2.2 api-server.js — HTTP API 服务

**端点**:

| 方法 | 路径 | 功能 | 鉴权 |
|------|------|------|:--:|
| `GET` | `/` | 服务状态 | 否 |
| `GET` | `/health` | 健康检查 + 分析数据 | 否 |
| `GET` | `/chat` | Web 聊天界面 | 否 |
| `POST` | `/engine/chat` | 对话接口 | Bearer Token |

**请求格式** (`POST /engine/chat`):

```json
{
  "message": "泳池在哪",
  "locale": "zh-CN",
  "sessionId": "room1201"
}
```

**响应格式**:

```json
{
  "result_type": "execute",
  "reply": "V泳池在酒店地面及5楼户外园林区...",
  "session": { "id": "room1201" }
}
```

**安全配置**:

| 参数 | 默认值 | 说明 |
|------|------|------|
| `AUTH_ENABLED` | `true` | 是否启用鉴权 (Web UI 免鉴权) |
| `API_TOKENS` | (自定义) | 逗号分隔的有效token |
| 限流 | 60次/分钟/IP | Web UI 请求不限流 |
| CORS | 全放开 | `Access-Control-Allow-Origin: *` |

---

## 三、部署与运行

### 3.1 环境要求

| 组件 | 要求 |
|------|------|
| Node.js | 16+ (推荐22) |
| LLM 服务 | vLLM (OpenAI 兼容 API) |

> **不需要** Ollama、GPU、npm 依赖。纯 Node.js 内置模块即可运行。

### 3.2 启动

```bash
cd engine
node api-server.js
# 输出: [KB] 知识库加载完成 (91段落, 6文件)
# 输出: 🏨 Agent v4.1: http://0.0.0.0:3009
```

### 3.3 PM2 守护

```bash
cd engine
pm2 start ecosystem.config.js
pm2 save
```

### 3.4 验证

```bash
curl http://localhost:3009/health
# → {"status":"ok","version":"4.0.0","model":"qwen35-4b","kb":{"paragraphs":91,"files":6}}
```

---

## 四、技术亮点

- **LangGraph 状态图**: 三节点清晰解耦，每个节点职责单一
- **增强关键词 RAG**: 同义词扩展 + 标题加权 + 文件名匹配，无需嵌入模型
- **零外部依赖**: 仅用 Node.js 内置模块 (http/https/fs/path)，不依赖 npm 包
- **双重边界保险**: 关键词预处理 + 回复后检测
- **语音友好**: 输出简洁直接，宽泛给方向/具体精准答
- **即时启动**: 无需构建向量索引，启动即用
