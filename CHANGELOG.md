# 📋 Changelog

---

## 🏨 v3.0.0 — 本地化 + 精简架构 (2025-06-16)

### 🎯 总览

v3 是一次**架构精简 + 本地化部署**的重大升级。核心思路：**信任 LLM 的判断力，去掉冗余节点；拥抱本地 Ollama，零成本运行。**

| 指标 | v2 | v3 | 变化 |
|------|----|----|------|
| 图节点数 | 4 | 2 | **-50%** |
| State 字段 | 5 | 2 | **-60%** |
| LLM 调用/请求 | 2-3 次 | 1 次 | **延迟减半** |
| RAG 外部依赖 | 3 个 | 0 个 | **零依赖** |
| API 成本 | 按 Token 付费 | **免费** | 本地运行 |

---

### 🚀 重大变更

#### 1. LLM 层：DeepSeek 云 API → Ollama 本地运行

**改动文件**: `agent主体框架/room_service_agent.py`

```diff
- DEEPSEEK_API_KEY = os.environ.get("DEEPSEEK_API_KEY")
- DEEPSEEK_BASE_URL = "https://api.deepseek.com"
- model = "deepseek-chat"

+ OLLAMA_BASE_URL = "http://localhost:11434/v1"
+ OLLAMA_MODEL = "qwen3:8b"
+ api_key = "ollama"
```

**影响**:
- ✅ 零 API 成本，无需网络
- ✅ 客人数据不出本地，隐私更安全
- ✅ 支持任意 Ollama 模型（qwen, llama, mistral...）
- ⚠️ 需要本地安装 Ollama 并下载模型

---

#### 2. 图架构：4 节点 → 2 节点

**改动文件**: `agent主体框架/room_service_agent.py`

**删除的节点**:
- ❌ `safety_check_node` — 独立 LLM 安全检查（~20 行）
- ❌ `safety_refuse_node` — 独立 LLM 拒绝回复生成（~20 行）
- ❌ `logic_check_node` — 独立 LLM 逻辑检查（~40 行）
- ❌ `logic_guide_node` — 独立 LLM 引导回复生成（~20 行）

**删除的路由函数**:
- ❌ `check_safety(state)` 
- ❌ `check_logic(state)`

**删除的 Prompt**:
- ❌ `SAFETY_CHECK_PROMPT` — 安全检查系统提示
- ❌ `LOGIC_CHECK_PROMPT` — 逻辑检查系统提示

**原因**: v2 的安全检查和逻辑检查也是 LLM 调用，与 Agent 节点调用同一模型但分开执行，既重复又慢。v3 把安全/逻辑约束直接写入 System Prompt，让 Agent 在单次调用中自行判断。

**影响**:
- ✅ 每次请求 LLM 调用从 2-3 次减少到 1 次
- ✅ 端到端延迟降低约 50%
- ✅ 代码减少 ~100 行（删除 4 个节点 + 2 个路由 + 2 个 Prompt）
- ✅ 架构更简洁：`START → RAG → Agent ⇄ Tools → END`

```
v2: START → Safety → Logic → RAG → Agent ⇄ Tools → END
         (2次额外LLM调用)

v3: START → RAG → Agent ⇄ Tools → END
         (1次LLM调用)
```

---

#### 3. RAG 引擎：Chroma + HuggingFace → 纯 Python TF-IDF

**改动文件**: `agent主体框架/room_service_agent.py`

**删除的依赖**:
```diff
- from langchain_chroma import Chroma
- from langchain_huggingface import HuggingFaceEmbeddings
- embeddings = HuggingFaceEmbeddings(model_name="all-MiniLM-L6-v2")  # ~90MB 下载
- vector_db = Chroma.from_texts([knowledge_text], embeddings, ...)
```

**新增实现**:
```python
class SimpleRetriever:
    """
    TF-IDF 向量检索，纯 Python 标准库实现
    分词 → TF-IDF 向量化 → 余弦相似度匹配
    零外部依赖，零下载，启动即刻可用
    """
```

