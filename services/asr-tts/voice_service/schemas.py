from typing import Optional

from pydantic import BaseModel, Field


SUPPORTED_LANGUAGES = ("auto", "zh", "en", "yue")


class HealthResponse(BaseModel):
    status: str
    asr_enabled: bool
    tts_enabled: bool
    asr_model_exists: bool
    asr_repo_exists: bool
    tts_model_exists: bool
    cosyvoice_root_exists: bool
    tts_prompt_exists: bool
    device: str
    asr_device: str


class ConfigResponse(BaseModel):
    languages: dict[str, str]
    asr_model_dir: str
    asr_repo_dir: str
    tts_model_dir: str
    cosyvoice_root: str
    tts_prompt_wav: str
    tts_mode: str


class AsrResponse(BaseModel):
    ok: bool = True
    text: str
    language: str
    elapsed_ms: int


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1)
    language: str = "auto"


class TtsResponse(BaseModel):
    ok: bool = True
    audio_base64: Optional[str] = None
    audio_mime: str = "audio/wav"
    sample_rate: int
    language: str
    elapsed_ms: int

