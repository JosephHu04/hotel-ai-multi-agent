import base64
import binascii
import json
import logging
import struct
from pathlib import Path
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import iterate_in_threadpool, run_in_threadpool

from app.config import settings
from app.schemas import ASRResponse, ChatResponse, ConfigResponse, HealthResponse, TextChatRequest, TTSRequest, TTSResponse
from app.services.asr import FunASRService
from app.services.llm import HttpChatClient
from app.services.text_postprocess import (
    LANGUAGE_SPECS,
    detect_language,
    get_language_spec,
)
from app.services.tts import CosyVoiceService


APP_ROOT = Path(__file__).resolve().parents[1]
STATIC_DIR = APP_ROOT / "static"
logger = logging.getLogger("hotel_voice_agent")

app = FastAPI(title="Hotel ASR-TTS Agent")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

asr_service = FunASRService(settings)
tts_service = CosyVoiceService(settings)
llm_client = HttpChatClient(settings)
conversation_store: dict[str, list[dict[str, str]]] = {}


@app.on_event("startup")
def startup_warmup_models():
    logger.info("warming up ASR model")
    asr_service.prewarm()
    logger.info("warming up TTS model and speaker cache")
    tts_service.prewarm(
        spec for key, spec in LANGUAGE_SPECS.items()
        if key != "auto"
    )
    logger.info("ASR and TTS warmup complete")


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/config", response_model=ConfigResponse)
def config():
    return ConfigResponse(
        chat_api_url=settings.chat_api_url,
        languages={key: spec.label for key, spec in LANGUAGE_SPECS.items()},
        asr_model_dir=str(settings.asr_model_dir),
        tts_model_dir=str(settings.tts_model_dir),
        tts_prompt_wav=str(settings.tts_prompt_wav),
    )


@app.get("/api/health", response_model=HealthResponse)
def health():
    return HealthResponse(
        status="ok",
        asr_model_exists=settings.asr_model_dir.exists(),
        tts_model_exists=settings.tts_model_dir.exists(),
        tts_prompt_exists=settings.tts_prompt_wav.exists(),
    )


@app.post("/api/chat/text", response_model=ChatResponse)
def chat_text(request: TextChatRequest):
    return _handle_turn(
        session_id=request.session_id or "default",
        transcript=request.text,
        language_key="auto",
        enable_tts=request.enable_tts,
    )


@app.post("/api/chat/audio", response_model=ChatResponse)
async def chat_audio(
    audio: UploadFile = File(...),
    language: str = Form("auto"),
    session_id: str = Form("default"),
    enable_tts: bool = Form(True),
):
    language_spec = get_language_spec(language)
    wav_bytes = await audio.read()
    try:
        transcript = asr_service.transcribe_wav_bytes(wav_bytes, language_spec)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ASR 识别失败: {exc}") from exc
    if not transcript:
        raise HTTPException(status_code=400, detail="没有识别到有效语音")
    return _handle_turn(
        session_id=session_id or "default",
        transcript=transcript,
        language_key="auto",
        enable_tts=enable_tts,
    )


@app.post("/api/asr", response_model=ASRResponse)
async def asr_transcribe(audio: UploadFile = File(...)):
    """纯语音识别接口：上传音频文件，返回识别文字。

    前端应先使用 AudioContext + encodeWav 将录音转成 16k wav 再上传，
    避免服务端依赖 ffmpeg 做格式转换。
    """
    wav_bytes = await audio.read()
    if not wav_bytes:
        raise HTTPException(status_code=400, detail="音频数据为空")

    try:
        # 使用 neutral spec（不做 asr_hint 语言限定），让 ASR 模型自动识别
        neutral_spec = get_language_spec("auto")
        transcript = asr_service.transcribe_wav_bytes(wav_bytes, neutral_spec)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ASR 识别失败: {exc}") from exc

    if not transcript:
        raise HTTPException(status_code=400, detail="没有识别到有效语音")

    # 用文本后处理模块做语言检测
    detection = detect_language(transcript)
    return ASRResponse(
        transcript=transcript,
        language=detection.key,
        confidence=round(detection.confidence, 4),
    )


