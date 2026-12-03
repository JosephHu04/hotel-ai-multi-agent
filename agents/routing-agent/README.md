# 🧭 Router Agent — 多智能体路由调度中枢

> **开发者**: JosephHu04  
> **端口**: 8080  
> **启动**: `python router_server.py`

---

## 架构位置

Router 是整个酒店 AI 系统的**调度中枢**，位于语音 Agent 和 4 个专业 Agent 之间：

```
客人说话 → 语音 Agent (ASR) → Router Agent → 客房/点餐/控制/礼宾 → Router (融合) → 语音 Agent (TTS) → 客人听到
```

## 流水线架构（v3 双语感知）

```
START → lang_detect → intent_classify ─┬→ dispatch ─┬→ direct_reply → END
                                       │             │
                 (RAG → decompose ─────┘)            └→ fuse → END

单意图直发:  lang_detect → intent_classify → dispatch → direct_reply → END   (零 LLM)
多意图流水线: lang_detect → intent_classify → RAG → decompose → dispatch → fuse → END
```

## 核心节点

| 节点 | 功能 | 实现 | 耗时 |
|------|------|------|------|
| `lang_detect` | 检测用户语言（中/英） | 正则 CJK 匹配 | <1ms |
| `intent_classify` | 意图快速分类 | 自研 TF-IDF 余弦相似度 | <10ms |
| `RAG` | 检索酒店全服务知识 | TF-IDF 向量检索，纯 Python | ~5ms |
| `decompose` | LLM 拆解多意图 | Qwen35-4B，中英 prompt 自适应 | ~0.3s |
| `dispatch` | 并行 HTTP 调用 Agent | ThreadPoolExecutor | max(各Agent) |
| `fuse` | LLM 融合多回复 | 单 Agent 跳过（~2s 节省） | ~0.2s |

## 关键优化

- **单意图快车道**：TF-IDF 高置信单意图直接转发，零 LLM 调用
- **回话检测**：短回复（房间号/确认词）自动沿用上轮 Agent
- **路由兜底**：硬规则代码层防止 prompt 失效导致的错误路由
- **同 Agent 合并**：多任务发往同一 Agent 自动合并
- **中英双语**：全链路自适应切换

## API

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/chat` | POST | 核心对话接口 |
| `/api/health` | GET | 健康检查 + 子 Agent 连通性 |
| `/api/agents` | GET | Agent 注册列表 |
| `/api/monitor/logs` | GET | 最近 500 条调用记录 |
| `/api/sessions/{id}` | DELETE | 清除会话 |
| `/voice/api/asr` | POST | ASR 代理 |
| `/voice/api/tts` | POST | TTS 代理 |
| `/` | GET | 总控聊天面板 |
| `/monitor` | GET | 监控面板 |
| `/test` | GET | 连通测试页 |

## 目录结构

```
agents/routing-agent/
├── router_server.py              # FastAPI 服务器
├── router_agent.py               # LangGraph 流水线核心
├── 路由agent聊天面板.html         # 总控聊天 UI
├── README.md                     # 本文件
├── prompts/
│   ├── system_prompt.txt         # System Prompt（中文）
│   └── system_prompt_en.txt      # System Prompt（英文）
└── knowledge/
    ├── hotel_services.txt        # 酒店全服务知识库（中文）
    └── hotel_services_en.txt     # 酒店全服务知识库（英文）
```

## Agent 注册表

新增 Agent 只需在 `DEFAULT_AGENTS` 列表中加一项：

```python
AgentConfig(
    name="your_agent",
    display_name="你的Agent",
    endpoint="http://127.0.0.1:8xxx/api/chat",
    health_endpoint="http://127.0.0.1:8xxx/api/health",
    description="职责描述（给 LLM 看）",
    description_en="English description",
    response_field="response",  # 或 "reply"
    auth_header="",             # 鉴权 Header，如 "Bearer xxx"
)
```

## 子 Agent 接口规范

Router 通过 HTTP POST 调用每个专业 Agent：

```json
// 请求 → POST /api/chat
{ "message": "送毛巾到301", "session_id": "router_xxx_room_service" }

// 响应 ←
{ "response": "好的，毛巾马上送到301。", "tool_calls": [...] }
```

## 依赖

- `langgraph` / `langchain-openai` / `langchain-core`
- Python 标准库（`urllib`、`concurrent.futures`、`json`、`re`）
- 零额外第三方依赖

## 本地测试

```bash
cd agents/routing-agent
python router_agent.py
# 启动 Gradio 测试界面 → http://127.0.0.1:7860
# 可不依赖任何子 Agent 在线，测试分解 + 融合逻辑
```
