import base64
import logging
from time import perf_counter

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from voice_service.config import settings
from voice_service.language import LANGUAGE_SPECS, detect_language_spec, get_language_spec
from voice_service.schemas import AsrResponse, ConfigResponse, HealthResponse, TtsRequest, TtsResponse
from voice_service.services.asr import FunASRService
from voice_service.services.tts import CosyVoiceService


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] VoiceService - %(message)s",
)
logger = logging.getLogger("VoiceService")

app = FastAPI(
    title="Hotel ASR/TTS Voice Service",
    description="ASR and TTS only. Router Agent is not included in this service.",
    version="1.0.0",
)

allow_origins = ["*"] if settings.allowed_origins.strip() == "*" else [
    item.strip() for item in settings.allowed_origins.split(",") if item.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

asr_service = FunASRService(settings)
tts_service = CosyVoiceService(settings)


@app.on_event("startup")
def startup_warmup_models() -> None:
    if not settings.preload:
        logger.info("model preload disabled")
        return
    if settings.asr_enabled:
        logger.info("warming up ASR model")
        asr_service.prewarm()
    if settings.tts_enabled:
        logger.info("warming up TTS model and speaker cache")
        tts_service.prewarm(spec for key, spec in LANGUAGE_SPECS.items() if key != "auto")
    logger.info("voice service warmup complete")


@app.get("/")
def root():
    return {
        "service": "Hotel ASR/TTS Voice Service",
        "docs": "/docs",
        "health": "/api/health",
        "asr": "/api/asr",
        "tts": "/api/tts",
    }


@app.get("/api/health", response_model=HealthResponse)
def health():
    return HealthResponse(
        status="ok",
        asr_enabled=settings.asr_enabled,
        tts_enabled=settings.tts_enabled,
        asr_model_exists=settings.asr_model_dir.exists(),
        asr_repo_exists=settings.asr_repo_dir.exists(),
        tts_model_exists=settings.tts_model_dir.exists(),
        cosyvoice_root_exists=settings.cosyvoice_root.exists(),
        tts_prompt_exists=settings.tts_prompt_wav.exists(),
        device=settings.device,
        asr_device=settings.asr_device,
    )


@app.get("/api/config", response_model=ConfigResponse)
def config():
    return ConfigResponse(
        languages={key: spec.label for key, spec in LANGUAGE_SPECS.items()},
        asr_model_dir=str(settings.asr_model_dir),
        asr_repo_dir=str(settings.asr_repo_dir),
        tts_model_dir=str(settings.tts_model_dir),
        cosyvoice_root=str(settings.cosyvoice_root),
        tts_prompt_wav=str(settings.tts_prompt_wav),
        tts_mode=settings.tts_mode,
    )


@app.post("/api/asr", response_model=AsrResponse)
async def asr(
    audio: UploadFile = File(...),
    language: str = Form("auto"),
):
    if not settings.asr_enabled:
        raise HTTPException(status_code=503, detail="ASR service is disabled")
    language_spec = get_language_spec(language)
    audio_bytes = await audio.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="empty audio file")

    started = perf_counter()
    try:
        text, detected_language = asr_service.transcribe_audio_bytes(
            audio_bytes,
            language_spec,
            filename=audio.filename,
            content_type=audio.content_type,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ASR failed: {exc}") from exc

    elapsed_ms = int((perf_counter() - started) * 1000)
    logger.info("ASR complete language=%s elapsed=%dms text=%s", detected_language, elapsed_ms, text[:80])
    return AsrResponse(text=text, language=detected_language, elapsed_ms=elapsed_ms)


@app.post("/api/tts", response_model=TtsResponse)
def tts(request: TtsRequest):
    if not settings.tts_enabled:
        raise HTTPException(status_code=503, detail="TTS service is disabled")
    language_spec = _resolve_tts_language(request.text, request.language)

    started = perf_counter()
    try:
        wav_bytes, sample_rate = tts_service.synthesize_wav(request.text, language_spec)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"TTS failed: {exc}") from exc

    elapsed_ms = int((perf_counter() - started) * 1000)
    audio_base64 = base64.b64encode(wav_bytes).decode("ascii") if wav_bytes else None
    logger.info("TTS complete language=%s elapsed=%dms chars=%d", language_spec.key, elapsed_ms, len(request.text))
    return TtsResponse(
        audio_base64=audio_base64,
        sample_rate=sample_rate,
        language=language_spec.key,
        elapsed_ms=elapsed_ms,
    )


@app.post("/api/tts/file")
def tts_file(request: TtsRequest):
    if not settings.tts_enabled:
        raise HTTPException(status_code=503, detail="TTS service is disabled")
    language_spec = _resolve_tts_language(request.text, request.language)

    try:
        wav_bytes, _sample_rate = tts_service.synthesize_wav(request.text, language_spec)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"TTS failed: {exc}") from exc

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={"Content-Disposition": 'inline; filename="tts.wav"'},
    )


def _resolve_tts_language(text: str, language: str):
    requested = get_language_spec(language)
    if requested.key == "auto":
        return detect_language_spec(text)
    return requested

