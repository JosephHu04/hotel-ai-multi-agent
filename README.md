# 🏨 Hotel AI Assistant — Multi-Agent Collaboration System

> **酒店智能助手 — 多 Agent 协作系统**  
> A production-grade AI concierge system for five-star hotels.  
> Guests speak naturally → automatic intent decomposition → parallel agent dispatch → fused natural response.  
> 五星级酒店客房 AI 系统，客人自然语言一句话 → 自动拆解、并行分发、融合回复。

> 🔗 **姊妹项目 / Sibling project**：本仓 `agents/service-agent/` 源自 [hotel-room-service-agent](https://github.com/JosephHu04/hotel-room-service-agent) —— 那是一个单 Agent 版的完整演进史（v1 基础框架 → v2 云端 → v3 本地化，5 个版本留档）；本仓是它扩展成 6 Agent 协作系统后的团队版本。

[![Python](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://python.org)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph-0.2+-orange.svg)](https://langchain.com/langgraph)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/JosephHu04/hotel-ai-multi-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/JosephHu04/hotel-ai-multi-agent/actions/workflows/ci.yml)

---

## 📖 Table of Contents | 目录

- [Overview | 项目简介](#-overview--项目简介)
- [Team | 团队分工](#-team--团队分工)
- [Architecture | 系统架构](#-architecture--系统架构)
- [Project Structure | 项目结构](#-project-structure--项目结构)
- [Quick Start | 快速开始](#-quick-start--快速开始)
- [Installation & Deployment | 安装部署教程](#-installation--deployment-教程)
- [API Reference | API 文档](#-api-reference--api-文档)
- [Tech Stack | 技术栈](#-tech-stack--技术栈)
- [Who is this for | 谁适合参考](#-who-is-this-for--谁适合参考)
- [What you can learn | 你能学到什么](#-what-you-can-learn--你能学到什么)
- [Key Design Decisions | 关键设计决策](#-key-design-decisions--关键设计决策)
- [How to extend | 如何扩展](#-how-to-extend--如何扩展)
- [FAQ | 常见问题](#-faq--常见问题)

---

## 📋 Overview | 项目简介

**Hotel AI Assistant** is a multi-agent AI system designed for luxury hotel rooms. When a guest speaks naturally in Chinese or English, the system automatically:

1. 🎤 **Converts speech to text** (ASR)
2. 🧭 **Classifies intent** and decomposes multi-intent requests (Router)
3. 🔀 **Dispatches tasks in parallel** to specialized agents
4. 🔗 **Fuses responses** into one natural, conversational reply
5. 🔊 **Converts text back to speech** (TTS)

**Example | 示例：** Guest says _"Turn off the lights and bring towels to room 301"_ → System automatically identifies two independent tasks, calls Device Agent + Room Service Agent in parallel, and fuses the replies into: _"The lights are off, and towels will be delivered to room 301 shortly."_

> 🏆 This is our team's **first complete production project** — from requirements analysis and architecture design to coding, integration, and delivery.

### What can guests do? | 客人可以做什么？

| Category | Examples |
|----------|----------|
| 🛏️ **Room Service** | Request supplies, housekeeping, maintenance, laundry, wake-up calls, front desk |
| 🍽️ **Food Ordering** | Browse menu, search dishes, add to cart, place orders, meal combos |
| 🔌 **Device Control** | Lights, AC, curtains, speakers, scene modes (sleep/movie/reading…) |
| 🛎️ **Concierge** | Hotel facilities, local recommendations, transportation, weather, policies |
| 🌐 **Bilingual** | Chinese & English — auto-detected, seamlessly switched |

---

## 👥 Team | 团队分工

| Member | Module | Description |
|--------|--------|-------------|
| **JosephHu04** | 🧭 Router Agent + 🛏️ Service Agent | **Routing hub**: intent classification, multi-intent decomposition, parallel dispatch, response fusion; **Room service**: ReAct Agent with 8 tools |
| **Team Member A** | 🍽️ Food Agent | Food ordering: menu browsing, cart management, multi-dish ordering, meal combos |
| **Team Member B** | 🎤 ASR/TTS Agent | Voice services: FunASR speech-to-text + CosyVoice text-to-speech, bilingual |
| **Team Member C** | 🔌 Device Agent | Device control: lights, AC, curtains, speakers, scene modes (TypeScript + LangGraph.js) |
| **BocrieM11** | 🛎️ Query Agent | Hotel concierge: facilities FAQ, recommendations, transport, weather (Node.js + LangGraph.js) |

### Contribution Breakdown | 模块贡献明细

```
🧭 Router Agent        — JosephHu04    (~1,200 lines Python)   Central dispatch hub
🛏️ Service Agent       — JosephHu04    (~800 lines Python)     Room service ReAct Agent
🍽️ Food Agent          — Team Member A (~900 lines Python)     Food ordering Agent
🎤 ASR/TTS Agent       — Team Member B (~600 lines Python)     Speech recognition & synthesis
🔌 Device Agent        — Team Member C (~1,200 lines TypeScript) Smart device control
🛎️ Query Agent         — Team Member D (~1,500 lines JavaScript) Concierge Agent
```

---

## 🎯 Who is this for | 谁适合参考

This project is valuable for **at least 6 different audiences**:

| Audience | What they can get from this project |
|----------|-------------------------------------|
| 🏨 **Hotel / Hospitality Tech Developers** | Complete reference architecture for hotel room AI systems — multi-agent collaboration, voice pipeline, service orchestration |
| 🤖 **AI Agent / LangGraph Learners** | Production-ready StateGraph patterns: ReAct loop (Agent ⇄ Tools), conditional routing pipeline, TF-IDF RAG without external vector DB |
| 🎤 **Voice Assistant Builders** | Full ASR→Router→Agents→TTS pipeline design; streaming TTS proxy pattern; bilingual voice interaction reference |
| 🏠 **Smart Home / IoT Developers** | Natural language device control via LangGraph; scene mode orchestration; device state management patterns |
| 🎓 **Students (Capstone / Thesis / Hackathon)** | Complete 6-agent collaborative system template; multi-language (Python+TS+JS) project structure; team collaboration model |
| 🚀 **Hospitality Startup Teams** | Production-ready MVP reference; modular agent architecture that can be adapted to different hotel brands and use cases |

> 💡 **Why this project matters**: Most AI agent tutorials show single-agent demos. This project demonstrates a **real multi-agent system** with 5 independent services communicating via HTTP, handling complex scenarios like "turn off the lights and bring towels to room 301" — something you'd actually deploy in a hotel.

---

## 🏗️ Architecture | 系统架构

```
                         👤 Guest speaks in room
                             │
                  ┌──────────▼──────────┐
                  │  🎤 Voice Agent :9000 │  Team Member B
                  │  ASR Speech→Text      │
                  │  TTS Text→Speech      │
                  └──────────┬──────────┘
                             │ text
                  ┌──────────▼──────────┐
                  │  🧭 Router Agent     │  JosephHu04
                  │  :8080               │
                  │                      │
                  │  ① Language Detect   │  <1ms, regex
                  │  ② Intent Classify   │  <10ms, TF-IDF
                  │  ③ Decompose (LLM)   │  ~0.3s
                  │  ④ Parallel Dispatch  │  ThreadPool
                  │  ⑤ Response Fusion   │  ~0.2s
                  └──┬───┬───┬───┬──────┘
                     │   │   │   │
        ┌────────────┼───┼───┼───┼────────────┐
        ▼            ▼   ▼   ▼   ▼            │
  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────┴────┐
  │ 🛏️ Room  │ │ 🍽️ Food  │ │ 🔌 Device│ │ 🛎️ Concierge│
  │ :8000    │ │ :8011    │ │ :8100    │ │ :3009      │
  │JosephHu04│ │Member A  │ │Member C  │ │Member D    │
  └──────────┘ └──────────┘ └──────────┘ └───────────┘
```

### Data Flow | 数据流（一次完整对话）

```
 1. Guest: "Turn off the lights and bring towels to room 301"
         │
 2.      ▼  Voice Agent (ASR) → text
         │
 3.      ▼  Router: Language detection → "en"
         │
 4.      ▼  Router: Intent classification (TF-IDF)
         │     Multi-intent detected → full pipeline
         │
 5.      ▼  Router: Decompose (LLM) → JSON
         │     [
         │       {"target_agent":"smart_control","task":"turn off lights"},
         │       {"target_agent":"room_service","task":"bring towels to room 301"}
         │     ]
         │
 6.      ▼  Router: Parallel dispatch (HTTP)
         │     ├── POST :8100 → "Lights turned off"
         │     └── POST :8000 → "Towels on the way to 301"
         │     ⏱️ max(0.2s, 0.3s) ≈ 0.3s
         │
 7.      ▼  Router: Response fusion (LLM)
         │     "The lights are off, and towels will be delivered to room 301 shortly."
         │
 8.      ▼  Voice Agent (TTS) → speech playback
```

### Latency Budget | 端到端耗时

| Step | Time |
|------|------|
| ASR speech→text | ~0.5s |
| Language detection | <1ms |
| Intent classification (TF-IDF) | <10ms |
| Decompose (LLM) | ~0.3s |
| Parallel dispatch (HTTP) | max(agent time) ≈ 0.2–1.8s |
| Response fusion (LLM) | ~0.2s |
| TTS text→speech | ~0.5s |
| **Total** | **≈ 1.7 – 3.3s** |

---

## 🧠 Key Design Decisions | 关键设计决策

> Why we built it this way — architectural rationale for those who want to understand the thinking behind the code.

### 1. Why TF-IDF instead of embedding-based intent classification?

| Approach | Latency | Dependencies | Accuracy |
|----------|---------|-------------|----------|
| Embedding (bge-m3) | ~200ms | PyTorch, HuggingFace | ~95% |
| **Our TF-IDF** | **<10ms** | Pure Python stdlib | ~92% |

**Decision**: TF-IDF for the fast path. 10ms vs 200ms matters when the total latency budget is 3s. The 3% accuracy gap is covered by the LLM decompose fallback for low-confidence cases.

### 2. Why LangGraph instead of raw LLM tool-calling?

LangGraph's `StateGraph` gives us:
- **Observability**: Every node transition is traceable
- **Conditional edges**: Single-intent fast track vs. full pipeline — same graph, different paths
- **Checkpointing**: `MemorySaver` gives us conversation memory for free
- **Multi-language**: Same graph, different prompts per `language` state field

### 3. Why HTTP between agents instead of a message queue?

For a system of this scale (5 agents, <10 QPS), direct HTTP is simpler:
- Zero additional infrastructure (no RabbitMQ/Kafka/Redis)
- Synchronous request-response matches the voice interaction paradigm
- `ThreadPoolExecutor` gives us parallel dispatch without async complexity
- Easy to debug with `curl` and browser dev tools

> For production at scale (>100 QPS), we'd add Redis pub/sub or gRPC streaming.

### 4. Why 3 different languages (Python + TypeScript + JavaScript)?

This reflects real-world team constraints — each team member used their strongest language. The Router's HTTP-based agent registry means any language can join as long as it exposes a `/api/chat` endpoint.

### 5. Why the "single-intent fast track"?

Our profiling showed that ~60% of guest requests are single-intent ("bring water to 301"). The fast track skips RAG + decompose + fuse (3 LLM calls → 0 LLM calls), saving ~2s and ~2000 tokens per request.

### 6. Route fallback rules — defense in depth

The Router has **two layers of routing**:
- **Layer 1 (LLM)**: Prompt-based routing in `decompose_node` — handles 92%+ of cases
- **Layer 2 (Code)**: Hard regex rules in `_validate_and_correct_routing` — catches critical failures like "fix AC" being routed to device control instead of room service

> This is a practical application of the "defense in depth" principle for LLM systems.

---

## 📁 Project Structure | 项目结构

```
hotel agent/
│
├── README.md                            # 📖 This file — project overview
├── .env.example                         # 🔧 Environment variables template
├── .gitignore                           # 🙈 Git ignore rules
│
├── docs/demand/                         # 📋 Requirements documents
│   └── BRD全表.md                     # Business Requirements Document (NLU post-processing spec + FoodAgent menu design)
│                                      #   → A generic architecture reference, NOT company-confidential
│                                      #   → 通用架构设计文档，非公司机密，可放心参考
│
├── agents/routing-agent/                # 🧭 Router — JosephHu04
│   ├── router_server.py               #   FastAPI server (:8080)
│   ├── router_agent.py                #   LangGraph pipeline core
│   ├── 路由agent聊天面板.html          #   Main chat panel UI
│   ├── README.md
│   ├── prompts/                       #   System prompts (zh + en)
│   └── knowledge/                     #   Hotel knowledge base (zh + en)
│
├── agents/service-agent/                # 🛏️ Room Service — JosephHu04
│   ├── server.py                      #   FastAPI server (:8000)
│   ├── room_service_agent.py          #   LangGraph ReAct loop
│   ├── requirements.txt               #   Python dependencies
│   ├── .env.example
│   ├── tools_api/mock_services.py     #   8 tool functions
│   ├── prompts/                       #   System prompts (zh + en)
│   └── knowledge/                     #   Hotel knowledge base (zh + en)
│
├── agents/food-agent/                   # 🍽️ Food Ordering — Team Member A
│   ├── server.py                      #   FastAPI HTTP server (:8011)
│   ├── main.py                        #   CLI interactive entry
│   ├── agent.py / menu.py / cart.py   #   Core logic
│   ├── tools.py / prompt.py           #   Tools & prompts
│   ├── requirements.txt
│   └── data/menu.json                 #   Menu database
│
├── services/asr-tts/                    # 🎤 Voice Service — Team Member B
│   ├── requirements.txt
│   ├── .env.example
│   ├── 部署说明.md                     #   Deployment guide (Chinese)
│   └── voice_service/
│       ├── main.py                    #   FastAPI server (:9000)
│       ├── config.py / schemas.py     #   Config & data models
│       ├── language.py                #   Language detection
│       └── services/asr.py tts.py     #   FunASR + CosyVoice
│
├── agents/device-agent/                 # 🔌 Device Control — Team Member C
│   ├── README.md / Agent功能手册.md
│   ├── package.json / tsconfig.json
│   ├── .env.example
│   ├── public/                        #   Web control panel
│   └── src/
│       ├── server.ts                  #   HTTP server (:8100)
│       └── agent/                     #   LangGraph agent core
│
└── agents/query-agent/                  # 🛎️ Concierge — Team Member D
    └── hotel-concierge-deploy/
        ├── README.md / DEPLOY.md / VERSION.md
        ├── package.json
        ├── engine/
        │   ├── api-server.js          #   HTTP API server (:3009)
        │   ├── agent-langgraph.js     #   LangGraph state graph
        │   ├── agent-toolcall.js      #   Tool-call engine
        │   ├── agent-unified.js       #   Unified engine
        │   └── engines/               #   Sub-engines
        ├── kb/                        #   Knowledge base (6 files)
        └── docs/                      #   Project documentation
```

---

## 🚀 Quick Start | 快速开始

> **5 minutes to get the core system running | 5 分钟跑通核心系统**

### Prerequisites | 环境要求

| Component | Requirement |
|-----------|-------------|
| Python | 3.10+ |
| Node.js | 18+ (for Device Agent & Concierge Agent) |
| LLM Server | vLLM with Qwen35-4B (or Ollama with qwen3:4b-instruct) |

### Step 1: Clone & Configure | 克隆并配置

```bash
# Clone the repository
git clone https://github.com/<your-username>/hotel-agent.git
cd "hotel agent"

# Create your environment file
cp .env.example .env
# Edit .env — set your LLM server address and agent endpoints
```

### Step 2: Install Dependencies | 安装依赖

```bash
# Python dependencies (Router + Service + Food + ASR agents)
pip install -r "agents/service-agent/requirements.txt"

# Node.js dependencies (Device Agent — TypeScript)
(cd agents/device-agent && npm install)

# Concierge Agent requires NO npm install (pure Node.js built-in modules)
```

### Step 3: Start the Agents | 启动各 Agent

Open **6 terminal windows** and start each agent:

```bash
# Terminal 1 — Room Service Agent (:8000)
cd agents/service-agent
python server.py

# Terminal 2 — Router Agent (:8080)
cd agents/routing-agent
python router_server.py

# Terminal 3 — Food Agent (:8011) — Optional for core flow
cd agents/food-agent
python server.py --port 8011

# Terminal 4 — Device Agent (:8100) — Optional for core flow
cd agents/device-agent
npm start

# Terminal 5 — Concierge Agent (:3009) — Optional for core flow
cd "agents/query-agent/hotel-concierge-deploy/engine"
node api-server.js

# Terminal 6 — Voice Agent (:9000) — Optional for core flow
cd "services/asr-tts/voice_service"
python main.py
```

> **Minimal setup**: Only Terminals 1 & 2 are required. The Router will detect which agents are online and route accordingly.

### Step 4: Verify | 验证

```bash
# Check Router health (includes all sub-agent status)
curl http://localhost:8080/api/health

# Check Room Service health
curl http://localhost:8000/api/health

# Test a conversation
curl -X POST http://localhost:8080/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message":"Bring two bottles of water to room 301","session_id":"test"}'

# Open the chat panel in browser
# http://localhost:8080
```

---

## 📚 Installation & Deployment Tutorial | 安装部署教程

### A. LLM Server Setup | 大模型服务器配置

The system requires an OpenAI-compatible LLM API. You have two options:

#### Option 1: vLLM (Recommended for production)

```bash
# Install vLLM on a GPU server
pip install vllm

# Start the vLLM server with Qwen35-4B
python -m vllm.entrypoints.openai.api_server \
  --model Qwen/Qwen3-4B \
  --port 8013 \
  --host 0.0.0.0
```

Then set in `.env`:
```bash
VLLM_BASE_URL=http://<your-vllm-server-ip>:8013/v1
VLLM_MODEL=qwen35-4b
```

#### Option 2: Ollama (For local development)

```bash
# Install Ollama
curl -fsSL https://ollama.com/install.sh | sh   # Linux/macOS
# or download from https://ollama.com for Windows

# Pull the model
ollama pull qwen3:4b-instruct

# Ollama runs on localhost:11434 by default
```

Then set in `.env`:
```bash
VLLM_BASE_URL=http://localhost:11434/v1
VLLM_MODEL=qwen3:4b-instruct
```

### B. Python Agent Setup | Python Agent 安装

```bash
# Create virtual environment (recommended)
python -m venv venv
source venv/bin/activate   # Linux/macOS
# venv\Scripts\activate    # Windows

# Install Python dependencies
pip install -r "agents/service-agent/requirements.txt"

# This installs:
#   - langgraph, langchain-openai, langchain-core
#   - fastapi, uvicorn, httpx, pydantic
#   - gradio (for testing)
```

### C. Node.js Agent Setup | Node.js Agent 安装

```bash
# Device Agent (TypeScript)
cd agents/device-agent
npm install          # Install TypeScript dependencies
npm run build        # Compile TypeScript → JavaScript
cd ..

# Concierge Agent (JavaScript)
# No npm install needed! Uses only Node.js built-in modules.
cd "agents/query-agent/hotel-concierge-deploy/engine"
node api-server.js   # Starts immediately
```

### D. Production Deployment (PM2) | 生产环境部署

For production, use **PM2** to manage the Node.js agents:

```bash
npm install -g pm2

# Deploy Concierge Agent
cd "agents/query-agent/hotel-concierge-deploy/engine"
pm2 start ecosystem.config.js
pm2 save
pm2 startup   # Auto-start on boot
```

For Python agents, use **systemd** or **supervisor**:

```bash
# Example systemd service for Router Agent
sudo cat > /etc/systemd/system/hotel-router.service << 'EOF'
[Unit]
Description=Hotel Router Agent
After=network.target

[Service]
Type=simple
User=hotel
WorkingDirectory=/opt/hotel-agent/agents/routing-agent
ExecStart=/opt/hotel-agent/venv/bin/python router_server.py
Restart=always

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl enable hotel-router
sudo systemctl start hotel-router
```

### E. Network Configuration | 网络配置

All agents communicate via HTTP on localhost by default. For distributed deployment:

1. Set each agent's IP in `.env`
2. Ensure firewalls allow the configured ports
3. Use the `CONCIERGE_AUTH` environment variable to set a shared Bearer token for the Concierge Agent
4. All other agents are unauthenticated by default (intended for internal network)

```bash
# Example .env for distributed deployment
ROOM_SERVICE_ENDPOINT=http://192.168.1.10:8000/api/chat
FOOD_ORDER_ENDPOINT=http://192.168.1.11:8011/api/chat
SMART_CONTROL_ENDPOINT=http://192.168.1.12:8100/api/device-control
CONCIERGE_ENDPOINT=http://192.168.1.13:3009/engine/chat
VOICE_AGENT_BASE=http://192.168.1.14:9000
```

### F. Troubleshooting | 故障排查

| Problem | Solution |
|---------|----------|
| Router can't connect to LLM | Check `VLLM_BASE_URL` in `.env`; verify with `curl $VLLM_BASE_URL/models` |
| Agent shows offline | Check the agent is running; verify endpoint URL in `.env` |
| 401 Unauthorized (Concierge) | Set matching `CONCIERGE_AUTH` in `.env` and `API_TOKENS` on Concierge Agent |
| Port already in use | Change `ROUTER_PORT` or agent-specific ports in `.env` |
| Chinese characters garbled | Set terminal encoding to UTF-8: `chcp 65001` (Windows) |

---

## 🔌 API Reference | API 文档

### Router Agent (:8080) — Main entry point

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/chat` | **Core chat API** — accepts guest message, returns fused response |
| `GET` | `/api/health` | Health check + sub-agent connectivity status |
| `GET` | `/api/agents` | List all registered agents |
| `GET` | `/api/monitor/logs` | Recent 500 call records |
| `DELETE` | `/api/sessions/{id}` | Clear session history |
| `POST` | `/voice/api/asr` | ASR proxy → Voice Agent |
| `POST` | `/voice/api/tts` | TTS proxy → Voice Agent |
| `GET` | `/` | Main chat panel (Web UI) |

#### Chat Request Format

```json
POST /api/chat
Content-Type: application/json

{
  "message": "Turn off the lights and bring towels to room 301",
  "session_id": "room_301",
  "room_id": "301"
}
```

#### Chat Response Format

```json
{
  "response": "The lights are off, and towels will be delivered to room 301 shortly.",
  "session_id": "room_301",
  "subtask_count": 2,
  "dispatch_results": [
    {
      "agent": "smart_control",
      "display": "智能控制",
      "task": "turn off lights",
      "response": "Lights turned off",
      "success": true,
      "elapsed": 0.35
    },
    {
      "agent": "room_service",
      "display": "客房服务",
      "task": "bring towels to room 301",
      "response": "Towels on the way to room 301",
      "success": true,
      "elapsed": 0.42
    }
  ]
}
```

### Sub-Agent API Standard | 子 Agent 接口规范

All specialized agents implement a `POST /api/chat` (or equivalent) endpoint:

```json
// Request
{ "message": "<guest request>", "session_id": "<session ID>" }

// Response
{ "response": "<agent reply>", "tool_calls": [...] }
```

| Agent | Port | Endpoint | Response Field | Auth |
|-------|------|----------|---------------|------|
| 🛏️ Room Service | 8000 | `POST /api/chat` | `response` | None |
| 🍽️ Food Ordering | 8011 | `POST /api/chat` | `response` | None |
| 🔌 Device Control | 8100 | `POST /api/device-control` | `reply` | None |
| 🛎️ Concierge | 3009 | `POST /engine/chat` | `reply` | Bearer Token |
| 🎤 Voice (ASR) | 9000 | `POST /api/asr` | `text` | None |
| 🎤 Voice (TTS) | 9000 | `POST /api/tts` | `audio_base64` | None |

---

## 🛠️ Tech Stack | 技术栈

| Component | Technology |
|-----------|-----------|
| Agent Framework | LangGraph (StateGraph + ToolNode) |
| LLM Model | Qwen35-4B via vLLM (OpenAI-compatible API) |
| LLM Client | LangChain ChatOpenAI |
| Web Framework (Python) | FastAPI + Uvicorn |
| Web Framework (JS/TS) | Node.js HTTP / Express |
| Intent Classification | Custom TF-IDF cosine similarity (<10ms, zero LLM cost) |
| RAG Retrieval | Custom pure-Python TF-IDF vector retriever |
| Conversation Memory | MemorySaver + JSON file auto-persistence |
| Speech Recognition | FunASR (Alibaba Damo Academy) |
| Speech Synthesis | CosyVoice (Alibaba Tongyi) |
| Frontend | HTML + CSS + JavaScript (inline, no framework) |

---

## 📖 What you can learn | 你能学到什么

This project is a **living textbook** for modern AI application development. Here's what each module teaches:

### 🧭 From the Router Agent (`agents/routing-agent/`)

| Topic | File | What to study |
|-------|------|---------------|
| **LangGraph conditional routing** | `router_agent.py` | How to build graphs where edges depend on state (`route_after_classify`, `should_fuse`) |
| **TF-IDF from scratch** | `router_agent.py` → `IntentRouter` | Build a working vector classifier using only `math` + `re` — understand cosine similarity at the code level |
| **Multi-intent decomposition** | `router_agent.py` → `decompose_node` | How to prompt an LLM to output structured JSON; how to parse and validate LLM outputs |
| **Parallel HTTP dispatch** | `router_agent.py` → `dispatch_node` | `ThreadPoolExecutor` for fan-out; timeout handling; partial failure recovery |
| **Bilingual LLM pipeline** | `router_agent.py` → full graph | How to switch prompts, knowledge bases, and validation rules based on detected language |
| **Defense in depth for LLMs** | `router_agent.py` → `_validate_and_correct_routing` | Regex-based fallback rules to catch LLM routing errors |

### 🛏️ From the Room Service Agent (`agents/service-agent/`)

| Topic | File | What to study |
|-------|------|---------------|
| **ReAct Agent pattern** | `room_service_agent.py` | LangGraph's Agent ⇄ Tools loop — the canonical pattern for tool-using LLM agents |
| **Tool definition & binding** | `tools_api/mock_services.py` | How to define tools with `@tool` decorator; parameter validation; mock service patterns |
| **RAG with TF-IDF** | `room_service_agent.py` → `SimpleRetriever` | Build a pure-Python retriever: tokenization → TF-IDF vectors → cosine similarity → top-k |
| **Conversation persistence** | `room_service_agent.py` → `_load_sessions/_save_sessions` | MemorySaver + JSON file: how to survive server restarts without a database |

### 🔌 From the Device Agent (`agents/device-agent/`)

| Topic | What to study |
|-------|---------------|
| **TypeScript LangGraph.js** | LangGraph in TypeScript — same concepts, different language |
| **IoT device abstraction** | How to model lights, AC, curtains as typed objects with validation |
| **Scene mode orchestration** | Compound actions (e.g., "movie mode": lights→dim, curtains→close, AC→comfort) |

### 🛎️ From the Concierge Agent (`agents/query-agent/`)

| Topic | What to study |
|-------|---------------|
| **Zero-dependency Node.js** | A fully functional LLM agent using only Node.js built-in modules |
| **Keyword RAG with synonyms** | 21-group synonym dictionary + N-gram matching — practical RAG without embeddings |
| **LangGraph.js state machine** | classify → execute → generate three-node architecture in JavaScript |

### 🎤 From the Voice Agent (`services/asr-tts/`)

| Topic | What to study |
|-------|---------------|
| **FunASR integration** | Production ASR with language auto-detection |
| **CosyVoice streaming TTS** | Real-time speech synthesis with speaker voice cloning |
| **Voice pipeline design** | Audio format handling, post-processing, error recovery |

### 🏗️ Architecture-level lessons

| Concept | Where to look |
|---------|--------------|
| **Multi-agent HTTP orchestration** | Router's `dispatch_node` → how 1 master calls 4 workers in parallel |
| **Agent registry pattern** | `DEFAULT_AGENTS` list — adding a new agent is one config entry |
| **Graceful degradation** | Router auto-detects which agents are online; failed agents don't block others |
| **Multi-language project structure** | Python + TypeScript + JavaScript coexisting via HTTP contracts |
| **Team collaboration model** | 5 developers, 6 modules, 1 API contract — how to parallelize AI agent development |

---

## 🔧 How to extend | 如何扩展

> Want to build on top of this project? Here's where to start.

### Easy (1-2 hours)

- **Add a new hotel service** — Add an `AgentConfig` to `DEFAULT_AGENTS` in `router_agent.py`. Implement a `POST /api/chat` endpoint. Done.
- **Customize the menu** — Edit `agents/food-agent/data/menu.json`. The Food Agent reads from it at startup.
- **Add a new language** — Create `system_prompt_ja.txt` + `hotel_services_ja.txt`. Add a regex pattern to `detect_language()`.

### Medium (1-2 days)

- **Add streaming responses** — Replace the request-response HTTP pattern with SSE (Server-Sent Events) so guests see partial replies as they're generated
- **Add a real database** — Replace `MemorySaver` + JSON with PostgreSQL or Redis for production persistence
- **Add monitoring dashboards** — Expose Prometheus metrics from each agent; build Grafana dashboards for latency, error rates, token usage

### Advanced (1-2 weeks)

- **Add multi-turn clarification** — Currently single-turn. Add a clarification node that asks follow-up questions and feeds answers back
- **Add gRPC between agents** — Replace HTTP with gRPC streaming for lower latency and bidirectional communication
- **Add hotel PMS integration** — Connect to a real Property Management System for room status, guest profiles, billing

### Research directions

- **Compare TF-IDF vs embedding RAG** — Swap `SimpleRetriever` with Chroma/FAISS. Measure accuracy vs latency trade-off
- **A/B test fusion strategies** — Compare LLM fusion vs template-based fusion for single-agent responses
- **Multi-tenant hotel support** — One Router serving multiple hotels with different knowledge bases and agent configurations

---

## ❓ FAQ | 常见问题

**Q: Do I need all 6 agents to run the system?**  
A: No. The Router + Room Service Agent is the minimum. Other agents are optional — the Router automatically detects which agents are online.

**Q: Can I use a different LLM model?**  
A: Yes. Any OpenAI-compatible API works. Set `VLLM_BASE_URL` and `VLLM_MODEL` in `.env` to your model.

**Q: How do I add a new agent?**  
A: Add an `AgentConfig` entry in `agents/routing-agent/router_agent.py` → `DEFAULT_AGENTS` list. The Router will automatically include it.

**Q: Is the conversation data private?**  
A: Conversations are stored in `conversations.json` locally. Call `DELETE /api/sessions/{id}` to clear a guest's history upon checkout.

**Q: Does it support languages other than Chinese/English?**  
A: The architecture supports it. Add a language-specific system prompt and knowledge base file, following the `_en.txt` pattern.

**Q: Is the BRD (Business Requirements Document) confidential?**  
A: No. The `docs/demand/BRD全表.md` is a **generic NLU post-processing architecture specification** — it describes a framework for intent/slot/entity normalization, not any specific hotel's trade secrets. The menu prices are example data. It's included here as a reference for how we approached requirements analysis.

---

## 📝 Development Log | 开发日志

| Version | Date | Milestone |
|---------|------|-----------|
| v1.0 | 2026-06 Early | Room Service Agent + Router core framework |
| v2.0 | 2026-06 Mid | TF-IDF intent classification, RAG retrieval, JSON persistence |
| v3.0 | 2026-06 Late | Bilingual perception, single-intent fast track, follow-up detection, routing fallback |
| v4.0 | 2026-06 Final | All 6 agents integrated, final delivery version |

---

> 📮 **Questions?** Contact the project team. This is our **first production project** — thank you to every team member for your hard work! 🎉  
> 这是我们团队的**第一个完整交付项目**，感谢每一位组员的辛勤付出！

---

<p align="center">
  <sub>Built with ❤️ by JosephHu04 & Team | 2026</sub>
</p>
