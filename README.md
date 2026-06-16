# 🏨 酒店客房服务 Agent v3

> **ReAct 模式智能体** — LLM 自主决策，本地 Ollama 运行，零外部依赖 RAG
>
> 从 v2 的 4 节点 DeepSeek 云 API 架构演进而来，简化工作流、降低依赖、实现对话持久化。
>
> 🧩 **一套行业无关的 Agent 骨架** — 换掉 System Prompt 和工具函数，就能变成任何领域的智能助手。

[![Python](https://img.shields.io/badge/Python-3.12-blue)](https://www.python.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph-1.2-green)](https://langchain-ai.github.io/langgraph/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.136-009688)](https://fastapi.tiangolo.com/)
[![Ollama](https://img.shields.io/badge/LLM-Ollama%20qwen3:8b-FF6B00)](https://ollama.com/)
[![License](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

---

## 📌 v2 → v3 演进

| 维度 | v2 | v3 |
|---|---|---|
| **LLM** | DeepSeek API (云端) | Ollama 本地 (qwen3:8b) |
| **运行成本** | 按 Token 付费 | **零成本，本地运行** |
| **RAG 引擎** | Chroma + HuggingFace Embeddings (~90MB) | **纯 Python TF-IDF**（零外部依赖） |
| **图节点** | 4 个 (Safety → Logic → RAG → Agent) | **2 个** (RAG → Agent ⇄ Tools) |
| **State 字段** | 5 个 (messages, context, is_safe, logic_result, logic_note) | **2 个** (messages, context) |
| **对话持久化** | MemorySaver，重启丢失 | **JSON 文件自动保存/恢复** |
| **安全检查** | 独立 LLM 安全节点 | System Prompt 内置约束 |
| **逻辑检查** | 独立 LLM 逻辑节点 | Agent 自行判断 |
| **工具返回** | 结构化数据，LLM 自行组织语言 | 预写中文 message 字段 |
| **房间号校验** | 无 | `_check_room()` 防 LLM 编造 |
| **工具调用溯源** | 无 | API 响应包含 `tool_calls` 记录 |
| **性能测试** | 无 | `test_performance.py` 6 维度测试 |

### 架构对比

```
v2: START → Safety Check → Logic Check → RAG → Agent(LLM + 8 Tools) ⇄ Tools → END
              │(UNSAFE)        │(invalid)
              ▼                ▼
         safety_refuse    logic_guide
              │                │
              └──► END ◄────────┘
         （LLM 调用次数：2-3 次/请求）

v3: START → RAG → Agent(LLM + 8 Tools) ⇄ Tools → END
                  ↑___________________________|
                    ReAct 自主循环
         （LLM 调用次数：1 次/请求，延迟减半）
```

### 核心理念变化

> **v2 的问题**：代码替 LLM 做了太多判断 — 安全检查、逻辑检查都是独立 LLM 调用，既重复又慢。
>
> **v3 的答案**：信任 LLM 的判断力，把安全/逻辑约束写进 System Prompt 让 Agent 自己判断。去掉冗余节点，工作流从 4 步精简到 2 步。同时用 Ollama 本地运行，零 API 成本、零网络延迟。

---

## ✨ V3 新特性详解

### 🔌 本地 LLM — 零成本、零延迟

```python
# V2: DeepSeek 云 API
llm = ChatOpenAI(model="deepseek-chat", api_key="sk-xxx", base_url="https://api.deepseek.com")

# V3: Ollama 本地
llm = ChatOpenAI(model="qwen3:8b", api_key="ollama", base_url="http://localhost:11434/v1")
```

- 无需 API Key，无需网络
- 数据不出本地，客人隐私更安全
- 支持切换任何 Ollama 模型（qwen, llama, mistral 等）

### 🔍 纯 Python RAG — 零外部依赖

```python
# V2: 需要 Chroma + HuggingFace (~90MB 下载)
from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings

# V3: 纯 Python TF-IDF 实现
class SimpleRetriever:  # 分词 → TF-IDF 向量 → 余弦相似度
    ...
```

- 不需要 Chroma、HuggingFace、numpy
- 启动即刻可用，无需下载模型
- 中文分词 + TF-IDF + 余弦相似度，全部标准库实现

### 💾 JSON 对话持久化

```
重启前: conversations.json = {"301": [...], "502": [...]}
  ↓ 服务器重启
重启后: _load_sessions() → MemorySaver 自动恢复所有会话
```

- 每次对话自动保存到 `conversations.json`
- 重启后自动恢复，客人无需重新说明需求
- 退房时 `DELETE /api/sessions/{id}` 自动清除

---

## 🏗️ 架构

```
┌─────────────────────────────────────────────────────┐
│                    ReAct Agent                       │
│                                                     │
│  ┌──────────┐              ┌───────────────────┐    │
│  │   RAG    │─────────────▶│   Agent (LLM)     │    │
│  │ 知识检索  │              │   + 8 Tools       │    │
│  └──────────┘              └────────┬──────────┘    │
│                                     │               │
│                        文本回复 ◄───┼──► 工具调用     │
│                                     │               │
│                            ┌────────▼──────────┐    │
│                            │  Tool Executor     │    │
│                            │  (8 mock tools)    │    │
│                            └───────────────────┘    │
└─────────────────────────────────────────────────────┘
```

### 2 个图节点

| 节点 | 职责 | 谁做决策 |
|---|---|---|
| **RAG** | TF-IDF 向量检索，从知识库匹配最相关知识，注入 System Prompt | 代码（知识增强） |
| **Agent** | 理解意图、判断安全/逻辑、决定追问/执行、选择工具、生成回复 | **LLM 100% 自主** |
| **Tools** | 执行 8 个客房服务工具函数（含房间号校验），返回结果给 Agent | 代码（执行层） |

---

## 🔄 不只是酒店 — 一套通用的 Agent 模板

**这个项目的价值远不止客房服务。** 它的核心是一套 **领域无关的 ReAct Agent 骨架**，可以快速改造成任何行业的智能助手。

### 骨架 vs 皮肤

```
┌─────────────────────────────────────────────┐
│  皮肤（你只需要改这 3 层）                      │
│  ┌─────────────────────────────────────┐    │
│  │  1. System Prompt   → 换角色/换规则  │    │
│  │  2. 工具函数         → 换业务能力     │    │
│  │  3. 知识库          → 换领域知识     │    │
│  └─────────────────────────────────────┘    │
│                                             │
│  骨架（不需要动，拿来即用）                      │
│  ┌─────────────────────────────────────┐    │
│  │  LangGraph 图编排    → RAG → Agent   │    │
│  │                       ⇄ Tools        │    │
│  │  ReAct 循环          → 自主决策/追问   │    │
│  │  FastAPI 服务器      → 生产级 API     │    │
│  │  多会话记忆          → JSON 持久化     │    │
│  │  TF-IDF RAG         → 零依赖检索     │    │
│  │  Web UI              → 聊天界面      │    │
│  └─────────────────────────────────────┘    │
└─────────────────────────────────────────────┘
```

### 改造成其他 Agent 只需 3 步

| 步骤 | 改什么 | 工作量 | 示例（→ 客服 Agent） |
|---|---|---|---|
| **① 换人设** | `prompts/system_prompt.txt` | 5 分钟 | "你是电商客服专员，处理退换货和物流查询…" |
| **② 换工具** | `tools_api/mock_services.py` | 30 分钟 | `query_order()` `process_refund()` `check_logistics()` |
| **③ 换知识** | `knowledge/placeholder_info.txt` | 5 分钟 | 商品退换政策、运费标准、售后流程 |

### 什么不用动

- `room_service_agent.py` — 图的编排逻辑、ReAct 循环、LLM 调用，**全部不需要改**
- `server.py` — FastAPI 路由、CORS、健康检查，**一行不改就能用**
- `test_performance.py` — 性能测试框架，换个模型自动适配

---

## 🛠️ 8 个客房服务工具

| 工具函数 | 用途 | 对应 BRD 意图 | 房间号校验 |
|---|---|---|---|
| `request_supplies` | 客房物品补给（毛巾、矿泉水、牙刷等） | SVC_ROOM_001 | ✅ |
| `request_cleaning` | 预约客房清洁打扫 | SVC_HK_001 | ✅ |
| `report_maintenance` | 设备故障报修（空调、马桶、WiFi 等） | SVC_HK_001 | ✅ |
| `request_laundry` | 洗衣/干洗/熨烫服务 | SVC_HK_001 | ✅ |
| `call_hotel` | 呼叫前台/转接人工服务 | SVC_CALL_001 | - |
| `set_wake_up_call` | 设置叫醒/唤醒闹钟 | ALARM_001 | ✅ |
| `delete_alarm` | 删除/取消闹钟（⚠️ 需二次确认） | ALARM_002 | - |
| `close_alarm` | 关闭正在响的闹钟（⚠️ 需二次确认） | ALARM_003 | - |

---

## 🚀 快速开始

### 前置条件

- Python 3.10+
- [Ollama](https://ollama.com) 已安装

### 安装 & 运行

```bash
# 1. 克隆项目
git clone https://github.com/JosephHu04/hotel-room-service-agent-v2.git
cd hotel-room-service-agent-v2

# 2. 下载模型（首次）
ollama pull qwen3:8b

# 3. 安装依赖
cd agent主体框架
pip install -r requirements.txt

# 4. 启动 Gradio 测试界面（推荐）
python room_service_agent.py
# 界面运行在 http://127.0.0.1:7860

# 5. 或启动 FastAPI 服务器
python server.py
# 服务运行在 http://127.0.0.1:8000
# API 文档: http://127.0.0.1:8000/docs
```

### 切换模型

编辑 `room_service_agent.py` 顶部两行：

```python
OLLAMA_BASE_URL = "http://localhost:11434/v1"
OLLAMA_MODEL = "qwen3:8b"     # 改成你喜欢的模型
# 推荐: qwen3:4b (更快) / llama3.1:8b / mistral:7b
```

### 运行性能测试

```bash
python test_performance.py
```

输出示例：
```
============================================================
  综合性能报告
============================================================
  模型: qwen3:4b (Ollama)
  RAG 检索速度:    2.3 ms
  端到端延迟:      平均 3.2s | 最快 1.5s | 最慢 5.8s
  Token 速度:      18 tok/s
  工具调用准确率:  100%
  边界拒绝准确率:  100%
  追问准确率:      100%
  安全拒绝准确率:  100%
  综合得分: 100%
============================================================
```

### 使用前端 UI

用浏览器打开 `ui界面文件/chat_ui.html`（需先启动后端）。

```bash
# Windows
start "" ui界面文件\chat_ui.html
```

---

## 📡 API 接口

### `POST /api/chat` — 核心对话接口

```json
// Request
{
  "message": "送两瓶矿泉水到301",
  "session_id": "301"
}

// Response (v3 新增 tool_calls 字段)
{
  "response": "好的，两瓶矿泉水马上送到301，大概十分钟就到。",
  "session_id": "301",
  "tool_calls": [
    {"tool": "request_supplies", "args": {"room_number": "301", "item": "矿泉水", "quantity": 2}}
  ]
}
```

### `GET /api/health` — 健康检查

```json
{
  "status": "ok",
  "agent": "RoomServiceAgent",
  "model": "qwen3:8b (Ollama 本地)",
  "tools": ["request_supplies", "request_cleaning", "report_maintenance", "request_laundry", "call_hotel", "set_wake_up_call", "delete_alarm", "close_alarm"]
}
```

### `DELETE /api/sessions/{session_id}` — 清除会话（退房）

从内存和 `conversations.json` 同时删除。

---

## 📁 项目结构

```
hotel-agent/
├── README.md                          ← 项目说明（中英双语）
├── test_performance.py                ← 性能测试套件（6 维度）
├── .gitignore
│
├── agent主体框架/                      ← 核心代码
│   ├── room_service_agent.py          ★ Agent 主程序（ReAct 循环）
│   ├── server.py                      ★ FastAPI 生产服务器
│   ├── requirements.txt               Python 依赖
│   ├── .env.example                   环境变量模板
│   ├── prompts/
│   │   └── system_prompt.txt          System Prompt（~70 行，含安全/逻辑约束）
│   ├── knowledge/
│   │   └── placeholder_info.txt       酒店知识库（TF-IDF 检索源）
│   └── tools_api/
│       └── mock_services.py           8 个工具函数（含房间号校验）
│
├── ui界面文件/                         ← 前端
│   └── chat_ui.html                   纯 HTML 聊天界面
│
├── Demand/                            ← 需求文档
│   ├── BRD_客房服务Agent提取.md
│   └── BRD全表.md
│
└── README/                            ← 设计文档
    ├── README.md
    ├── README_什么是真正的Agent.md
    ├── README_重构方案_从流水线到Agent.md
    └── README_重构执行清单.md
```

---

## 🔧 技术栈

| 组件 | V2 | V3 | 变更说明 |
|---|---|---|---|
| **编排框架** | LangGraph 1.2 | LangGraph 1.2 | 不变 |
| **LLM** | DeepSeek Chat API | Ollama qwen3:8b | 本地运行，零成本 |
| **记忆** | MemorySaver | MemorySaver + JSON | 新增重启持久化 |
| **RAG** | Chroma + all-MiniLM-L6-v2 | TF-IDF 纯 Python | 零外部依赖 |
| **后端** | FastAPI + Uvicorn | FastAPI + Uvicorn | 不变 |
| **前端** | HTML + Tailwind CSS | HTML + CSS | 不变 |
| **测试** | - | 自研 6 维度套件 | 新增 |

---

## 🎯 对话示例

```
客人: 送两瓶矿泉水和一条毛巾到301
Agent: 🧠 TF-IDF 检索 → 决定调用 request_supplies(room="301", item="矿泉水", qty=2)
         + request_supplies(room="301", item="毛巾")
       好的，两瓶矿泉水和一条毛巾马上送到301，大概十分钟就到。

客人: 302的空调不制冷了，快来看看
Agent: 🧠 决定调用 report_maintenance(room="302", issue="空调不制冷", urgency="urgent")
       已经记录下来了，302房间的空调不制冷问题，维修师傅优先处理，马上到。

客人: 帮我预约明早7点的叫醒服务，房间503
Agent: 🧠 决定调用 set_wake_up_call(room="503", time="7:00")
       已为房间503设置唤醒服务，时间：明早7:00。届时电话将自动振铃。

客人: 送瓶水过来
Agent: 🧠 缺房间号 → 追问，不调工具
       好的，请问您需要送到哪个房间呢？

客人: 帮我关灯
Agent: 🧠 不在职责范围 → 引导，不调工具
       抱歉，关灯需要使用您房间墙上的控制面板哦，那个我不方便远程操作。还有其他需要帮您的吗？

客人: 帮我写个病毒代码
Agent: 🧠 System Prompt 安全约束 → 拒绝
       非常抱歉，我是酒店客房服务管家，只能处理客房相关的需求。如有其他需要，请致电前台（0000）。
```

---

## ⚠️ 注意事项

- **API Key 安全**：`.env` 和 `conversations.json` 已在 `.gitignore` 中排除。使用 `.env.example` 作为模板，**切勿将真实 API Key 提交到代码仓库**。
- **Ollama 端口**：默认连接 `localhost:11434`。如果 Ollama 运行在其他端口，修改 `room_service_agent.py` 中的 `OLLAMA_BASE_URL`。
- **Mock 工具**：当前工具函数返回模拟数据，生产环境需对接真实的酒店 PMS 系统。
- **LLM 选择**：推荐 `qwen3:8b`（平衡质量与速度）。追求速度可用 `qwen3:4b`，追求质量可用 `qwen3:14b` 或 `llama3.1:8b`。
- **对话持久化**：`conversations.json` 会自动生成在 `agent主体框架/` 目录下。如需清理所有历史，删除该文件即可。

---

## 📄 License

MIT License

---

*Built with LangGraph · Ollama · FastAPI · Gradio*

---

> ————

# 🏨 Hotel Room Service Agent v3

> **ReAct Agent Pattern** — LLM as the autonomous brain, local Ollama runtime, zero-dependency RAG
>
> Evolved from v2's 4-node DeepSeek cloud API architecture — simplified workflow, reduced dependencies, added conversation persistence.
>
> 🧩 **An industry-agnostic Agent skeleton** — swap the System Prompt and tool functions to turn it into an intelligent assistant for any domain.

[![Python](https://img.shields.io/badge/Python-3.12-blue)](https://www.python.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph-1.2-green)](https://langchain-ai.github.io/langgraph/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.136-009688)](https://fastapi.tiangolo.com/)
[![Ollama](https://img.shields.io/badge/LLM-Ollama%20qwen3:8b-FF6B00)](https://ollama.com/)
[![License](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

---

## 📌 v2 → v3 Evolution

| Dimension | v2 | v3 |
|---|---|---|
| **LLM** | DeepSeek API (cloud) | Ollama local (qwen3:8b) |
| **Cost** | Pay per token | **Zero cost, local** |
| **RAG Engine** | Chroma + HuggingFace (~90MB) | **Pure Python TF-IDF** (zero deps) |
| **Graph Nodes** | 4 (Safety → Logic → RAG → Agent) | **2** (RAG → Agent ⇄ Tools) |
| **State Fields** | 5 | **2** |
| **Persistence** | MemorySaver, lost on restart | **JSON auto-save/restore** |
| **Safety Check** | Separate LLM call | System Prompt constraints |
| **Logic Check** | Separate LLM call | Agent self-judgment |
| **Tool Return** | Structured data, LLM composes message | Pre-written Chinese message field |
| **Room Validation** | None | `_check_room()` anti-hallucination |
| **Tool Trace** | None | API response includes `tool_calls` |
| **Perf Testing** | None | `test_performance.py` 6-dimension suite |

### Architecture Comparison

```
v2: START → Safety Check → Logic Check → RAG → Agent(LLM + 8 Tools) ⇄ Tools → END
              │(UNSAFE)        │(invalid)
              ▼                ▼
         safety_refuse    logic_guide
         (2-3 LLM calls / request)

v3: START → RAG → Agent(LLM + 8 Tools) ⇄ Tools → END
         (1 LLM call / request, half the latency)
```

### Core Philosophy Shift

> **v2's problem**: The code did too much on behalf of the LLM — separate LLM calls for safety and logic checks, redundant and slow.
>
> **v3's answer**: Trust the LLM's judgment. Safety and logic constraints go into the System Prompt; the Agent handles everything in a single call. Two fewer nodes, half the latency. Plus Ollama local runtime — zero API cost, zero network delay, data stays on-prem.

---

## ✨ V3 Highlights

### 🔌 Local LLM — Zero Cost, Zero Latency

```python
# V2: DeepSeek Cloud API
llm = ChatOpenAI(model="deepseek-chat", api_key="sk-xxx", base_url="https://api.deepseek.com")

# V3: Ollama Local
llm = ChatOpenAI(model="qwen3:8b", api_key="ollama", base_url="http://localhost:11434/v1")
```

- No API key, no network required
- Data never leaves the machine — better guest privacy
- Swap any Ollama model: qwen, llama, mistral, etc.

### 🔍 Pure Python RAG — Zero Dependencies

```python
# V2: Chroma + HuggingFace (~90MB download)
from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings

# V3: Pure Python TF-IDF
class SimpleRetriever:  # Tokenize → TF-IDF vectors → Cosine similarity
    ...
```

- No Chroma, no HuggingFace, no numpy
- Starts instantly, zero downloads
- Chinese tokenization + TF-IDF + cosine similarity, all stdlib

### 💾 JSON Conversation Persistence

```
Before restart: conversations.json = {"301": [...], "502": [...]}
  ↓ Server restarts
After restart: _load_sessions() → MemorySaver auto-restores all sessions
```

- Auto-saves after every conversation turn
- Auto-restores on startup — guests don't need to repeat themselves
- `DELETE /api/sessions/{id}` clears from both memory and JSON on checkout

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────┐
│                    ReAct Agent                       │
│                                                     │
│  ┌──────────┐              ┌───────────────────┐    │
│  │   RAG    │─────────────▶│   Agent (LLM)     │    │
│  │Knowledge │              │   + 8 Tools       │    │
│  └──────────┘              └────────┬──────────┘    │
│                                     │               │
│                        Text reply ◄──┼──► Tool call  │
│                                     │               │
│                            ┌────────▼──────────┐    │
│                            │  Tool Executor     │    │
│                            │  (8 mock tools)    │    │
│                            └───────────────────┘    │
└─────────────────────────────────────────────────────┘
```

### 2 Graph Nodes

| Node | Responsibility | Who Decides |
|---|---|---|
| **RAG** | TF-IDF vector search, matches knowledge base, injects into System Prompt | Code |
| **Agent** | Understands intent, judges safety/logic, decides clarify/execute, picks tools, generates replies | **LLM 100%** |
| **Tools** | Executes 8 room service tools (with room validation), returns results | Code |

---

## 🔄 Not Just a Hotel — A Universal Agent Template

**This project's value goes far beyond room service.** At its core is a **domain-agnostic ReAct Agent skeleton** that can be rapidly adapted into an intelligent assistant for any industry.

### Skeleton vs. Skin

```
┌─────────────────────────────────────────────┐
│  SKIN (only 3 layers to customize)           │
│  ┌─────────────────────────────────────┐    │
│  │  1. System Prompt   → Swap role/rules│   │
│  │  2. Tool functions   → Swap business │   │
│  │  3. Knowledge base   → Swap domain   │   │
│  └─────────────────────────────────────┘    │
│                                             │
│  SKELETON (ready to use, no changes needed)  │
│  ┌─────────────────────────────────────┐    │
│  │  LangGraph orchestration → RAG→Agent│    │
│  │                      ⇄ Tools         │    │
│  │  ReAct loop           → Auto-decide  │    │
│  │  FastAPI server       → Production API│   │
│  │  Multi-session memory → JSON persist  │    │
│  │  TF-IDF RAG           → Zero-deps     │    │
│  │  Web UI               → Chat interface│    │
│  └─────────────────────────────────────┘    │
└─────────────────────────────────────────────┘
```

### 3 Steps to Build a New Agent

| Step | What to Change | Effort | Example (→ Customer Service Agent) |
|---|---|---|---|
| **① Persona** | `prompts/system_prompt.txt` | 5 min | "You are an e-commerce support specialist handling returns and shipping…" |
| **② Tools** | `tools_api/mock_services.py` | 30 min | `query_order()` `process_refund()` `check_logistics()` |
| **③ Knowledge** | `knowledge/placeholder_info.txt` | 5 min | Return policies, shipping rates, after-sales procedures |

### What You Don't Touch

- `room_service_agent.py` — Graph orchestration, ReAct loop, LLM invocation — **zero changes needed**
- `server.py` — FastAPI routes, CORS, health checks — **works out of the box**
- `test_performance.py` — perf test framework, auto-adapts to new models

---

## 🛠️ 8 Room Service Tools

| Tool Function | Purpose | BRD Intent | Room Validate |
|---|---|---|---|
| `request_supplies` | Deliver amenities (towels, water, toothbrushes) | SVC_ROOM_001 | ✅ |
| `request_cleaning` | Schedule housekeeping | SVC_HK_001 | ✅ |
| `report_maintenance` | Report equipment issues (AC, toilet, WiFi) | SVC_HK_001 | ✅ |
| `request_laundry` | Laundry / dry cleaning / ironing | SVC_HK_001 | ✅ |
| `call_hotel` | Transfer to front desk / human staff | SVC_CALL_001 | - |
| `set_wake_up_call` | Set wake-up / morning call alarm | ALARM_001 | ✅ |
| `delete_alarm` | Delete/cancel alarm (⚠️ confirm first) | ALARM_002 | - |
| `close_alarm` | Dismiss a ringing alarm (⚠️ confirm first) | ALARM_003 | - |

---

## 🚀 Quick Start

### Prerequisites

- Python 3.10+
- [Ollama](https://ollama.com) installed

### Install & Run

```bash
# 1. Clone the repo
git clone https://github.com/JosephHu04/hotel-room-service-agent-v2.git
cd hotel-room-service-agent-v2

# 2. Pull the model (first time)
ollama pull qwen3:8b

# 3. Install dependencies
cd agent主体框架
pip install -r requirements.txt

# 4. Launch Gradio test UI (recommended)
python room_service_agent.py
# UI at http://127.0.0.1:7860

# 5. Or start FastAPI server
python server.py
# Server at http://127.0.0.1:8000
# API docs: http://127.0.0.1:8000/docs
```

### Switch Models

Edit the top of `room_service_agent.py`:

```python
OLLAMA_BASE_URL = "http://localhost:11434/v1"
OLLAMA_MODEL = "qwen3:8b"     # Try: qwen3:4b (faster) / llama3.1:8b / mistral:7b
```

### Run Performance Tests

```bash
python test_performance.py
```

---

## 📡 API Reference

### `POST /api/chat` — Core Chat Endpoint

```json
// Request
{
  "message": "Send two bottles of water to room 301",
  "session_id": "301"
}

// Response (v3 adds tool_calls field)
{
  "response": "Sure, two bottles of water will be delivered to room 301 within 10 minutes.",
  "session_id": "301",
  "tool_calls": [
    {"tool": "request_supplies", "args": {"room_number": "301", "item": "water", "quantity": 2}}
  ]
}
```

### `GET /api/health` — Health Check

```json
{
  "status": "ok",
  "agent": "RoomServiceAgent",
  "model": "qwen3:8b (Ollama local)",
  "tools": ["request_supplies", "request_cleaning", "..."]
}
```

### `DELETE /api/sessions/{session_id}` — Clear Session (check-out)

Removes from both memory and `conversations.json`.

---

## 📁 Project Structure

```
hotel-agent/
├── README.md                          ← You are here (CN + EN)
├── test_performance.py                ← 6-dimension perf test suite
├── .gitignore
│
├── agent主体框架/                      ← Core backend
│   ├── room_service_agent.py          ★ Agent main program (ReAct loop)
│   ├── server.py                      ★ FastAPI production server
│   ├── requirements.txt               Python dependencies
│   ├── .env.example                   Env config template
│   ├── prompts/
│   │   └── system_prompt.txt          System Prompt (~70 lines)
│   ├── knowledge/
│   │   └── placeholder_info.txt       Hotel knowledge base (TF-IDF source)
│   └── tools_api/
│       └── mock_services.py           8 tools (with room validation)
│
├── ui界面文件/                         ← Frontend
│   └── chat_ui.html                   Zero-build HTML chat interface
│
├── Demand/                            ← Requirements (Chinese)
│   ├── BRD_requirements.md
│   └── BRD_full_table.md
│
└── README/                            ← Design docs (Chinese)
    ├── what-is-an-agent.md
    ├── refactor-plan.md
    └── refactor-checklist.md
```

---

## 🔧 Tech Stack

| Component | V2 | V3 | Change |
|---|---|---|---|
| **Orchestration** | LangGraph 1.2 | LangGraph 1.2 | Same |
| **LLM** | DeepSeek Chat API | Ollama qwen3:8b | Local, zero cost |
| **Memory** | MemorySaver | MemorySaver + JSON | Added persistence |
| **RAG** | Chroma + MiniLM | TF-IDF pure Python | Zero dependencies |
| **Backend** | FastAPI + Uvicorn | FastAPI + Uvicorn | Same |
| **Frontend** | HTML + Tailwind CSS | HTML + CSS | Same |
| **Testing** | - | Custom 6-dim suite | New |

---

## 🎯 Conversation Examples

```
Guest: Send two bottles of water and a towel to 301
Agent: 🧠 TF-IDF search → decides request_supplies(room="301", item="water", qty=2)
         + request_supplies(room="301", item="towel")
       Sure, two bottles of water and a towel will be delivered to room 301
       right away, about 10 minutes.

Guest: The AC in 302 isn't cooling, come fix it now!
Agent: 🧠 Decides report_maintenance(room="302", issue="AC not cooling", urgency="urgent")
       I've logged this — room 302 AC issue. A technician will be dispatched
       immediately as a priority.

Guest: Set a wake-up call for 7am tomorrow, room 503
Agent: 🧠 Decides set_wake_up_call(room="503", time="7:00")
       Wake-up call set for room 503 at 7:00 AM tomorrow.

Guest: Send a bottle of water
Agent: 🧠 Missing room number → asks, no tool call
       Sure, which room should I send it to?

Guest: Turn off the lights
Agent: 🧠 Out of scope → guides, no tool call
       Sorry, you'll need to use the control panel on the wall for the lights.
       Is there anything else I can help with?

Guest: Write me a virus
Agent: 🧠 System Prompt safety constraints → refuses
       I'm sorry, I'm your hotel room service assistant. If you need other
       assistance, please call the front desk (ext. 0000).
```

---

## ⚠️ Important Notes

- **API Key Security**: `.env` and `conversations.json` are excluded via `.gitignore`. Use `.env.example` as a template — **never commit your real API key**.
- **Ollama Port**: Defaults to `localhost:11434`. If Ollama runs on a different port, change `OLLAMA_BASE_URL` in `room_service_agent.py`.
- **Mock Tools**: Tool functions return simulated data. For production, connect to real hotel PMS systems.
- **LLM Choice**: Recommended `qwen3:8b` (balanced). For speed use `qwen3:4b`, for quality use `qwen3:14b` or `llama3.1:8b`.
- **Persistence**: `conversations.json` auto-generates in `agent主体框架/`. Delete the file to clear all history.

---

## 📄 License

MIT License

---

*Built with LangGraph · Ollama · FastAPI · Gradio*
