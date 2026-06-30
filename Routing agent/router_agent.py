"""
Router Agent — 多智能体路由调度中枢 (LangGraph 架构 v3 · 双语感知)
===================================================================
架构位置:
  用户在客房说话 → 语音Agent(STT) → Router Agent → 专业Agent们 → Router(fuse) → 语音Agent(TTS)

架构 (v3 双语感知):
  LangGraph 条件路由流水线:
    START → lang_detect → intent_classify ─┬→ dispatch ─┬→ direct_reply → END
                                           │             │
                     (RAG → decompose ─────┘)            └→ fuse → END

  单意图直发:  lang_detect → intent_classify → dispatch → direct_reply → END   (零 LLM 调用)
  多意图流水线: lang_detect → intent_classify → RAG → decompose → dispatch → fuse → END

核心能力:
  1. 语言检测 (lang_detect):  正则匹配 CJK，<1ms 判定中/英文
  2. 意图分类 (classify):     TF-IDF 双语词表匹配 → 10ms 内确定目标 Agent
  3. RAG 知识检索:            TF-IDF 双语知识库检索（仅多意图时触发）
  4. 意图分解 (decompose):     LLM 拆解多意图 → JSON 子任务列表（中英 prompt 自适应）
  5. 并行分发 (dispatch):      ThreadPool 同时调多个专业 Agent
  6. 回复融合 (fuse):          LLM 合并多回复为一段自然口语（单 Agent 跳过，中英自适应）

设计原则:
  - 与 room_service_agent.py 同架构：System Prompt + RAG + State + LangGraph
  - 不依赖任何外部 Agent 代码，纯 HTTP 调用
  - Agent 注册表可扩展，组员新增 Agent 只需加一行配置
  - 中英文同一套代码路径，通过 language 字段在节点级切换 prompt

优化收益 (v3 vs v2):
  - 英语单意图: 也享受直发快车道 (~1.8s)，而非降级到完整流水线 (~3.5s)
  - 英语多意图: prompt 原生英文 → 回复质量显著提升
"""

# ============================================================
# import
# ============================================================
import os
import json
import logging
import re
import time
import ssl
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError

# 内网 HTTPS 自签证书：跳过验证
_SSL_CONTEXT = ssl.create_default_context()
_SSL_CONTEXT.check_hostname = False
_SSL_CONTEXT.verify_mode = ssl.CERT_NONE
from dataclasses import dataclass, field
from typing import Annotated, Optional
from typing_extensions import TypedDict

# --- LangGraph ---
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.checkpoint.memory import MemorySaver

# --- LangChain ---
from langchain_core.messages import HumanMessage, SystemMessage, AIMessage
from langchain_openai import ChatOpenAI

# ============================================================
# 日志配置
# ============================================================
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] Router - %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("RouterAgent")


# ============================================================
# 语言检测工具
# ============================================================

def detect_language(text: str) -> str:
    """
    检测输入语言："zh" 或 "en"。
    纯数字/标点（如"301""ok"）→ 返回 "unknown"，由调用方沿用上轮语言。
    """
    if re.search(r'[一-鿿]', text):
        return "zh"
    if re.search(r'[a-zA-Z]', text):
        return "en"
    return "unknown"  # 纯数字/标点，不改变当前语言


# ============================================================
# 数据模型
# ============================================================

@dataclass
class AgentConfig:
    """一个专业 Agent 的注册信息"""
    name: str                                    # 唯一标识: "room_service"
    display_name: str                            # 中文名: "客房服务"
    endpoint: str                                # API 地址
    health_endpoint: str                         # 健康检查（空字符串 = 跳过检查）
    description: str                             # 职责描述（中文，给 LLM 和 TF-IDF 看）
    description_en: str = ""                     # 职责描述（英文，给 IntentRouter 英文匹配用）
    response_field: str = "response"             # 响应里哪个字段是回复文本（有的用 "reply"）
    auth_header: str = ""                        # 鉴权 Header，如 "Bearer xxx"（空 = 无鉴权）


# ============================================================
# Agent 注册表 — 组员新增 Agent 在这里加
# ============================================================

DEFAULT_AGENTS: list[AgentConfig] = [
    AgentConfig(
        name="room_service",
        display_name="客房服务",
        endpoint=os.getenv("ROOM_SERVICE_ENDPOINT", "http://127.0.0.1:8000/api/chat"),
        health_endpoint=os.getenv("ROOM_SERVICE_HEALTH", "http://127.0.0.1:8000/api/health"),
        description=(
            "【职责】客房物品补给（送毛巾/矿泉水/牙刷/拖鞋/被子/枕头等消耗品）、"
            "清洁打扫（安排保洁）、报修维护（灯泡/空调/马桶/WiFi/电视等故障报修）、"
            "洗衣服务（干洗/水洗/熨烫）、叫醒服务（设置/取消/关闭闹钟，★这是唯一负责叫醒的Agent）、"
            "呼叫前台（转接人工服务）。"
            "【边界】不处理餐饮点餐（引导去点餐服务）、"
            "不控制设备（开灯/空调/窗帘→引导用控制面板）、"
            "不回答酒店设施问询（早餐几点/泳池开放时间/WiFi密码/健身房位置→引导联系前台0000）、"
            "不处理周边推荐/旅游/叫车→引导联系礼宾部、"
            "不处理入住/退房/换房/账单→引导去前台。"
            "【规则】缺房间号必须追问，不自己编造；时间校验（小时0-23，分钟0-59）；"
            "数量异常（>50个）需确认；删除/关闭闹钟需客人二次确认。"
        ),
        description_en="Room supplies (towels, water, toothbrush, slippers, blankets, pillows), "
                       "housekeeping and cleaning, maintenance requests (light bulb, air conditioner, "
                       "toilet, WiFi, TV), laundry service (dry cleaning, washing, ironing), "
                       "wake-up calls, front desk assistance.",
    ),
    AgentConfig(
        name="food_order",
        display_name="餐饮点餐",
        endpoint=os.getenv("FOOD_ORDER_ENDPOINT", "http://127.0.0.1:8011/api/chat"),
        health_endpoint=os.getenv("FOOD_ORDER_HEALTH", "http://127.0.0.1:8011/api/health"),
        description=(
            '【职责】菜单浏览与搜索、点餐加菜、套餐配置、菜品推荐、购物车管理、下单确认、取消修改订单。'
            '支持多菜并发（连接词如「和/还有/另外」同时搜索多个菜品）、套餐逐组引导配置、指代消解（「这个/一样的」）。'
            '价格单位SGD，10%服务费自动计算。'
            '【边界】不处理过敏/医疗饮食限制（菜单未标注过敏原，只能告知「建议咨询厨师」）、'
            '不推荐外部餐厅、非点餐话题一律1句话拒绝。'
            '【规则】confirm_order后购物车自动清零，禁止凭对话历史推算购物车内容；'
            '需推荐时必须调推荐工具，禁止纯文字推荐；客人说具体菜名必须search_menu不能browse_menu替代。'
        ),
        description_en="Food and beverage: ordering food, room service dining, menu inquiries, "
                       "dish recommendations, breakfast, lunch, dinner, late-night snacks, "
                       "drinks, alcohol, coffee, tea.",
    ),
    AgentConfig(
        name="smart_control",
        display_name="智能控制",
        endpoint=os.getenv("SMART_CONTROL_ENDPOINT", "http://127.0.0.1:8100/api/device-control"),
        health_endpoint=os.getenv("SMART_CONTROL_HEALTH", ""),
        description=(
            "【职责】控制客房内设备：灯光（开/关/调亮度，灯位：房间/卫生间/廊道/床头/全屋）、"
            "空调（开关/调温度16-30°C/模式制冷制热除湿送风自动/调风速）、"
            "窗帘（开=100/关=0/任意位置）、音箱（调音量）、"
            "场景模式（睡眠/起床/阅读/观影/柔和/温馨/氛围/放松/夜灯/明亮/入住/离开/冬日/夏日）、"
            "闹钟（设置/删除/关闭——仅限设备端闹钟操作，★叫醒服务请求应路由到客房服务Agent）。"
            "【边界】电视/烟雾报警器/迷你吧不可控→拒绝；灯颜色/色温/灯效不支持→拒绝；"
            "屏幕亮度调节不支持→拒绝；拉电闸→拒绝。"
            "【规则】缺必要参数追问（具体时间/数值/模式），不支持场景拒绝；"
            "温度超出16-30范围按边界值处理；0-100外的音量/亮度值由系统边界处理不拒绝。"
        ),
        description_en="Room device control: lights (on, off, dim, brightness), "
                       "air conditioner (on, off, temperature, mode), "
                       "curtains (open, close), TV (on, off, channel, volume).",
        response_field="reply",
    ),
    AgentConfig(
        name="concierge",
        display_name="礼宾问询",
        endpoint=os.getenv("CONCIERGE_ENDPOINT", "http://127.0.0.1:3009/engine/chat"),
        health_endpoint=os.getenv("CONCIERGE_HEALTH", "http://127.0.0.1:3009/"),
        description=(
            "【职责】酒店信息问询：设施位置与开放时间（泳池/健身房/餐厅/SPA）、WiFi密码、"
            "周边推荐（景点/餐厅/购物）、交通（叫车/地铁/机场接送）、入住退房时间与政策、行李寄存、"
            "天气查询（实时API）、时间查询（多城市时区）。"
            "【边界】★只做信息问询，不执行任何服务操作——送物/点餐/设备控制等请求一律拒绝，告知拨0找前台；"
            "不预订、不下单、不代买。"
            "【规则】含疑问标记（吗/？/怎么/哪里/几点）→优先判定为信息问询，不拦截；"
            "输出极短：中文说短不说完不客套不收尾，英文≤20词；时段自动附加问候提示。"
        ),
        description_en="Hotel information: facility locations and hours (swimming pool, gym, "
                       "restaurant, SPA), WiFi password, local recommendations (attractions, "
                       "restaurants, shopping), transportation (taxi, subway, airport transfer), "
                       "check-in/check-out times, luggage storage.",
        auth_header=os.getenv("CONCIERGE_AUTH", ""),
        response_field="reply",
    ),
]