**影响**:
- ✅ 不需要下载 HuggingFace 模型（~90MB）
- ✅ 不需要 Chroma 向量数据库
- ✅ `pip install` 减少 3 个包
- ✅ 首次启动即开即用
- ⚠️ 检索精度略低于语义向量（对酒店场景影响极小）

---

#### 4. State 精简：5 字段 → 2 字段

**改动文件**: `agent主体框架/room_service_agent.py`

```diff
class State(TypedDict):
    messages: Annotated[list, add_messages]
    context: str
-   is_safe: str          # 不再需要（安全检查已移除）
-   logic_result: str     # 不再需要（逻辑检查已移除）
-   logic_note: str       # 不再需要
```

**影响**:
- ✅ State 更简洁，数据流更清晰
- ✅ 减少节点间不必要的字段传递

---

### ✨ 新增功能

#### 5. 💾 JSON 文件对话持久化

**改动文件**: `agent主体框架/room_service_agent.py`

**新增函数**:
- `_load_sessions()` — 启动时从 `conversations.json` 恢复历史对话
- `_save_sessions()` — 每次对话后自动保存
- `_active_sessions` — 活跃会话追踪

```python
MEMORY_FILE = os.path.join(os.path.dirname(__file__), "conversations.json")

def _load_sessions():
    """从JSON文件恢复所有历史对话到MemorySaver"""
    ...

def _save_sessions():
    """把当前活跃会话写入JSON文件"""
    ...
```

**影响**:
- ✅ 服务器重启后对话自动恢复
- ✅ 客人无需重复说明需求
- ✅ `DELETE /api/sessions/{id}` 同步清除 JSON 和内存
- ⚠️ `conversations.json` 已加入 `.gitignore`（含客人隐私）

---

#### 6. 🛡️ 房间号校验 — `_check_room()`

**改动文件**: `agent主体框架/tools_api/mock_services.py`

**新增函数**:
```python
def _check_room(room_number: str) -> Optional[str]:
    """
    校验房间号：
    - 拒绝空值、N/A
    - 拒绝过长（>6位）
    - 拒绝纯字母
    - 接受 3-4位纯数字 或 字母+数字（如F301）
    """
```

**覆盖的工具**: `request_supplies`, `request_cleaning`, `report_maintenance`, `request_laundry`, `set_wake_up_call`

**影响**:
- ✅ 防止 LLM 幻觉编造房间号
- ✅ 工具层面拦截无效房号，返回明确错误信息
- ✅ 引导 Agent 向客人追问正确房号

---

#### 7. 📊 `test_performance.py` — 6 维度自动化性能测试

**新增文件**: `test_performance.py`

**测试维度**:
| 测试项 | 说明 |
|--------|------|
| RAG 检索速度 | TF-IDF 向量检索耗时（ms级） |
| 端到端延迟 | 完整请求 → 响应时间 |
| Token 速度 | 生成速度（tok/s） |
| 工具调用准确率 | 是否正确选择工具 |
| 边界拒绝准确率 | 是否正确拒绝职责外请求 |
| 追问准确率 | 信息不全时是否追问而非瞎编 |

---

#### 8. 🔧 ChatResponse 新增 `tool_calls` 字段

**改动文件**: `agent主体框架/server.py`

```diff
class ChatResponse(BaseModel):
    response: str
    session_id: str
+   tool_calls: list[dict] = Field(default_factory=list)
```

**影响**:
- ✅ 前端可以追踪每个请求调用了哪些工具
- ✅ 便于调试和监控

---

#### 9. 📝 System Prompt 大幅增强

**改动文件**: `agent主体框架/prompts/system_prompt.txt`

**新增内容**:
- **半句对半句错处理** — 客人请求混合正确+错误内容时的处理策略
- **房间号铁律** — 绝不编造、以最新为准、纠正即跟随
- **客人否认/纠正处理** — 识别否定词（"不是""不对""算了"），撤销+道歉+重新询问
- **安全边界细化** — 明确拒绝骚扰/暴力/色情/政治内容

