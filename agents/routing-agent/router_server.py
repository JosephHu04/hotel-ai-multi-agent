"""
Router Agent — FastAPI 服务器
=============================================
启动方式:
    python router_server.py

接口:
    POST   /api/chat             — 总对话接口（Router 调度所有 Agent）
    GET    /api/health           — 健康检查
    GET    /api/sessions         — 活跃会话列表
    DELETE /api/sessions/{id}    — 清除会话
"""
import os
import sys
import logging
import time
import json
from contextlib import asynccontextmanager
from collections import deque

# 确保可以 import router_agent
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import httpx
from fastapi import FastAPI, HTTPException, Request, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, StreamingResponse
from pydantic import BaseModel, Field

from router_agent import invoke_router, invoke_router_structured, clear_session, check_health, DEFAULT_AGENTS

# Voice Agent 地址（ASR/TTS 服务）
VOICE_AGENT_BASE = os.getenv("VOICE_AGENT_BASE", "http://localhost:9000")

# ==========================================
# 日志
# ==========================================
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] RouterServer - %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("RouterServer")

# 最近 500 条调用日志
recent_logs = deque(maxlen=500)


def _add_log(session_id, message, reply, subtask_count, elapsed, dispatch_results=None, room_id="", language=""):
    # 从 dispatch_results 提取各 Agent 的耗时和状态
    agent_details = []
    for r in (dispatch_results or []):
        agent_details.append({
            "agent": r.get("agent", "?"),
            "display": r.get("display", "?"),
            "success": r.get("success", False),
            "elapsed": r.get("elapsed", 0),
            "task": (r.get("task", "") or "")[:40],
        })
    recent_logs.append({
        "time": time.strftime("%H:%M:%S"),
        "session": session_id,
        "room": room_id or "-",
        "lang": language or "?",
        "input": message[:120],
        "reply": reply[:120],
        "subtasks": subtask_count,
        "agents": agent_details,
        "elapsed": f"{elapsed:.1f}s",
        "elapsed_ms": round(elapsed * 1000),
    })


# ==========================================
# 数据模型
# ==========================================

class ChatRequest(BaseModel):
    """对话请求"""
    message: str = Field(..., description="客人消息", min_length=1, max_length=2000)
    session_id: str = Field(default="default", description="会话标识，建议用房间号")
    room_id: str = Field(default="", description="房间号（可选，帮助 Router 理解上下文）")


class ChatResponse(BaseModel):
    """对话响应 — Router 版本"""
    response: str = Field(..., description="Router 融合后的自然语言回复")
    session_id: str = Field(..., description="会话标识（回传）")
    subtask_count: int = Field(default=0, description="分解出的子任务数")
    dispatch_results: list[dict] = Field(default_factory=list, description="各 Agent 的返回详情")


class HealthResponse(BaseModel):
    """健康检查响应"""
    status: str
    agent: str
    model: str
    agents_available: list[str]


# ==========================================
# FastAPI 应用 & 生命周期
# ==========================================

@asynccontextmanager
async def lifespan(app: FastAPI):
    """启动 / 关闭时的钩子"""
    logger.info("=" * 50)
    logger.info("🧭 Router Agent 服务器启动")
    logger.info("   已注册 Agent:")
    for a in DEFAULT_AGENTS:
        logger.info("     • %s (%s) → %s", a.display_name, a.name, a.endpoint)
    logger.info("=" * 50)
    yield
    logger.info("Router 服务器已关闭")


app = FastAPI(
    title="Hotel Router Agent",
    description="酒店智能语音助手 — Router 调度中枢，协调客房、点餐、控制、问询四个专业 Agent",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS — 允许语音 Agent / 前端从任何来源调用
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==========================================
# API 端点
# ==========================================

@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: ChatRequest):
    """
    核心对话接口 — Router 调度所有专业 Agent。

    语音 Agent 将 STT 后的文字 POST 到此端点，
    Router 自动分解多意图、并行调 Agent、融合回复。
    """
    logger.info("会话[%s] 收到: %s", request.session_id, request.message[:100])

    t0 = time.time()
    try:
        structured = invoke_router_structured(
            message=request.message,
            session_id=request.session_id,
            room_id=request.room_id,
        )
    except Exception as e:
        logger.error("会话[%s] 处理失败: %s", request.session_id, str(e))
        raise HTTPException(status_code=500, detail="内部处理错误，请稍后重试")

    elapsed = time.time() - t0
    reply = structured.get("response_text", "")
    subtask_count = structured.get("subtask_count", 0)
    dispatch_results = structured.get("dispatch_results", [])

    # 检测语言
    from router_agent import detect_language
    lang = detect_language(request.message)

    _add_log(request.session_id, request.message, reply, subtask_count, elapsed,
             dispatch_results=dispatch_results, room_id=request.room_id, language=lang)

    return ChatResponse(
        response=reply,
        session_id=request.session_id,
        subtask_count=subtask_count,
        dispatch_results=dispatch_results,
    )