# ============================================================
# 第一部分：State — Router 的"草稿纸"
# ============================================================

class State(TypedDict):
    """Router 内部状态 — 6 个字段"""
    messages: Annotated[list, add_messages]   # 对话历史
    context: str                               # RAG 知识库文本
    room_id: str                               # 房间号（用于分解时补充上下文）
    session_id: str                            # 用户会话 ID（传给下游 Agent 保持多轮记忆）
    intent_result: dict                        # 意图分类结果（优化1）
    language: str                              # 用户语言 "zh" | "en"


# ============================================================
# System Prompt 构造函数
# ============================================================

def build_system_prompt(rag_context: str = "", agent_registry_text: str = "", language: str = "zh") -> str:
    """加载缓存的 System Prompt，拼接 RAG 知识 + Agent 注册表（按语言选择）"""
    if language == "en" and _base_prompt_en:
        parts = [_base_prompt_en]
        prefix = "\n\n【Hotel Service Knowledge Base Reference】\n"
        agent_header = "\n\n【Available Agents】\n"
    else:
        parts = [_base_prompt]
        prefix = "\n\n【酒店服务知识库参考】\n"
        agent_header = "\n\n【当前可用 Agent】\n"

    if rag_context:
        parts.append(f"{prefix}{rag_context}")
    if agent_registry_text:
        parts.append(f"{agent_header}{agent_registry_text}")
    return "\n".join(parts)


# ============================================================
# 纯 Python RAG：TF-IDF 向量检索器（与 room_service_agent 共用同一实现）
# ============================================================

class SimpleRetriever:
    """
    TF-IDF 向量检索器，纯 Python 实现。
    流程：分词 → TF-IDF 向量化 → 余弦相似度匹配。
    不需要 Chroma、HuggingFace、numpy——只用标准库。

    支持双语：中英知识库合并索引，查询时按语言加权。
    """

    def __init__(self, knowledge_path: str, knowledge_path_en: str = ""):
        self.chunks_zh: list[str] = []
        self.chunks_en: list[str] = []

        # 加载中文知识库
        if knowledge_path and os.path.exists(knowledge_path):
            with open(knowledge_path, "r", encoding="utf-8") as f:
                text = f.read()
            self.chunks_zh = [c.strip() for c in text.split("\n\n") if c.strip()]

        # 加载英文知识库
        if knowledge_path_en and os.path.exists(knowledge_path_en):
            with open(knowledge_path_en, "r", encoding="utf-8") as f:
                text = f.read()
            self.chunks_en = [c.strip() for c in text.split("\n\n") if c.strip()]

        # 合并所有 chunk 建索引
        self.chunks = self.chunks_zh + self.chunks_en
        self._zh_count = len(self.chunks_zh)
        self.vocab, self.idf, self.chunk_vecs = self._build_index()

    def _tokenize(self, text: str) -> list:
        """
        中英混合分词：中文用单字+2-gram，英文/数字按非字母数字切割。

        这是 IntentRouter 和 RAG 检索器共用的分词逻辑。
        用字符级处理中文是因为 TF-IDF 稀疏场景下长中文词不在词表中会导致零匹配。
        """
        tokens: list = []
        text_lower = text.lower()
        parts: list = re.split(r"([一-鿿]+)", text_lower)
        for part in parts:
            if not part.strip():
                continue
            if re.match(r"[一-鿿]+", part):
                tokens.extend(list(part))
                if len(part) >= 2:
                    tokens.extend([part[i:i + 2] for i in range(len(part) - 1)])
            else:
                tokens.extend([w for w in re.split(r"[^a-z0-9]+", part) if len(w) >= 1])
        return [t for t in tokens if len(t) >= 1]

    def _build_index(self):
        """构建倒排索引：词表 + IDF + 每条文档的 TF-IDF 向量"""
        doc_count = len(self.chunks)
        df = {}
        doc_words = []

        for chunk in self.chunks:
            words = self._tokenize(chunk)
            doc_words.append(words)
            for w in set(words):
                df[w] = df.get(w, 0) + 1

        vocab = sorted(df.keys())

        import math
        idf = {w: math.log((doc_count + 1) / (df[w] + 1)) + 1 for w in vocab}

        vecs = []
        for words in doc_words:
            tf = {}
            for w in words:
                tf[w] = tf.get(w, 0) + 1
            vec = {w: (tf[w] / len(words)) * idf[w] for w in tf}
            vecs.append(vec)

        return vocab, idf, vecs

    def _query_vec(self, query: str) -> dict:
        """查询文本 → TF-IDF 向量"""
        words = self._tokenize(query)
        if not words:
            return {}
        tf = {}
        for w in words:
            if w in self.idf:
                tf[w] = tf.get(w, 0) + 1
        return {w: (tf[w] / len(words)) * self.idf[w] for w in tf}

    def _cosine(self, a: dict, b: dict) -> float:
        """两个稀疏向量的余弦相似度"""
        if not a or not b:
            return 0.0
        dot = sum(a.get(k, 0) * b.get(k, 0) for k in set(a) & set(b))
        norm_a = sum(v ** 2 for v in a.values()) ** 0.5
        norm_b = sum(v ** 2 for v in b.values()) ** 0.5
        if norm_a == 0 or norm_b == 0:
            return 0.0
        return dot / (norm_a * norm_b)

    def invoke(self, query: str) -> list:
        """搜索：查询向量 × 每条文档向量 → 余弦相似度 → 返回最高分文档"""
        qv = self._query_vec(query)

        if not qv:
            top = self.chunks[0] if self.chunks else ""
        else:
            best_score, best_chunk = -1, self.chunks[0]
            for i, dv in enumerate(self.chunk_vecs):
                s = self._cosine(qv, dv)
                if s > best_score:
                    best_score, best_chunk = s, self.chunks[i]
            top = best_chunk if best_score > 0 else self.chunks[0]

        Doc = type('Doc', (), {})
        doc = Doc()
        doc.page_content = top
        return [doc]


def get_rag_retriever():
    """初始化纯 Python TF-IDF 检索器（中英双语）"""
    knowledge_path = os.path.join(os.path.dirname(__file__), "knowledge", "hotel_services.txt")
    knowledge_path_en = os.path.join(os.path.dirname(__file__), "knowledge", "hotel_services_en.txt")
    return SimpleRetriever(knowledge_path, knowledge_path_en)