---

#### 10. 🗂️ 文件夹重命名

```
v2: backend/          →  v3: agent主体框架/
v2: web-ui/           →  v3: ui界面文件/
v2: docs/             →  v3: README/ + Demand/
```

**影响**: 中文文件夹名更直观，适合中文团队

---

### ❌ 移除的内容

| 移除项 | 原因 |
|--------|------|
| `safety_check_node` | LLM安全检查 → 合并到 System Prompt |
| `safety_refuse_node` | 独立拒绝回复生成 → Agent 自行处理 |
| `logic_check_node` | LLM 逻辑检查 → Agent 自行判断 |
| `logic_guide_node` | 独立引导回复生成 → Agent 自行处理 |
| `tools_api/__init__.py` | 不再需要包初始化文件 |
| `safety_llm` 实例 | 不再需要独立的安全检查 LLM |
| Chroma + HuggingFace 依赖 | 替换为纯 Python TF-IDF |
| DeepSeek API 依赖 | 替换为 Ollama 本地 |
| `SAFETY_CHECK_PROMPT` | 合并到 System Prompt |
| `LOGIC_CHECK_PROMPT` | 合并到 System Prompt |

---

### 📦 依赖变化

```diff
requirements.txt:
  ollama
  langchain
  langchain-core
  langchain-community
  langchain-ollama
- langchain-chroma          # 不再需要
  langgraph
- sentence-transformers     # 不再需要
- langchain-huggingface     # 不再需要
  fastapi
  uvicorn
  gradio
  gradio-client
```

**pip install 减少 3 个包，首次启动减少 ~90MB 模型下载。**

---

### 🔒 安全改进

- `.env` 加入 `.gitignore`（API Key 保护）
- `conversations.json` 加入 `.gitignore`（客人对话隐私）
- `chroma_db/` 加入 `.gitignore`
- `*.log` 加入 `.gitignore`
- 房间号校验防止 LLM 幻觉编造
- System Prompt 内置安全边界

---

### 📄 文件变更统计

| 操作 | 文件 |
|------|------|
| ✨ 新增 | `test_performance.py` |
| ✨ 新增 | `CHANGELOG.md` |
| ✨ 新增 | `agent主体框架/conversations.json`（运行时自动生成） |
| 🔧 重写 | `agent主体框架/room_service_agent.py` |
| 🔧 修改 | `agent主体框架/server.py` |
| 🔧 修改 | `agent主体框架/tools_api/mock_services.py` |
| 🔧 修改 | `agent主体框架/prompts/system_prompt.txt` |
| 🔧 修改 | `agent主体框架/knowledge/placeholder_info.txt` |
| 🔧 修改 | `agent主体框架/.env.example` |
| 🔧 修改 | `agent主体框架/requirements.txt` |
| 🔧 修改 | `.gitignore` |
| 🔧 修改 | `README.md` |
| ❌ 删除 | `backend/tools_api/__init__.py` |
| 📁 重命名 | `backend/` → `agent主体框架/` |

---

## 🏨 v2.0.0 — ReAct Agent 重构 (2025-06-11)

> 从 v1 的 12 节点流水线重构为 4 节点 ReAct Agent。
> 删除 ~2,200 行规则代码，LLM 从"工具人"变成"决策者"。

### 重大变更
- 🏗️ 架构: 12 节点流水线 → 4 节点 ReAct Agent
- 🧠 LLM 角色: JSON 提取器 → 系统决策大脑
- ✂️ 代码: ~3,000 行 → ~500 行
- 🔧 意图识别: 硬编码映射表 → LLM 自主理解
- 💬 追问生成: 模板拼接 → LLM 自然语言追问

---

## 🏨 v1.0.0 — 初始版本 (2025-06-09)

> 基于帧基对话系统 (Frame-based DSL) 的 12 节点流水线架构。
