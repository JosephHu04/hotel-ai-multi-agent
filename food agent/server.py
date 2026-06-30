#!/usr/bin/env python3
"""
点餐 Agent HTTP API — 供酒店 Agent 系统内部调用。
启动: python server.py --port 8000
接口: POST /api/chat
"""
import sys, os, json, time, threading
from pathlib import Path
from datetime import datetime, timedelta
from dotenv import load_dotenv

env_path = Path(__file__).parent / ".env"
if env_path.exists():
    load_dotenv(env_path)

sys.path.insert(0, str(Path(__file__).parent))

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import uvicorn

from menu import MenuService
from cart import Cart
from agent import OrderAgent

app = FastAPI(title="酒店点餐 Agent", version="1.0")

MODEL = os.getenv("OLLAMA_MODEL", "qwen3:4b-instruct")
BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1")
_sessions: dict[str, OrderAgent] = {}
_sessions_lock = threading.Lock()
SESSION_TTL = timedelta(minutes=30)

LOG_DIR = Path(__file__).parent / "logs"
LOG_DIR.mkdir(exist_ok=True)


def _cleanup_expired():
    """删除超过 TTL 的空闲 session。"""
    now = datetime.now()
    with _sessions_lock:
        expired = [sid for sid, a in _sessions.items()
                   if hasattr(a, '_last_active') and now - a._last_active > SESSION_TTL]
        for sid in expired:
            del _sessions[sid]


def get_session(sid: str) -> OrderAgent:
    _cleanup_expired()
    with _sessions_lock:
        if sid not in _sessions:
            _sessions[sid] = _new_agent()
        return _sessions[sid]


class ChatRequest(BaseModel):
    message: str = ""      # food-engine 用的字段名
    user_input: str = ""   # 兼容旧字段名
    session_id: str = "default"
    reset: bool = False

    def get_input(self) -> str:
        return self.message or self.user_input


class ChatResponse(BaseModel):
    response: str
    reply: str
    cart_count: int
    cart_total: float
    cart_items: list[dict] = []
    session_id: str


def _new_agent():
    menu = MenuService()
    cart = Cart(menu)
    a = OrderAgent(api_key="ollama", menu=menu, cart=cart, model=MODEL, base_url=BASE_URL)
    a.verbose = False
    a._last_active = datetime.now()
    return a


@app.post("/api/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    # ping/pong 快速通道 — 编排层心跳不走Agent，不写日志
    msg = req.get_input().strip().lower()
    if msg in ("ping",):
        return ChatResponse(response="pong", reply="pong", cart_count=0, cart_total=0.0, session_id=req.session_id)
    a = get_session(req.session_id)
    a._last_active = datetime.now()
    if req.reset:
        a.reset()
    try:
        start_time = datetime.now()
        reply = a.chat(req.get_input())
        elapsed = (datetime.now() - start_time).total_seconds()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    # 持久化日志
    log_file = LOG_DIR / f"{datetime.now().strftime('%Y-%m-%d')}.jsonl"
    with open(log_file, "a", encoding="utf-8") as f:
        f.write(json.dumps({
            "time": start_time.isoformat(timespec="seconds"),
            "session_id": req.session_id,
            "user_input": req.get_input(),
            "reply": reply,
            "cart_count": a.cart.count,
            "cart_total": round(a.cart.total, 2),
            "model": MODEL,
            "elapsed_s": round(elapsed, 2),
        }, ensure_ascii=False) + "\n")
    return ChatResponse(
        response=reply,
        reply=reply,
        cart_count=a.cart.count,
        cart_total=round(a.cart.total, 2),
        cart_items=a.cart.cart_info(),
        session_id=req.session_id,
    )


@app.get("/api/health")
async def health():
    with _sessions_lock:
        n = len(_sessions)
    return {"status": "ok", "model": MODEL, "sessions": n}


if __name__ == "__main__":
    port = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[1] == "--port" else 8000
    print(f"启动服务: http://0.0.0.0:{port}")
    print(f"API 文档: http://0.0.0.0:{port}/docs")
    uvicorn.run(app, host="0.0.0.0", port=port)