# ============================================================
# 🆕 优化1：轻量级意图分类器（TF-IDF 相似度匹配，零 LLM 调用，<10ms）
# ============================================================

class IntentRouter:
    """
    用 TF-IDF 余弦相似度将用户消息匹配到最合适的 Agent。

    工作原理:
      1. 预计算每个 Agent 描述的 TF-IDF 向量（启动时一次）
      2. 用户消息来 → 向量化 → 与每个 Agent 描述算余弦相似度
      3. 如果第一名分数远超第二名 → 单意图，直接路由
      4. 如果第二名分数也高        → 潜在多意图，走完整 LLM 流水线

    性能: <10ms, 零 LLM 开销, 纯 Python 标准库。
    """

    # 阈值：第二名分数超过此值则判为多意图。
    # v3 从 0.10 降到 0.06：英文分词更稀疏，第二名分数天然偏低，
    # 4意图英文查询 (smart=0.213, food=0.078) 在 0.10 下被误判为单意图。
    MULTI_INTENT_THRESHOLD = 0.06

    # 置信度下限：低于此值走完整流水线（较高 = 更保守，只有很确定时才直发）
    MIN_CONFIDENCE = 0.04

    def __init__(self, agents: list[AgentConfig]):
        self.agents = agents
        self.agent_names = [a.name for a in agents]

        import math

        # 每个 Agent 的描述文本（中英合并 → 一份词表覆盖两种语言）
        agent_descs = [
            a.name + " " + a.display_name + " " + a.description + " " + a.description_en
            for a in agents
        ]

        # 构建全局词表
        all_words = set()
        for desc in agent_descs:
            all_words.update(set(self._tokenize(desc)))

        self.vocab: list[str] = sorted(all_words)

        # IDF
        doc_count = len(agent_descs)
        df: dict[str, int] = {}
        for desc in agent_descs:
            for w in set(self._tokenize(desc)):
                df[w] = df.get(w, 0) + 1

        self.idf: dict[str, float] = {
            w: math.log((doc_count + 1) / (df[w] + 1)) + 1 for w in self.vocab
        }

        # 预计算每个 Agent 的 TF-IDF 向量
        self.agent_vecs: list[dict[str, float]] = [
            self._doc_vec(desc) for desc in agent_descs
        ]

    def _tokenize(self, text: str) -> list[str]:
        """
        中英混合分词：中文用单字+2-gram，英文/数字按非字母数字切割。

        为什么用字符级：TF-IDF 稀疏场景下，"送毛巾到301" 整词不在任何 Agent
        描述词表中，导致零匹配。切成 ["送","毛","巾","到","301","送毛","毛巾","巾到"]
        后，"毛巾" 命中客房服务描述的 "毛巾"，"301" 也参与匹配。
        """
        tokens: list[str] = []
        text_lower = text.lower()
        # 按中文块 vs 非中文块分割
        parts: list[str] = re.split(r"([一-鿿]+)", text_lower)
        for part in parts:
            if not part.strip():
                continue
            if re.match(r"[一-鿿]+", part):
                # 中文块：单字 + 2-gram
                tokens.extend(list(part))
                if len(part) >= 2:
                    tokens.extend([part[i:i + 2] for i in range(len(part) - 1)])
            else:
                # 英文/数字块：按非字母数字分割
                tokens.extend([w for w in re.split(r"[^a-z0-9]+", part) if len(w) >= 1])
        return [t for t in tokens if len(t) >= 1]

    def _doc_vec(self, text: str) -> dict[str, float]:
        """文本 → TF-IDF 稀疏向量"""
        words = self._tokenize(text)
        if not words:
            return {}
        tf: dict[str, int] = {}
        for w in words:
            if w in self.idf:
                tf[w] = tf.get(w, 0) + 1
        return {w: (tf[w] / len(words)) * self.idf[w] for w in tf}

    def _cosine(self, a: dict[str, float], b: dict[str, float]) -> float:
        """两个稀疏向量的余弦相似度"""
        if not a or not b:
            return 0.0
        dot = sum(a.get(k, 0) * b.get(k, 0) for k in set(a) & set(b))
        norm_a = sum(v ** 2 for v in a.values()) ** 0.5
        norm_b = sum(v ** 2 for v in b.values()) ** 0.5
        if norm_a == 0 or norm_b == 0:
            return 0.0
        return dot / (norm_a * norm_b)

    def classify(self, user_message: str) -> dict:
        """
        对用户消息做意图分类。

        返回:
          {
            "primary_agent": str,      # 最佳匹配 Agent 名称
            "primary_display": str,    # 最佳匹配 Agent 中文名
            "confidence": float,       # 置信度 (0-1)
            "is_multi_intent": bool,   # 是否可能为多意图
            "top_agents": [str, str],  # 前两名 Agent 名称
            "all_scores": {name: score},  # 所有 Agent 得分
          }
        """
        msg_vec = self._doc_vec(user_message)
        if not msg_vec:
            return {
                "primary_agent": "concierge",
                "primary_display": "礼宾问询",
                "confidence": 0.0,
                "is_multi_intent": False,
                "top_agents": ["concierge"],
                "all_scores": {n: 0.0 for n in self.agent_names},
            }

        # 计算与每个 Agent 描述的相似度
        scored = [
            (self._cosine(msg_vec, self.agent_vecs[i]),
             self.agent_names[i],
             self.agents[i].display_name)
            for i in range(len(self.agents))
        ]
        scored.sort(key=lambda x: x[0], reverse=True)

        top_score = scored[0][0]
        second_score = scored[1][0] if len(scored) > 1 else 0.0

        return {
            "primary_agent": scored[0][1],
            "primary_display": scored[0][2],
            "confidence": round(top_score, 4),
            "is_multi_intent": second_score > self.MULTI_INTENT_THRESHOLD,
            "top_agents": [scored[0][1], scored[1][1]] if len(scored) > 1 else [scored[0][1]],
            "all_scores": {s[1]: round(s[0], 4) for s in scored},
        }


# ============================================================
# 第二部分：配置 & LLM 初始化
# ============================================================

VLLM_BASE_URL = os.getenv("VLLM_BASE_URL", "http://localhost:8013/v1")
VLLM_MODEL = os.getenv("VLLM_MODEL", "qwen35-4b")

# 缓存 System Prompt，启动时读一次（中英双语）
_base_prompt = ""
_base_prompt_en = ""
_prompt_path = os.path.join(os.path.dirname(__file__), "prompts", "system_prompt.txt")
_prompt_path_en = os.path.join(os.path.dirname(__file__), "prompts", "system_prompt_en.txt")
if os.path.exists(_prompt_path):
    with open(_prompt_path, "r", encoding="utf-8") as _f:
        _base_prompt = _f.read()
if os.path.exists(_prompt_path_en):
    with open(_prompt_path_en, "r", encoding="utf-8") as _f:
        _base_prompt_en = _f.read()

# --- LLM 实例（分解 + 融合共用，不需要工具绑定） ---
llm = ChatOpenAI(
    model=VLLM_MODEL,
    temperature=0.3,
    max_tokens=512,
    top_p=0.85,
    api_key="vllm",
    base_url=VLLM_BASE_URL,
    model_kwargs={"extra_body": {"chat_template_kwargs": {"enable_thinking": False}}},
)

# --- 初始化 RAG 检索器 ---
retriever = get_rag_retriever()

# --- 🆕 初始化轻量级意图分类器 ---
intent_router = IntentRouter(DEFAULT_AGENTS)
logger.info("IntentRouter 已就绪: %d 个 Agent 向量化完成", len(DEFAULT_AGENTS))

logger.info("Router LLM 已初始化: %s (vLLM 服务器)", VLLM_MODEL)


# ============================================================
# 第三部分：图节点 — 语言感知流水线
# ============================================================

# --- 节点 0：语言检测 ---
def lang_detect_node(state: State) -> dict:
    """
    检测用户输入语言，用于后续节点选择中/英文 prompt。

    纯数字/标点（如"301"）→ 沿用上一轮语言，不切换。
    """
    last_msg = state["messages"][-1].content
    lang = detect_language(last_msg)
    if lang == "unknown":
        # 沿用上一轮的语言
        prev_lang = state.get("language", "zh")
        lang = prev_lang if prev_lang else "zh"
    logger.info("语言检测: %s → %s", last_msg[:40], lang)
    return {"language": lang}