@app.post("/api/tts", response_model=TTSResponse)
def tts_synthesize(request: TTSRequest):
    """纯语音合成接口：输入文字，返回 WAV base64。

    language=auto 时会对 text 做语言检测以选择合适的播报风格。
    """
    text = (request.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text 不能为空")

    language_spec = get_language_spec(request.language)
    if (request.language or "auto").lower() == "auto":
        detection = detect_language(text)
        language_spec = get_language_spec(detection.key)

    try:
        wav_bytes, sample_rate = tts_service.synthesize_wav(text, language_spec)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"TTS 合成失败: {exc}") from exc

    if not wav_bytes:
        raise HTTPException(status_code=500, detail="TTS 合成结果为空")

    return TTSResponse(
        audio_base64=base64.b64encode(wav_bytes).decode("ascii"),
        audio_mime="audio/wav",
        sample_rate=sample_rate,
        language=language_spec.key,
    )


@app.post("/api/tts/stream")
async def tts_synthesize_stream(request: TTSRequest):
    """流式语音合成：4 字节 sample_rate 头 + PCM s16le 流。

    边合成边推送。前端收到第一块 PCM 即可开始播放，无需等全文合成完。
    格式：uint32le sample_rate + raw PCM s16le ...
    """
    text = (request.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text 不能为空")

    language_spec = get_language_spec(request.language)
    if (request.language or "auto").lower() == "auto":
        detection = detect_language(text)
        language_spec = get_language_spec(detection.key)

    async def generate_async():
        stream_iter = tts_service.synthesize_pcm_stream(text, language_spec)
        first_chunk = True
        async for pcm_bytes, sample_rate in iterate_in_threadpool(stream_iter):
            if first_chunk:
                # 4 字节小端 uint32 = 采样率
                yield struct.pack("<I", sample_rate)
                first_chunk = False
            yield pcm_bytes

    return StreamingResponse(
        generate_async(),
        media_type="application/octet-stream",
    )


@app.post("/api/session/new")
def new_session():
    session_id = uuid4().hex
    conversation_store[session_id] = []
    return {"session_id": session_id}


@app.post("/api/session/{session_id}/reset")
def reset_session(session_id: str):
    conversation_store[session_id] = []
    return {"session_id": session_id, "status": "reset"}


@app.websocket("/api/chat/ws")
async def chat_ws(websocket: WebSocket):
    await websocket.accept()
    try:
        payload = await websocket.receive_json()
        await _handle_ws_turn(websocket, payload)
    except WebSocketDisconnect:
        return
    except Exception as exc:
        try:
            await websocket.send_json({"type": "error", "detail": str(exc)})
        except RuntimeError:
            pass
    finally:
        try:
            await websocket.close()
        except RuntimeError:
            pass


def _handle_turn(session_id: str, transcript: str, language_key: str, enable_tts: bool) -> ChatResponse:
    turn_started = perf_counter()
    clean_transcript = transcript.strip()
    language_spec, reply, llm_elapsed = _prepare_reply(session_id, clean_transcript, language_key)

    audio_base64 = None
    sample_rate = None
    tts_elapsed = 0.0
    if enable_tts:
        try:
            tts_started = perf_counter()
            wav_bytes, sample_rate = tts_service.synthesize_wav(reply, language_spec)
            tts_elapsed = perf_counter() - tts_started
            if wav_bytes:
                audio_base64 = base64.b64encode(wav_bytes).decode("ascii")
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"TTS 合成失败: {exc}") from exc

    _log_turn_finished(
        mode="http",
        session_id=session_id,
        transcript=clean_transcript,
        language=language_spec.key,
        reply=reply,
        llm_elapsed=llm_elapsed,
        tts_elapsed=tts_elapsed,
        total_elapsed=perf_counter() - turn_started,
    )

    return ChatResponse(
        session_id=session_id,
        language=language_spec.key,
        transcript=clean_transcript,
        reply=reply,
        audio_base64=audio_base64,
        sample_rate=sample_rate,
    )