@app.get("/api/health", response_model=HealthResponse)
async def health():
    """
    健康检查接口。
    返回 Router 自身状态 + 所有子 Agent 的连通性。
    """
    agent_status = check_health()
    available = [name for name, h in agent_status.items() if h.get("online")]
    return HealthResponse(
        status="ok",
        agent="RouterAgent",
        model="qwen35-4b (vLLM)",
        agents_available=available,
    )


@app.get("/api/monitor/logs")
async def monitor_logs():
    """返回最近 200 条调用记录"""
    return {"total": len(recent_logs), "logs": list(recent_logs)}


@app.post("/api/monitor/logs/clear")
async def clear_monitor_logs():
    """清空监控日志"""
    count = len(recent_logs)
    recent_logs.clear()
    logger.info("监控日志已清空（共 %d 条）", count)
    return {"status": "ok", "message": f"已清空 {count} 条日志"}


@app.get("/api/agents")
async def list_agents():
    """列出所有注册的专业 Agent 及健康状态"""
    return check_health()


@app.get("/api/monitor/agents")
async def monitor_agents():
    """
    实时监测所有 Agent — 用 POST /api/chat 真实 ping 每个 Agent。
    浏览器跨域不能直接调内网地址，由 Router 服务端中转。
    返回每个 Agent 的在线状态 + 延迟 + 回复摘要。
    """
    import time as _time
    from urllib.request import Request, urlopen as _urlopen
    from urllib.error import URLError as _URLError, HTTPError as _HTTPError
    from concurrent.futures import ThreadPoolExecutor

    def _ping_one(a):
        t0 = _time.time()
        try:
            payload = json.dumps({"message": "ping", "session_id": "monitor"}).encode("utf-8")
            headers = {"Content-Type": "application/json; charset=utf-8"}
            if a.auth_header:
                headers["Authorization"] = a.auth_header
            req = Request(a.endpoint, data=payload, headers=headers, method="POST")
            with _urlopen(req, timeout=8) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                reply = body.get(a.response_field, "")[:40]
                ms = round((_time.time() - t0) * 1000)
                return {"name": a.name, "display": a.display_name,
                        "online": True, "latency_ms": ms, "reply_preview": reply,
                        "endpoint": a.endpoint}
        except Exception as e:
            ms = round((_time.time() - t0) * 1000)
            return {"name": a.name, "display": a.display_name,
                    "online": False, "latency_ms": ms, "error": str(e)[:100],
                    "endpoint": a.endpoint}

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(_ping_one, DEFAULT_AGENTS))

    online_count = sum(1 for r in results if r["online"])
    return {
        "total": len(results),
        "online": online_count,
        "checked_at": _time.strftime("%H:%M:%S"),
        "agents": results,
    }


@app.get("/api/sessions")
async def list_sessions():
    """列出当前活跃会话"""
    return {
        "message": "MemorySaver 模式下会话存储在内存中，重启后自动清除",
        "note": "升级为持久化存储后可查询完整会话列表",
    }


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: str):
    """清除指定会话的对话历史"""
    clear_session(session_id)
    logger.info("会话[%s] 已手动清除", session_id)
    return {"status": "ok", "message": f"会话 {session_id} 已清除"}


# ==========================================
# Voice Agent 反向代理（/voice/* → ASR/TTS 服务）
# ==========================================

@app.post("/voice/api/asr")
async def voice_asr_proxy(audio: UploadFile = File(...)):
    """代理 ASR 语音识别 → ASR/TTS 服务"""
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            files = {"audio": (audio.filename or "recording.wav", await audio.read(), audio.content_type or "audio/wav")}
            resp = await client.post(f"{VOICE_AGENT_BASE}/api/asr", files=files)
            resp.raise_for_status()
            return resp.json()
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"ASR 服务不可用: {e}")