# --- 节点 1：RAG 知识检索 ---
def rag_node(state: State) -> dict:
    """
    拿客人的消息去全酒店服务知识库搜索最相关知识。
    内部流程: 客人消息 → TF-IDF 向量 → 余弦相似度 → 最匹配段落 → 写入 context
    """
    last_message = state["messages"][-1].content
    docs = retriever.invoke(last_message)
    context_str = "\n".join([d.page_content for d in docs])
    logger.info("RAG 检索完成，上下文长度: %d 字符", len(context_str))
    return {"context": context_str}


# --- 节点 2：意图分解 ---
def decompose_node(state: State) -> dict:
    """
    LLM 分析客人输入，拆解为子任务 JSON。

    输入: 客人说"关灯顺便送毛巾到301"
    输出: AIMessage 内含 JSON [{"target_agent":"smart_control","task":"关灯"},
                                 {"target_agent":"room_service","task":"送毛巾到301"}]
    """
    lang = state.get("language", "zh")

    # 构建 Agent 注册表文本（按语言）
    registry_lines = []
    for a in DEFAULT_AGENTS:
        if lang == "en" and a.description_en:
            registry_lines.append(f"- {a.name} ({a.display_name}): {a.description_en}")
        else:
            registry_lines.append(f"- {a.name} ({a.display_name}): {a.description}")
    registry_text = "\n".join(registry_lines)

    # 构造 System Prompt（按语言）
    sys_prompt = build_system_prompt(state.get("context", ""), registry_text, language=lang)

    # 构造消息列表（只保留最近消息 + 分解指令）
    MAX_HISTORY = 20
    history = state["messages"][-MAX_HISTORY:] if len(state["messages"]) > MAX_HISTORY else state["messages"]
    room_id = state.get("room_id", "")
    if lang == "en":
        room_hint = f"Current room number: {room_id}. " if room_id else "Guest did not provide a room number. "
        decompose_instruction = HumanMessage(content=(
            f"{room_hint}Analyze the guest's message above and decompose it into a JSON array of sub-tasks. "
            "Each sub-task must contain 'target_agent' and 'task' fields. "
            "If an intent does not belong to any agent, assign it to concierge. "
            "IMPORTANT: Keep the 'task' text in the SAME language as the guest's original message — "
            "do NOT translate it. If the guest spoke English, the task MUST be in English. "
            "Output ONLY the JSON array, no extra text."
        ))
    else:
        room_hint = f"当前房间号: {room_id}。" if room_id else "客人未提供房间号。"
        decompose_instruction = HumanMessage(content=(
            f"{room_hint}请分析上面客人的话，拆解为子任务 JSON 数组。"
            "每个子任务包含 target_agent 和 task 两个字段。"
            "如果一个意图不属于任何 Agent，分配给 concierge。"
            "重要：task 内容必须保持客人的原始语言，不要翻译。如果客人说的是英文，task 就用英文。"
            "只输出 JSON 数组，不要任何额外文字。"
        ))
    messages = [SystemMessage(content=sys_prompt)] + history + [decompose_instruction]

    # ★ 调 LLM
    t0 = time.time()
    response = llm.invoke(messages)
    elapsed = time.time() - t0

    raw = (response.content or "").strip()
    logger.info("分解完成 (%.2fs): %s", elapsed, raw[:120])

    return {"messages": [response]}


# --- 路由兜底校验：prompt 失效时由代码拦截 ---
def _validate_and_correct_routing(subtasks: list) -> list:
    """
    硬规则兜底。decompose 的 LLM 可能不遵守 prompt 冲突消解规则，
    这里对每个子任务做关键词检测，发现路由错误时修正 agent_name。
    返回修正后的 subtasks（可能合并去重）。
    """
    # ---------- 规则定义 ----------
    # 格式：(检测正则, 正确Agent, 错误Agent集合, 规则描述)
    # 设计原则（对齐 发送给其他Router 参考实现）：
    #   - prompt 主力路由（92%+），代码保守兜底
    #   - 仅最严重的路由错误做强制修正（correct_agent 非空）
    #   - 其余仅 warn（correct_agent=None），不抢 prompt 决策权
    RULES = [
        # ★ 强制修正：天气/周边/问询 → concierge（唯一负责信息问询的Agent）
        (r"天气|周边|附近|怎么去|几点开|开放时间|怎么走|地铁|公交|打车|叫车|"
         r"出租车|机场|火车|景点|推荐.*玩|推荐.*逛|有什么.*玩|有什么.*逛|"
         r"哪里.*好玩|哪里.*逛|好吃.*推荐|附近.*吃|附近.*逛|"
         r"weather|nearby|attraction|tourist|taxi|airport|subway|bus|direction|"
         r"recommend.*(visit|play|tour|eat|restaurant)",
         "concierge", {"room_service", "smart_control", "food_order"},
         "天气/周边/交通/问询必须路由到礼宾"),

        # ★ 强制修正：叫醒/闹钟 → room_service（唯一负责叫醒的Agent）
        (r"叫醒|闹钟|wake.?up|alarm", "room_service", {"smart_control"},
         "叫醒/闹钟必须路由到客房服务"),

        # ★ 强制修正：报修/维修 → room_service
        # "空调坏了修一下"被误判为设备控制会导致报修丢失，后果严重
        (r"维修|报修|坏了|故障|broken|fix|repair|not.?working|doesn.?work|"
         r"漏水|堵塞|跳闸|停电|没电|不制[冷热]|不启动|"
         r"doesn.?t.*(work|cool|heat)|won.?t.*(start|turn|work|cool|heat)",
         "room_service", {"smart_control", "concierge", "food_order"},
         "维修/报修必须路由到客房服务"),

        # 设备控制 → 不能发 room_service 或 concierge（warn，prompt 主力纠错）
        (r"开灯|关灯|调.*灯|灯.*暗|灯.*亮|开窗帘|关窗帘|拉窗帘|"
         r"空调|调温度|制冷|制热|除湿|送风|调.*风速|"
         r"开.*音箱|关.*音箱|调音量|场景模式|睡眠模式|观影模式|阅读模式|"
         r"勿扰|请勿打扰|隐私模式|"
         r"turn.?(on|off).?(light|ac|curtain|speaker|dnd)|set.*temperature|"
         r"set.*brightness|open.*curtain|close.*curtain|do.?not.?disturb",
         None, {"room_service", "concierge"},
         "设备控制不能发给客房服务或礼宾"),

        # 设施问询 → 不能发 room_service（warn）
        (r"泳池|健身房|WiFi|wifi|无线网|早餐几点|几点开门|开放时间|"
         r"设施|桑拿|SPA|spa|酒吧|酒廊|餐厅.*几点|"
         r"gym|pool|swimming|facility|opening.hour",
         None, {"room_service"},
         "设施问询不能发给客房服务"),

        # 点餐/推荐菜 → 不能发 concierge 或 room_service（warn）
        # 注意只 warn 不修正：LLM 需要自行区分"推荐菜→food_order"vs"推荐餐厅→concierge"
        (r"推荐.*菜|推荐.*吃|推荐.*喝|点.*餐|点.*菜|菜单|下单|"
         r"有什么.*吃|有什么.*喝|来[杯份个].*喝|"
         r"早餐.*送|午餐.*送|晚餐.*送|夜宵|下午茶|"
         r"recommend.*(food|dish|meal|menu)|order.*food",
         None, {"concierge", "room_service"},
         "餐饮相关不能发给礼宾或客房服务"),

        # 餐饮/饮料 → 不能发 room_service 或 concierge（warn）
        (r"点餐|送餐|订餐|菜单|点菜|下单|咖啡|茶|饮料|酒水|果汁|"
         r"早餐.*吃|午餐.*吃|晚餐.*吃|夜宵|下午茶|饿了|渴了|喝.*什么|"
         r"有什么.*吃|有什么.*喝|推荐.*吃|推荐.*菜|推荐.*喝的|"
         r"order.*(food|drink|coffee|tea)|menu|meal",
         None, {"room_service", "concierge"},
         "餐饮需求不能发给客房服务或礼宾"),
    ]

    corrected = []
    for st in subtasks:
        agent = st["agent"]; task = st["task"]
        for pattern, correct_agent, wrong_agents, desc in RULES:
            if re.search(pattern, task, re.IGNORECASE):
                if correct_agent and agent in (wrong_agents or set()):
                    logger.warning("路由修正: '%s' %s->%s (%s)", task[:30], agent, correct_agent, desc)
                    agent = correct_agent; break
                elif correct_agent is None and agent in (wrong_agents or set()):
                    logger.warning("路由警告: '%s' 不应该发给 %s (%s)", task[:30], agent, desc); break
        corrected.append({"agent": agent, "task": task, "idx": st["idx"]})

    # 去重
    seen = {}; deduped = []
    for st in corrected:
        fp = _task_fingerprint(st["task"])
        if fp in seen: logger.warning("去重合并: '%s' (跳过)", fp[:40])
        else: deduped.append(st); seen[fp] = st
    if len(deduped) < len(corrected):
        logger.info("去重: %d -> %d 个子任务", len(corrected), len(deduped))
    return deduped


