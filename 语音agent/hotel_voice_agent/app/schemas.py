from typing import Optional

from pydantic import BaseModel, Field


SUPPORTED_LANGUAGES = ("auto", "zh", "en", "yue")


class TextChatRequest(BaseModel):
    text: str = Field(..., min_length=1)
    language: str = "auto"
    session_id: str = "default"
    enable_tts: bool = True


class ChatResponse(BaseModel):
    session_id: str
    language: str
    transcript: str
    reply: str
    audio_base64: Optional[str] = None
    audio_mime: str = "audio/wav"
    sample_rate: Optional[int] = None


class ConfigResponse(BaseModel):
    chat_api_url: str
    languages: dict[str, str]
    asr_model_dir: str
    tts_model_dir: str
    tts_prompt_wav: str


class HealthResponse(BaseModel):
    status: str
    asr_model_exists: bool
    tts_model_exists: bool
    tts_prompt_exists: bool


# ── 纯语音能力接口 schemas ──

class ASRResponse(BaseModel):
    """/api/asr 返回"""
    transcript: str = Field(..., description="识别出的文字")
    language: str = Field(default="zh", description="检测到的语言 zh/en/yue")
    confidence: Optional[float] = Field(default=None, description="识别置信度（可选）")


class TTSRequest(BaseModel):
    """/api/tts 请求"""
    text: str = Field(..., min_length=1, description="需要合成语音的文字")
    language: str = Field(default="auto", description="语言 auto/zh/en/yue")


class TTSResponse(BaseModel):
    """/api/tts 返回"""
    audio_base64: str = Field(..., description="WAV 音频的 base64 编码")
    audio_mime: str = Field(default="audio/wav", description="音频 MIME 类型")
    sample_rate: int = Field(default=24000, description="音频采样率")
    language: str = Field(default="zh", description="实际使用的语言")
