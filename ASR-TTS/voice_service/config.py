from dataclasses import dataclass
from pathlib import Path
import os


PACKAGE_ROOT = Path(__file__).resolve().parents[1]


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv(PACKAGE_ROOT / ".env")


def _as_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _env_path(name: str, default: Path) -> Path:
    value = os.getenv(name)
    if not value:
        return default.resolve()
    path = Path(value).expanduser()
    if not path.is_absolute():
        path = PACKAGE_ROOT / path
    return path.resolve()


@dataclass(frozen=True)
class Settings:
    package_root: Path = PACKAGE_ROOT
    host: str = os.getenv("VOICE_HOST", "0.0.0.0")
    port: int = int(os.getenv("VOICE_PORT", "9000"))

    preload: bool = _as_bool(os.getenv("VOICE_PRELOAD"), True)
    asr_enabled: bool = _as_bool(os.getenv("VOICE_ASR_ENABLED"), True)
    tts_enabled: bool = _as_bool(os.getenv("VOICE_TTS_ENABLED"), True)

    asr_repo_dir: Path = _env_path("VOICE_ASR_REPO_DIR", PACKAGE_ROOT / "models" / "funasr" / "Fun-ASR")
    asr_model_dir: Path = _env_path(
        "VOICE_ASR_MODEL_DIR",
        PACKAGE_ROOT / "models" / "funasr" / "FunAudioLLM" / "Fun-ASR-Nano-2512",
    )
    cosyvoice_root: Path = _env_path(
        "VOICE_COSYVOICE_ROOT",
        PACKAGE_ROOT / "models" / "cosyvoice" / "CosyVoice",
    )
    tts_model_dir: Path = _env_path(
        "VOICE_TTS_MODEL_DIR",
        PACKAGE_ROOT / "models" / "cosyvoice" / "pretrained_models" / "Fun-CosyVoice3-0.5B",
    )
    tts_prompt_wav: Path = _env_path(
        "VOICE_TTS_PROMPT_WAV",
        PACKAGE_ROOT / "models" / "cosyvoice" / "CosyVoice" / "asset" / "zero_shot_prompt.wav",
    )
    tts_prompt_text: str = os.getenv("VOICE_TTS_PROMPT_TEXT", "希望你以后能够做的比我还好呦")
    tts_mode: str = os.getenv("VOICE_TTS_MODE", "instruct2")
    tts_cache_enabled: bool = _as_bool(os.getenv("VOICE_TTS_CACHE_ENABLED"), True)
    tts_cache_prefix: str = os.getenv("VOICE_TTS_CACHE_PREFIX", "hotel_voice")

    device: str = os.getenv("VOICE_DEVICE", "cuda:0")
    asr_device: str = os.getenv("VOICE_ASR_DEVICE", os.getenv("VOICE_DEVICE", "cuda:0"))
    allowed_origins: str = os.getenv("VOICE_ALLOWED_ORIGINS", "*")


settings = Settings()