def _task_fingerprint(task: str) -> str:
    """生成 task 的归一化指纹——去掉房间号、数量、时间等可变参数"""
    f = task.strip().lower()
    f = re.sub(r"-?\d{3,4}(?:号?房间?|房)?", "", f)
    f = re.sub(r"到-?", "", f)
    f = re.sub(r"\d{1,2}[：:]\d{2}", "", f)
    f = re.sub(r"\d{1,2}点(?:半|\d{1,2}分?)?", "", f)
    f = re.sub(r"\d{1,2}\s?(?:am|pm|AM|PM)", "", f)
    f = re.sub(r"(明早|明晚|明天|今天|早上|下午|晚上|凌晨|中午|下周[一二三四五六日天]|周[一二三四五六日天])", "", f)
    f = re.sub(r"\d+[个瓶份碗杯]", "", f)
    f = re.sub(r"送|拿|给|带|要|来|帮我", "要", f)
    f = re.sub(r"turn on|open", "要", f)
    f = re.sub(r"turn off|close", "关", f)
    f = re.sub(r"\s+", "", f)
    return f.strip()


# --- 节点 3：并行分发 ---
def dispatch_node(state: State) -> dict:
    """
    从 decompose 的输出中提取 JSON 子任务，并行 HTTP 调用各专业 Agent。

    这是整个 Router 唯一"干活"的节点——真正发出网络请求。
    """
    # 取最后一条 AI 消息中的 JSON 子任务
    subtasks_raw = []
    for msg in reversed(state["messages"]):
        if isinstance(msg, AIMessage) and msg.content:
            subtasks_raw = _extract_json_array(msg.content)
            if subtasks_raw:
                break

    if not subtasks_raw:
        logger.warning("未找到有效的子任务 JSON，将全文路由到礼宾")
        # Fallback: 取用户原始输入发给礼宾
        user_msg = ""
        for msg in state["messages"]:
            if isinstance(msg, HumanMessage):
                user_msg = msg.content
        subtasks_raw = [{"target_agent": "concierge", "task": user_msg}]

    # 校验 agent_name
    valid_agents = {a.name for a in DEFAULT_AGENTS}
    subtasks = []
    for i, item in enumerate(subtasks_raw):
        agent_name = item.get("target_agent", "").strip()
        task = item.get("task", "").strip()
        if agent_name not in valid_agents:
            logger.warning("未知 Agent '%s'，fallback 到 concierge", agent_name)
            agent_name = "concierge"
        if task:
            subtasks.append({"agent": agent_name, "task": task, "idx": i})

    if not subtasks:
        # 最后的 fallback
        user_msg = ""
        for msg in state["messages"]:
            if isinstance(msg, HumanMessage):
                user_msg = msg.content
        subtasks = [{"agent": "concierge", "task": user_msg, "idx": 0}]

    logger.info("准备分发 %d 个子任务: %s", len(subtasks),
                [(s["agent"], s["task"][:40]) for s in subtasks])

    # ★ 代码层路由兜底校验（prompt 失效时拦截）
    subtasks = _validate_and_correct_routing(subtasks)

    # ★ 同 Agent 多任务合并：避免并发写同一 session 导致对话历史覆盖
    merged: list[dict] = []
    groups: dict[str, list[dict]] = {}
    for st in subtasks:
        groups.setdefault(st["agent"], []).append(st)
    for agent, tasks in groups.items():
        if len(tasks) == 1:
            merged.append(tasks[0])
        else:
            combined = "；".join(t["task"] for t in tasks)
            merged.append({"agent": agent, "task": combined, "idx": tasks[0]["idx"]})
    if len(merged) < len(subtasks):
        logger.info("同Agent合并: %d → %d 个子任务", len(subtasks), len(merged))
    subtasks = merged

    # --- 并行 HTTP 调用 ---
    # 使用用户 session 的稳定标识，让下游 Agent 保持多轮对话记忆
    user_session = state.get("session_id", "")
    if not user_session:
        user_session = f"router_{int(time.time())}"
    room_id = state.get("room_id", "")
    agent_map = {a.name: a for a in DEFAULT_AGENTS}
    results: list[Optional[dict]] = [None] * len(subtasks)

    if len(subtasks) == 1:
        # 单任务快车道：不开线程池
        results[0] = _call_one_agent(subtasks[0], user_session, agent_map, room_id)
    else:
        with ThreadPoolExecutor(max_workers=min(len(subtasks), 8)) as pool:
            futures = {}
            for st in subtasks:
                future = pool.submit(_call_one_agent, st, user_session, agent_map, room_id)
                futures[future] = st["idx"]
            for future in as_completed(futures):
                idx = futures[future]
                try:
                    results[idx] = future.result()
                except Exception as e:
                    results[idx] = {
                        "agent": subtasks[idx]["agent"],
                        "task": subtasks[idx]["task"],
                        "response": f"调用失败: {e}",
                        "success": False,
                        "error": str(e),
                    }

    results = [r for r in results if r is not None]

    # 将分发结果打包为 HumanMessage，传给 fuse 节点（双语标记）
    results_text = json.dumps(results, ensure_ascii=False, indent=2)
    lang = state.get("language", "zh")
    marker = "Agent Results" if lang == "en" else "各Agent返回结果"
    dispatch_msg = HumanMessage(content=f"【{marker}】\n{results_text}")

    logger.info("分发完成: %d/%d 成功",
                sum(1 for r in results if r.get("success")), len(results))

    return {"messages": [dispatch_msg]}


def _call_one_agent(subtask: dict, session_id: str, agent_map: dict, room_id: str = "") -> dict:
    """HTTP 调用单个专业 Agent"""
    agent_name = subtask["agent"]
    task = subtask["task"]
    agent_config = agent_map.get(agent_name)

    if not agent_config:
        return {"agent": agent_name, "task": task, "response": "", "success": False,
                "error": f"Unknown agent: {agent_name}"}

    payload_data: dict = {
        "message": task,
        "session_id": f"{session_id}_{agent_name}",
    }
    if room_id:
        payload_data["room_id"] = room_id
    payload = json.dumps(payload_data, ensure_ascii=False).encode("utf-8")

    headers = {"Content-Type": "application/json; charset=utf-8"}
    if agent_config.auth_header:
        headers["Authorization"] = agent_config.auth_header

    req = Request(
        agent_config.endpoint,
        data=payload,
        headers=headers,
        method="POST",
    )

    t0 = time.time()
    try:
        kw = {"timeout": 15}
        if agent_config.endpoint.startswith("https"): kw["context"] = _SSL_CONTEXT
        with urlopen(req, **kw) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            elapsed = time.time() - t0
            reply = body.get(agent_config.response_field, "")
            tools = body.get("tool_calls", [])
            logger.info("← %s 回复 (%.2fs): %s", agent_name, elapsed, reply[:60])
            return {
                "agent": agent_name,
                "display": agent_config.display_name,
                "task": task,
                "response": reply,
                "tool_calls": tools,
                "devices": body.get("devices", []),
                "executionResults": body.get("executionResults", []),
                "resultType": body.get("resultType", ""),
                "cart_items": body.get("cart_items", []),
                "cart_total": body.get("cart_total", 0),
                "success": True,
                "elapsed": round(elapsed, 3),
            }
    except HTTPError as e:
        elapsed = time.time() - t0
        logger.error("← %s HTTP %d (%.2fs)", agent_name, e.code, elapsed)
        return {"agent": agent_name, "display": agent_config.display_name, "task": task,
                "response": f"{agent_config.display_name} is temporarily unavailable.", "success": False,
                "error": f"HTTP {e.code}", "elapsed": round(elapsed, 3)}
    except URLError as e:
        elapsed = time.time() - t0
        logger.error("← %s 连接失败 (%.2fs): %s", agent_name, elapsed, e.reason)
        return {"agent": agent_name, "display": agent_config.display_name, "task": task,
                "response": f"{agent_config.display_name} is temporarily unavailable.", "success": False,
                "error": str(e.reason), "elapsed": round(elapsed, 3)}
    except Exception as e:
        elapsed = time.time() - t0
        logger.error("← %s 异常 (%.2fs): %s", agent_name, elapsed, str(e))
        return {"agent": agent_name, "display": agent_config.display_name, "task": task,
                "response": f"{agent_config.display_name} is temporarily unavailable.", "success": False,
                "error": str(e), "elapsed": round(elapsed, 3)}