@app.post("/voice/api/tts")
async def voice_tts_proxy(request: Request):
    """代理 TTS 语音合成（非流式）→ ASR/TTS 服务"""
    try:
        body = await request.json()
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(f"{VOICE_AGENT_BASE}/api/tts", json=body)
            resp.raise_for_status()
            return resp.json()
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"TTS 服务不可用: {e}")


@app.post("/voice/api/tts/stream")
async def voice_tts_stream_proxy(request: Request):
    """代理 TTS 流式语音合成 → ASR/TTS 服务（保留，前端已不再使用）

    边合成边推送 PCM 流：4 字节 sample_rate 头 + raw PCM s16le ...
    """
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="请求体必须是 JSON")

    async def stream_forward():
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                async with client.stream("POST", f"{VOICE_AGENT_BASE}/api/tts/stream", json=body) as resp:
                    if resp.status_code >= 400:
                        yield b""
                        return
                    async for chunk in resp.aiter_bytes():
                        yield chunk
        except httpx.HTTPError:
            yield b""

    return StreamingResponse(
        stream_forward(),
        media_type="application/octet-stream",
    )


@app.get("/voice/api/health")
async def voice_health_proxy():
    """代理 Voice Agent 健康检查"""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{VOICE_AGENT_BASE}/api/health")
            resp.raise_for_status()
            return resp.json()
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"Voice Agent 不可用: {e}")


# ==========================================
# 页面路由
# ==========================================

@app.get("/", response_class=HTMLResponse)
async def panel_page():
    """路由 Agent 聊天面板（主界面）"""
    chat_path = os.path.join(os.path.dirname(__file__), "路由agent聊天面板.html")
    if os.path.exists(chat_path):
        with open(chat_path, "r", encoding="utf-8") as f:
            return f.read()
    return "<h1>聊天面板未找到</h1>"


@app.get("/chat", response_class=HTMLResponse)
async def chat_page():
    """总对话聊天界面"""
    chat_path = os.path.join(os.path.dirname(__file__), "路由agent聊天面板.html")
    if os.path.exists(chat_path):
        with open(chat_path, "r", encoding="utf-8") as f:
            return f.read()
    return "<h1>聊天界面未找到</h1>"


@app.get("/monitor", response_class=HTMLResponse)
async def monitor_page():
    """Router 实时监控面板 — 使用内置 HTML"""
    return """<!DOCTYPE html><html lang="zh"><head><meta charset="UTF-8">
    <title>Router 监控</title><style>body{font-family:system-ui;padding:2rem;background:#1a1a2e;color:#eee}
    h1{color:#e94560} .card{background:#16213e;padding:1rem;margin:1rem 0;border-radius:8px}
    </style></head><body><h1>🧭 Router Agent 实时监控</h1>
    <div class="card"><p>监控面板可通过 <code>/api/monitor/logs</code> 获取实时数据</p>
    <p>Agent 状态: <code>/api/agents</code></p></div></body></html>"""


@app.get("/voice-panel", response_class=HTMLResponse)
async def voice_panel_page():
    """语音 Agent 控制面板 — 使用内置 HTML"""
    return """<!DOCTYPE html><html lang="zh"><head><meta charset="UTF-8">
    <title>语音控制</title><style>body{font-family:system-ui;padding:2rem;background:#1a1a2e;color:#eee}
    </style></head><body><h1>🎤 语音 Agent 控制面板</h1>
    <p>语音服务代理端点: <code>/voice/api/asr</code> | <code>/voice/api/tts</code></p>
    </body></html>"""


@app.get("/test", response_class=HTMLResponse)
async def test_page():
    """极简连通测试页"""
    return """<!DOCTYPE html><html lang="zh"><head><meta charset="UTF-8">
    <title>连通测试</title><style>body{font-family:system-ui;padding:2rem;background:#1a1a2e;color:#0f0}
    </style></head><body><h1>✅ Router Agent 运行中</h1>
    <p>API: <code>POST /api/chat</code> | 健康: <code>GET /api/health</code></p>
    </body></html>"""


# ==========================================
# 直接运行
# ==========================================

if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("ROUTER_PORT", "8080"))
    uvicorn.run(
        "router_server:app",
        host="0.0.0.0",
        port=port,
        reload=False,
        log_level="info",
    )