async def _handle_ws_turn(websocket: WebSocket, payload: dict):
    turn_started = perf_counter()
    session_id = payload.get("session_id") or "default"
    enable_tts = bool(payload.get("enable_tts", True))
    request_type = (payload.get("type") or "text").lower()

    if request_type == "audio":
        await websocket.send_json({"type": "status", "text": "正在识别语音"})
        transcript = await _ws_transcribe_audio(payload)
        transcript_meta = "语音识别"
    else:
        transcript = (payload.get("text") or "").strip()
        transcript_meta = "文本输入"

    if not transcript:
        await websocket.send_json({"type": "error", "detail": "输入内容为空"})
        return

    await websocket.send_json({
        "type": "transcript",
        "transcript": transcript,
        "meta": transcript_meta,
    })

    await websocket.send_json({"type": "status", "text": "正在请求 LLM"})
    language_spec, reply, llm_elapsed = await run_in_threadpool(_prepare_reply, session_id, transcript, "auto")
    await websocket.send_json({
        "type": "reply",
        "session_id": session_id,
        "language": language_spec.key,
        "reply": reply,
    })

    if enable_tts:
        await websocket.send_json({"type": "status", "text": "正在合成语音"})
        audio_started = False
        tts_started = perf_counter()
        first_audio_elapsed = None
        stream_iter = tts_service.synthesize_pcm_stream(reply, language_spec)
        async for pcm_bytes, sample_rate in iterate_in_threadpool(stream_iter):
            if not audio_started:
                first_audio_elapsed = perf_counter() - tts_started
                await websocket.send_json({
                    "type": "audio_start",
                    "sample_rate": sample_rate,
                    "audio_format": "pcm_s16le",
                })
                audio_started = True
            await websocket.send_bytes(pcm_bytes)
        if audio_started:
            await websocket.send_json({"type": "audio_done"})
        tts_elapsed = perf_counter() - tts_started
    else:
        tts_elapsed = 0.0
        first_audio_elapsed = None

    _log_turn_finished(
        mode="ws",
        session_id=session_id,
        transcript=transcript,
        language=language_spec.key,
        reply=reply,
        llm_elapsed=llm_elapsed,
        tts_elapsed=tts_elapsed,
        total_elapsed=perf_counter() - turn_started,
        first_audio_elapsed=first_audio_elapsed,
    )

    await websocket.send_json({
        "type": "done",
        "session_id": session_id,
        "language": language_spec.key,
    })


async def _ws_transcribe_audio(payload: dict) -> str:
    audio_base64 = payload.get("audio_base64") or ""
    try:
        wav_bytes = base64.b64decode(audio_base64)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("音频数据不是有效的 base64") from exc
    if not wav_bytes:
        raise ValueError("没有收到音频数据")

    language_spec = get_language_spec(payload.get("language") or "auto")
    try:
        return await run_in_threadpool(asr_service.transcribe_wav_bytes, wav_bytes, language_spec)
    except Exception as exc:
        raise RuntimeError(f"ASR 识别失败: {exc}") from exc


def _prepare_reply(session_id: str, transcript: str, language_key: str):
    transcript = transcript.strip()
    if not transcript:
        raise HTTPException(status_code=400, detail="输入内容为空")
    detection = detect_language(transcript) if (language_key or "auto").lower() == "auto" else None
    language_spec = get_language_spec(detection.key if detection else language_key)

    # 发给 Router 的消息：直接使用 ASR 原文，不做任何语言指令包装。
    # Router 有自己的语言检测和 follow-up 判断逻辑，
    # 包装前缀会污染 Router 对短房号/确认词的识别。
    # Router 通过 session_id 自行管理对话历史。
    message = transcript

    try:
        llm_started = perf_counter()
        reply = llm_client.chat(session_id, message)
        llm_elapsed = perf_counter() - llm_started
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    # 本地保留一份历史用于日志/调试（Router 服务端自行管理对话上下文）
    history = conversation_store.setdefault(session_id, [])
    history.extend([
        {"role": "user", "content": transcript},
        {"role": "assistant", "content": reply},
    ])
    max_messages = max(settings.max_history_turns * 2, 2)
    if len(history) > max_messages:
        del history[:-max_messages]

    return language_spec, reply, llm_elapsed


def _log_turn_finished(
    mode: str,
    session_id: str,
    transcript: str,
    language: str,
    reply: str,
    llm_elapsed: float,
    tts_elapsed: float,
    total_elapsed: float,
    first_audio_elapsed: float | None = None,
):
    first_audio_text = "n/a" if first_audio_elapsed is None else f"{first_audio_elapsed:.2f}s"
    logger.info(
        "turn complete mode=%s session=%s language=%s llm=%.2fs tts=%.2fs first_audio=%s total=%.2fs",
        mode,
        session_id,
        language,
        llm_elapsed,
        tts_elapsed,
        first_audio_text,
        total_elapsed,
    )
    logger.info("user: %s", transcript)
    logger.info("assistant: %s", reply)