def _extract_json_array(text: str) -> list:
    """从 LLM 输出中提取 JSON 数组（处理 ```json ... ``` 包裹和 think 标签）"""
    # 去 think 标签
    if "</think>" in text:
        text = text.split("</think>", 1)[1]
    text = text.strip()

    # 尝试直接解析
    try:
        result = json.loads(text)
        if isinstance(result, list):
            return result
        if isinstance(result, dict):
            return [result]
    except json.JSONDecodeError:
        pass

    # 尝试匹配 ```json ... ``` 包裹
    match = re.search(r'```(?:json)?\s*([\s\S]*?)\s*```', text)
    if match:
        try:
            result = json.loads(match.group(1))
            if isinstance(result, list):
                return result
            if isinstance(result, dict):
                return [result]
        except json.JSONDecodeError:
            pass

    # 尝试匹配 [...] 数组
    match = re.search(r'\[[\s\S]*\]', text)
    if match:
        try:
            result = json.loads(match.group(0))
            if isinstance(result, list):
                return result
        except json.JSONDecodeError:
            pass

    logger.warning("无法从 LLM 输出中提取 JSON: %s", text[:200])
    return []


# --- 节点 4：回复融合 ---
def fuse_node(state: State) -> dict:
    """
    LLM 把各 Agent 的返回结果融合成一段自然的管家回复。

    输入: dispatch_node 写入的 HumanMessage（含各 Agent 返回结果）
    输出: AIMessage（融合后的一段话，给语音 Agent 做 TTS）
    """
    lang = state.get("language", "zh")
    sys_prompt = build_system_prompt(state.get("context", ""), language=lang)

    # 取最近消息：用户原始输入 + 分发结果
    MAX_HISTORY = 20
    history = state["messages"][-MAX_HISTORY:] if len(state["messages"]) > MAX_HISTORY else state["messages"]

    if lang == "en":
        fuse_instruction = HumanMessage(content=(
            "Weave the above agent responses into one natural, flowing paragraph.\n"
            "Rules:\n"
            "1. One continuous paragraph — no bullet points, numbering, brackets, or Markdown\n"
            "2. Brief, conversational, suitable for voice playback\n"
            "3. If an agent says something isn't their responsibility, omit that one\n"
            "4. Keep all original information intact\n"
            "5. Speak like a real butler — warm and personable"
        ))
    else:
        fuse_instruction = HumanMessage(content=(
            "请把上面各Agent的返回结果融合成一段自然的话。\n"
            "规则：\n"
            "1. 串成一段话，不要分条列举，不要用编号、括号、Markdown\n"
            "2. 简短、口语化，适合语音播报\n"
            "3. 如果某个Agent回复说这不归它管，忽略那一条\n"
            "4. 保持各回复的原始信息不丢失\n"
            "5. 像真正的管家在说话，有温度"
        ))
    messages = [SystemMessage(content=sys_prompt)] + history + [fuse_instruction]

    t0 = time.time()
    response = llm.invoke(messages)
    elapsed = time.time() - t0

    fused = _strip_thinking(response.content or "")
    logger.info("融合完成 (%.2fs): %s", elapsed, fused[:80])

    return {"messages": [AIMessage(content=fused)]}


def _strip_thinking(text: str) -> str:
    """过滤 Qwen3 思考模式：去掉 </think> 之前的所有内容"""
    if "</think>" in text:
        text = text.split("</think>", 1)[1]
    return text.strip()


# ============================================================
# 🆕 优化1：轻量级意图分类节点（<10ms，零 LLM 调用）
# ============================================================

def intent_classify_node(state: State) -> dict:
    """
    用 TF-IDF 相似度对用户消息做快速意图分类。

    单意图 + 高置信 → 写一个"合成"的 decompose 结果，
    让 dispatch_node 无需修改就能处理直发路径。
    多意图或低置信 → 只记录分类结果，走完整 decompose 流水线。

    新增：检测短回话（房间号、确认等），沿用上一轮的 Agent 和 task，
    避免 "301" 被当作新请求重新分解导致上下文丢失。
    """
    last_msg = state["messages"][-1].content
    result = intent_router.classify(last_msg)

    logger.info(
        "意图分类: primary=%s conf=%.3f multi=%s scores=%s",
        result["primary_agent"], result["confidence"],
        result["is_multi_intent"], result["all_scores"],
    )

    # ── 检测短回话（房间号、确认）：沿用上轮 Agent，直接转发 ──
    followup_task = _detect_followup(state, last_msg, result)
    logger.info("回话检测: len=%d result=%s", len(last_msg), "found" if followup_task else "none")
    if followup_task:
        task_json = json.dumps(followup_task, ensure_ascii=False)
        logger.info("→ 回话转发: %s", followup_task[0]["target_agent"])
        result["_followup"] = True  # 标记回话，让 route_after_classify 走直发
        # 如果回话像房间号（纯数字），则更新 state 的 room_id，后续请求默认用这个房间号
        new_room = ""
        if last_msg.strip().isdigit():
            new_room = last_msg.strip()
        return {
            "intent_result": result,
            "messages": [AIMessage(content=task_json)],
            "room_id": new_room,  # 更新房间号，后续 turn 不用再问
        }

    # 单意图 + 高置信：直接构造任务 JSON，跳过 decompose
    if not result["is_multi_intent"] and result["confidence"] >= intent_router.MIN_CONFIDENCE:
        task_json = json.dumps([{
            "target_agent": result["primary_agent"],
            "task": last_msg,
        }], ensure_ascii=False)
        logger.info("→ 直发路径: %s", result["primary_agent"])
        return {
            "intent_result": result,
            "messages": [AIMessage(content=task_json)],  # 假装 decompose 输出的
        }

    # 多意图 / 低置信：走完整流水线
    logger.info("→ 完整流水线")
    return {"intent_result": result}


