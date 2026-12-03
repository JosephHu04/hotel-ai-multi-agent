import sys
import tempfile
from pathlib import Path

from voice_service.asr_postprocess import ASR_HOTWORDS, normalize_asr_text
from voice_service.config import Settings
from voice_service.language import LanguageSpec, clean_asr_text, detect_language


class FunASRService:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._model = None

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        asr_repo = str(self.settings.asr_repo_dir)
        if asr_repo not in sys.path:
            sys.path.insert(0, asr_repo)

        from funasr import AutoModel

        remote_code = self.settings.asr_repo_dir / "model.py"
        self._model = AutoModel(
            model=str(self.settings.asr_model_dir),
            trust_remote_code=True,
            remote_code=remote_code.resolve().as_posix(),
            vad_model="fsmn-vad",
            vad_kwargs={"max_single_segment_time": 30000},
            device=self.settings.asr_device,
        )

    def prewarm(self) -> None:
        self._ensure_loaded()

    def transcribe_audio_bytes(
        self,
        audio_bytes: bytes,
        language: LanguageSpec,
        filename: str | None = None,
        content_type: str | None = None,
    ) -> tuple[str, str]:
        self._ensure_loaded()
        suffix = _audio_suffix(filename, content_type)
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(audio_bytes)
                tmp_path = Path(tmp.name)

            kwargs = {
                "input": [str(tmp_path)],
                "cache": {},
                "batch_size": 1,
                "itn": True,
                "hotwords": ASR_HOTWORDS,
            }
            if language.asr_hint:
                kwargs["language"] = language.asr_hint

            result = self._model.generate(**kwargs)
            text = result[0].get("text", "") if result else ""
            text = normalize_asr_text(clean_asr_text(text), None if language.key == "auto" else language.key)
            detected = detect_language(text).key if language.key == "auto" else language.key
            return text, detected
        finally:
            if tmp_path and tmp_path.exists():
                tmp_path.unlink(missing_ok=True)


def _audio_suffix(filename: str | None, content_type: str | None) -> str:
    if filename:
        suffix = Path(filename).suffix.lower()
        if suffix:
            return suffix
    content_type = (content_type or "").lower()
    if "webm" in content_type:
        return ".webm"
    if "mpeg" in content_type or "mp3" in content_type:
        return ".mp3"
    if "ogg" in content_type:
        return ".ogg"
    if "wav" in content_type or "wave" in content_type:
        return ".wav"
    return ".wav"