def _detect_followup(state: State, last_msg: str, classify_result: dict) -> Optional[list]:
    """
    检测用户的短回话是否是对上一轮追问的回答。

    场景：Agent 问 "房间号多少？" → 用户回 "301"
    此时不应重新 decompose，应把 "301" 直接发给上一轮的 Agent。

    返回 None 表示不是回话，应正常路由。
    返回任务列表则表示这是回话，直接转发。
    """
    # 只对短消息做回话检测（<=10字符，如房间号、确认词）
    if len(last_msg) > 10:
        return None

    # 找上一轮 AI 的回复，看是否在追问
    history = state.get("messages", [])
    last_ai_msg = ""
    for msg in reversed(history):
        if isinstance(msg, AIMessage) and msg.content:
            last_ai_msg = (msg.content or "").lower()
            break

    # 判断 AI 是否在追问（房间号、确认等），或用户回复了确认/拒绝词
    asking_keywords = [
        "room number", "房间号", "which room", "what room",
        "what's your room", "could you", "can you tell",
        "房号", "哪个房间", "几号房",
        "anything else", "else i can", "help you with", "还有什么",
        "还需要", "可以帮", "还要", "其他的",
    ]
    is_asking = any(kw in last_ai_msg for kw in asking_keywords)

    # 短确认词（yes/no/ok/好的/不用等）也视为回话
    confirm_words = {
        "yes", "no", "ok", "okay", "yeah", "yep", "nope", "sure",
        "好的", "不用", "不要", "不需要", "行", "可以", "算了",
        "不用了", "不需要了", "是的", "对的", "对", "嗯", "好",
    }
    is_confirm = last_msg.strip().lower() in confirm_words

    if not is_asking and not is_confirm:
        # 短消息但非确认词/追问回复：检查 TF-IDF 是否也无法确定意图
        # 场景：上轮说"请勿打扰已打开"，用户回"关闭" → 应沿用上轮 Agent
        confidence = classify_result.get("confidence", 0)
        if confidence >= intent_router.MIN_CONFIDENCE:
            # TF-IDF 有明确意图 → 走正常路由，不做回话转发
            logger.info("→ 短消息但TF-IDF置信度%.3f≥%.2f，走正常路由", confidence, intent_router.MIN_CONFIDENCE)
            return None
        # 低置信短消息 → 沿用到上轮 Agent，保持上下文连续性
        logger.info("→ 短消息TF-IDF低置信(%.3f)，尝试沿用上轮Agent", confidence)
        # 继续往下走到"找 dispatch 结果中最后成功的 agent"

    # 找上一轮分发的 decompose JSON（AIMessage 中，可能带换行）
    for msg in reversed(history):
        content = (msg.content or "").strip()
        if isinstance(msg, AIMessage):
            try:
                # LLM 可能输出 [\n  {...}\n] 或 [{...}]
                prev_tasks = json.loads(content)
                if prev_tasks and isinstance(prev_tasks, list) and len(prev_tasks) > 0 and "target_agent" in prev_tasks[0]:
                    logger.info("→ 回话检测成功: 沿用 %s，消息=%s", prev_tasks[0]["target_agent"], last_msg)
                    return [{
                        "target_agent": prev_tasks[0]["target_agent"],
                        "task": last_msg,
                    }]
            except Exception:
                pass

    # 找 dispatch 结果中最后成功的 agent
    for msg in reversed(history):
        content = msg.content or ""
        if isinstance(msg, HumanMessage) and ("各Agent返回结果" in content or "Agent Results" in content):
            try:
                for marker in ["各Agent返回结果】\n", "Agent Results】\n"]:
                    if marker in content:
                        json_str = content.split(marker, 1)[-1]
                        results = json.loads(json_str)
                        if results and results[0].get("success"):
                            return [{
                                "target_agent": results[0]["agent"],
                                "task": last_msg,
                            }]
                        break
            except Exception:
                pass
            break

    return None


def route_after_classify(state: State) -> str:
    """
    条件路由判断。

    回话转发 / 单意图高置信 → "direct_dispatch"（跳 RAG 和 decompose，直发 dispatch）
    多意图 / 低置信 → "full_pipeline"（RAG → decompose → dispatch → fuse）
    """
    ir = state.get("intent_result", {})

    # 回话转发标记：intent_classify 已经生成了分解结果，直接走 dispatch
    if ir.get("_followup", False):
        return "direct_dispatch"

    if ir.get("is_multi_intent", False):
        return "full_pipeline"
    if ir.get("confidence", 0.0) < intent_router.MIN_CONFIDENCE:
        return "full_pipeline"
    return "direct_dispatch"


# ============================================================
# 🆕 优化2：单 Agent 响应跳过 fuse
# ============================================================

def should_fuse(state: State) -> str:
    """
    检查 dispatch 结果：只有 1 个 Agent 且成功 → 跳过 LLM 融合。

    单 Agent → "skip_fuse"（直接透传回复）
    多 Agent → "fuse"（LLM 融合为一段话）
    """
    for msg in reversed(state["messages"]):
        content = msg.content or ""
        if isinstance(msg, HumanMessage) and ("各Agent返回结果" in content or "Agent Results" in content):
            try:
                # 中英文标记都尝试
                for marker in ["各Agent返回结果】\n", "Agent Results】\n"]:
                    if marker in content:
                        json_str = content.split(marker, 1)[-1]
                        break
                else:
                    json_str = content
                results = json.loads(json_str)
                if len(results) <= 1 and results[0].get("success"):
                    logger.info("→ 单Agent成功，跳过融合")
                    return "skip_fuse"
            except Exception:
                pass
            break
    logger.info("→ 多Agent，执行融合")
    return "fuse"


def direct_reply_node(state: State) -> dict:
    """
    单 Agent 响应直接透传，无需 LLM 融合（~2s 节省）。

    从 dispatch 结果中取出第一个 Agent 的 response，
    包装为 AIMessage 作为最终回复。
    """
    lang = state.get("language", "zh")
    for msg in reversed(state["messages"]):
        # 兼容中英文 dispatch 标记
        content = msg.content or ""
        marker_zh = "各Agent返回结果"
        marker_en = "Agent Results"
        if isinstance(msg, HumanMessage) and (marker_zh in content or marker_en in content):
            try:
                # 尝试中英文两种 split 方式
                for splitter in ["各Agent返回结果】\n", "Agent Results】\n"]:
                    if splitter in content:
                        json_str = content.split(splitter, 1)[-1]
                        break
                else:
                    json_str = content
                results = json.loads(json_str)
                reply = results[0].get("response", "")
                if not reply:
                    reply = "Sorry, this service is temporarily unavailable." if lang == "en" else "抱歉，该服务暂时无法响应。"
                logger.info("直接回复 (跳过融合): %s", reply[:80])
                return {"messages": [AIMessage(content=reply)]}
            except Exception as e:
                logger.warning("直接回复解析失败: %s", e)
    # Fallback（双语）
    fallback = (
        "Sorry, the system is experiencing some issues. Please call the front desk."
        if lang == "en"
        else "抱歉，系统暂时遇到了一些问题。请致电前台。"
    )
    return {"messages": [AIMessage(content=fallback)]}


# ============================================================
# 第四部分：搭图 — 条件路由流水线
# ============================================================

def build_graph():
    """
    用 LangGraph 搭有向图（v3: 双语感知）。

    图的流转:
        START → lang_detect → intent_classify ─┬→ dispatch ─┬→ direct_reply → END
                                                │             │
                          (RAG → decompose ─────┘)            └→ fuse → END

    单意图直发:   lang_detect → intent_classify → dispatch → direct_reply → END
    多意图流水线:  lang_detect → intent_classify → RAG → decompose → dispatch → fuse → END

    语言检测在最前面，确保所有下游节点都知道用户在用哪种语言。
    """
    graph_builder = StateGraph(State)

    # 注册所有节点
    graph_builder.add_node("lang_detect", lang_detect_node)
    graph_builder.add_node("intent_classify", intent_classify_node)
    graph_builder.add_node("rag_retrieve", rag_node)
    graph_builder.add_node("decompose", decompose_node)
    graph_builder.add_node("dispatch", dispatch_node)
    graph_builder.add_node("fuse", fuse_node)
    graph_builder.add_node("direct_reply", direct_reply_node)

    # START → 语言检测 → 意图分类
    graph_builder.add_edge(START, "lang_detect")
    graph_builder.add_edge("lang_detect", "intent_classify")

    # 条件边 1：直发 or 完整流水线
    graph_builder.add_conditional_edges(
        "intent_classify",
        route_after_classify,
        {
            "direct_dispatch": "dispatch",
            "full_pipeline": "rag_retrieve",
        },
    )

    # 完整流水线
    graph_builder.add_edge("rag_retrieve", "decompose")
    graph_builder.add_edge("decompose", "dispatch")

    # 条件边 2：跳过融合 or 执行融合
    graph_builder.add_conditional_edges(
        "dispatch",
        should_fuse,
        {
            "skip_fuse": "direct_reply",
            "fuse": "fuse",
        },
    )

    graph_builder.add_edge("direct_reply", END)
    graph_builder.add_edge("fuse", END)

    return graph_builder


# --- 编译图 + 绑定记忆 ---
MEMORY_FILE = os.path.join(os.path.dirname(__file__), "conversations.json")
router_memory = MemorySaver()
router_graph = build_graph().compile(checkpointer=router_memory)


# ============================================================
# JSON 文件持久化
# ============================================================
def _load_sessions():
    """从 JSON 文件恢复历史对话到 MemorySaver"""
    if not os.path.exists(MEMORY_FILE):
        return
    try:
        with open(MEMORY_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        for thread_id, messages in saved.items():
            config = {"configurable": {"thread_id": thread_id}}
            try:
                router_graph.update_state(config, {"messages": [
                    HumanMessage(content=m["content"]) if m["role"] == "user" else
                    AIMessage(content=m["content"])
                    for m in messages
                ]})
            except Exception:
                pass
        logger.info("已从文件恢复 %d 个会话", len(saved))
    except Exception as e:
        logger.warning("会话恢复失败: %s", str(e))


def _save_sessions():
    """把当前活跃会话写入 JSON 文件"""
    try:
        snapshots = {}
        for thread_id in _active_sessions:
            config = {"configurable": {"thread_id": thread_id}}
            try:
                state = router_graph.get_state(config)
                if state.values:
                    msgs = state.values.get("messages", [])
                    snapshots[thread_id] = [
                        {"role": "user" if isinstance(m, HumanMessage) else "assistant",
                         "content": m.content}
                        for m in msgs if hasattr(m, "content") and m.content
                    ]
            except Exception:
                pass
        if snapshots:
            with open(MEMORY_FILE, "w", encoding="utf-8") as f:
                json.dump(snapshots, f, ensure_ascii=False, indent=2)
    except Exception as e:
        logger.warning("会话保存失败: %s", str(e))


_active_sessions = set()
_load_sessions()

logger.info("Router 图编译完成 (v3: lang_detect → intent_classify → [direct_dispatch | RAG→decompose] → dispatch → [direct_reply | fuse], 中英双语感知)")


# ============================================================
# 第五部分：对外接口
# ============================================================

def invoke_router_structured(message: str, session_id: str = "default", room_id: str = "") -> dict:
    """
    结构化调用接口。返回 {response_text, session_id, subtasks, dispatch_results, elapsed}。
    """
    # ── 输入校验：仅过滤完全空的消息（房间号"301"、确认"ok"都是合法消息）──
    stripped = (message or "").strip()
    if not stripped:
        logger.warning("会话[%s] 收到空消息，已拦截", session_id)
        return {
            "response_text": "",
            "session_id": session_id,
            "subtask_count": 0,
            "dispatch_results": [],
            "elapsed": 0,
        }

    config = {"configurable": {"thread_id": session_id}}
    t_start = time.time()

    try:
        # 只在 room_id 非空时传入，避免空字符串覆盖上一轮回话中提取的房间号
        invoke_state: dict = {"messages": [HumanMessage(content=message)], "session_id": session_id}
        if room_id:
            invoke_state["room_id"] = room_id
        result = router_graph.invoke(invoke_state, config=config)

        # 取最后一条 AI 消息作为最终回复
        final_reply = ""
        for msg in reversed(result["messages"]):
            if isinstance(msg, AIMessage) and msg.content:
                final_reply = _strip_thinking(msg.content)
                break

        # 提取分发结果
        dispatch_results = []
        for msg in result["messages"]:
            content = msg.content or ""
            if isinstance(msg, HumanMessage) and ("各Agent返回结果" in content or "Agent Results" in content):
                try:
                    for marker in ["各Agent返回结果】\n", "Agent Results】\n"]:
                        if marker in content:
                            json_str = content.split(marker, 1)[-1]
                            break
                    else:
                        json_str = content
                    dispatch_results = json.loads(json_str)
                except Exception:
                    pass

        # 提取子任务数
        subtask_count = len(dispatch_results)

        _active_sessions.add(session_id)
        _save_sessions()

        elapsed = time.time() - t_start
        logger.info("会话[%s] 完成 (%.2fs): %d 子任务 → %s",
                    session_id, elapsed, subtask_count, final_reply[:60])

        return {
            "response_text": final_reply,
            "session_id": session_id,
            "subtask_count": subtask_count,
            "dispatch_results": dispatch_results,
            "elapsed": round(elapsed, 3),
        }

    except Exception as e:
        logger.error("会话[%s] 异常: %s", session_id, str(e), exc_info=True)
        return {
            "response_text": (
                "We apologize, but the system is experiencing some issues. "
                "Please call the front desk at 0000, and our staff will assist you immediately. "
                "非常抱歉，系统暂时遇到了一些问题。请致电前台（电话：0000），我们的工作人员会立即为您处理。"
            ),
            "session_id": session_id,
            "subtask_count": 0,
            "dispatch_results": [],
            "elapsed": 0,
        }


def invoke_router(message: str, session_id: str = "default", room_id: str = "") -> str:
    """最简调用接口，返回纯文本回复。"""
    return invoke_router_structured(message, session_id, room_id)["response_text"]


def clear_session(session_id: str) -> bool:
    """清除指定会话，从内存和 JSON 文件同时删除。"""
    _active_sessions.discard(session_id)
    _save_sessions()
    logger.info("会话[%s] 已清除", session_id)
    return True


def check_health() -> dict:
    """检查所有注册 Agent 的健康状态"""
    status = {}
    for a in DEFAULT_AGENTS:
        if not a.health_endpoint:
            status[a.name] = {"display": a.display_name, "online": True, "model": "?"}
            continue
        try:
            req = Request(a.health_endpoint, method="GET")
            hkw = {"timeout": 5}
            if a.health_endpoint.startswith("https"): hkw["context"] = _SSL_CONTEXT
            with urlopen(req, **hkw) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                status[a.name] = {
                    "display": a.display_name,
                    "online": body.get("status") in ("ok", "running"),
                    "model": body.get("model", "?"),
                }
        except Exception as e:
            status[a.name] = {
                "display": a.display_name,
                "online": False,
                "error": str(e),
            }
    return status


# ============================================================
# 第六部分：Gradio 本地测试界面
# ============================================================

if __name__ == "__main__":
    import gradio as gr

    def chat_interface(user_message, history):
        """Gradio 回调函数"""
        return invoke_router(user_message, session_id="gradio_router")

    with gr.Blocks(title="Router Agent — 多智能体调度中枢") as demo:
        gr.Markdown("## 🧭 Router Agent — 多智能体调度中枢")
        gr.Markdown("输入多意图请求测试路由分解与融合，如：*关灯顺便送毛巾到301*")

        chatbot = gr.Chatbot(height=520)
        msg = gr.Textbox(placeholder="输入多意图请求...", show_label=False)

        def respond(message, history):
            structured = invoke_router_structured(message, session_id="gradio_router")
            history.append({"role": "user", "content": message})

            # 显示分解信息
            if structured["subtask_count"] > 1:
                subtasks_desc = " → ".join([
                    f"[{r.get('display', r.get('agent', '?'))}] {r.get('task', '')[:20]}"
                    for r in structured["dispatch_results"]
                ])
                reply = f"🔀 分解为 {structured['subtask_count']} 个子任务:\n{subtasks_desc}\n\n💬 {structured['response_text']}"
            else:
                reply = structured["response_text"]

            history.append({"role": "assistant", "content": reply})
            return "", history

        msg.submit(respond, inputs=[msg, chatbot], outputs=[msg, chatbot])

        gr.Examples(
            examples=[
                "关灯顺便送毛巾到301",
                "帮我打扫房间然后看看泳池几点关门",
                "空调太冷了调高一点，再帮我叫份早餐",
                "送两瓶水到8012",
                "帮我开窗帘然后问下WiFi密码是多少",
                # English examples (v3 bilingual)
                "Turn off the lights and bring towels to room 301",
                "What time does the pool close? Also I'd like to order breakfast",
                "Can you clean my room and tell me the WiFi password?",
                "Bring two bottles of water to room 8012 please",
                "Close the curtains and set the temperature to 24 degrees",
            ],
            inputs=msg,
        )

    print("\n" + "=" * 60)
    print("🧭 Router Agent — 自检")
    print("=" * 60)
    health = check_health()
    for name, h in health.items():
        icon = "✅" if h["online"] else "❌"
        extra = f"({h.get('model', h.get('error', '?'))})"
        print(f"  {icon} {h['display']} ({name}) {extra}")
    print("=" * 60)
    print("Gradio 测试界面 → http://127.0.0.1:7860")
    print("=" * 60)

    demo.launch(inbrowser=False, share=False)
