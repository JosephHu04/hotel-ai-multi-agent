import hashlib
import io
import sys
import threading
import wave
from collections.abc import Iterable, Iterator

import numpy as np

from voice_service.config import Settings
from voice_service.language import LanguageSpec


class CosyVoiceService:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._model = None
        self._load_lock = threading.Lock()
        self._cache_lock = threading.Lock()
        self._cached_speaker_ids: set[str] = set()

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        with self._load_lock:
            if self._model is not None:
                return
            cosy_root = str(self.settings.cosyvoice_root)
            matcha_root = str(self.settings.cosyvoice_root / "third_party" / "Matcha-TTS")
            for path in (cosy_root, matcha_root):
                if path not in sys.path:
                    sys.path.insert(0, path)

            from cosyvoice.cli.cosyvoice import AutoModel

            self._model = AutoModel(model_dir=str(self.settings.tts_model_dir))

    def prewarm(self, languages: Iterable[LanguageSpec] = ()) -> None:
        self._ensure_loaded()
        mode = self.settings.tts_mode.lower()
        if mode == "zero_shot":
            self._ensure_speaker_cache("zero_shot", "base", self.settings.tts_prompt_text)
        elif mode == "cross_lingual":
            self._ensure_speaker_cache("cross_lingual", "base", self.settings.tts_prompt_text)
        else:
            for language in languages:
                if language.key != "auto":
                    self._ensure_speaker_cache("instruct2", language.key, language.tts_instruction)

    def synthesize_wav(self, text: str, language: LanguageSpec) -> tuple[bytes, int]:
        text = (text or "").strip()
        if not text:
            return b"", 24000

        chunks = []
        for item in self._build_output_iter(text, language, stream=False):
            speech = item["tts_speech"].detach().cpu()
            chunks.append(speech)
        if not chunks:
            return b"", int(self._model.sample_rate)

        import torch

        speech = torch.cat(chunks, dim=1)
        return _tensor_to_wav_bytes(speech, int(self._model.sample_rate)), int(self._model.sample_rate)

    def synthesize_pcm_stream(self, text: str, language: LanguageSpec) -> Iterator[tuple[bytes, int]]:
        text = (text or "").strip()
        if not text:
            return

        for item in self._build_output_iter(text, language, stream=True):
            speech = item["tts_speech"].detach().cpu()
            pcm_bytes = _tensor_to_pcm_bytes(speech)
            if pcm_bytes:
                yield pcm_bytes, int(self._model.sample_rate)

    def _build_output_iter(self, text: str, language: LanguageSpec, stream: bool):
        self._ensure_loaded()

        prompt_wav = str(self.settings.tts_prompt_wav)
        mode = self.settings.tts_mode.lower()
        tts_text = self._normalize_tts_text(text)
        if mode == "zero_shot":
            speaker_id = self._ensure_speaker_cache("zero_shot", "base", self.settings.tts_prompt_text)
            model_input = self._model.frontend.frontend_zero_shot(
                tts_text,
                self.settings.tts_prompt_text,
                prompt_wav,
                int(self._model.sample_rate),
                speaker_id,
            )
        elif mode == "cross_lingual":
            speaker_id = self._ensure_speaker_cache("cross_lingual", "base", self.settings.tts_prompt_text)
            model_input = self._model.frontend.frontend_cross_lingual(
                tts_text,
                prompt_wav,
                int(self._model.sample_rate),
                speaker_id,
            )
        else:
            speaker_id = self._ensure_speaker_cache("instruct2", language.key, language.tts_instruction)
            model_input = self._model.frontend.frontend_instruct2(
                tts_text,
                language.tts_instruction,
                prompt_wav,
                int(self._model.sample_rate),
                speaker_id,
            )
        return self._model.model.tts(**model_input, stream=stream)

    def _normalize_tts_text(self, text: str) -> str:
        if hasattr(self._model, "frontend"):
            return self._model.frontend.text_normalize(text, split=False)
        return text

    def _ensure_speaker_cache(self, mode: str, variant: str, prompt_text: str) -> str:
        if not self.settings.tts_cache_enabled:
            return ""
        if not hasattr(self._model, "add_zero_shot_spk"):
            return ""

        speaker_id = self._cache_id(mode, variant, prompt_text)
        if speaker_id in self._cached_speaker_ids:
            return speaker_id

        with self._cache_lock:
            if speaker_id in self._cached_speaker_ids:
                return speaker_id
            self._model.add_zero_shot_spk(
                prompt_text,
                str(self.settings.tts_prompt_wav),
                speaker_id,
            )
            self._cached_speaker_ids.add(speaker_id)
        return speaker_id

    def _cache_id(self, mode: str, variant: str, prompt_text: str) -> str:
        seed = "|".join([
            mode,
            variant,
            str(self.settings.tts_prompt_wav.resolve()),
            prompt_text,
        ])
        digest = hashlib.sha1(seed.encode("utf-8")).hexdigest()[:10]
        safe_prefix = "".join(ch if ch.isalnum() or ch in {"_", "-"} else "_" for ch in self.settings.tts_cache_prefix)
        return f"{safe_prefix}_{mode}_{variant}_{digest}"


def _tensor_to_wav_bytes(speech, sample_rate: int) -> bytes:
    pcm = _tensor_to_pcm_array(speech)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(pcm.tobytes())
    return buffer.getvalue()


def _tensor_to_pcm_bytes(speech) -> bytes:
    return _tensor_to_pcm_array(speech).tobytes()


def _tensor_to_pcm_array(speech):
    audio = speech.squeeze().numpy().astype(np.float32)
    audio = np.clip(audio, -1.0, 1.0)
    return (audio * 32767.0).astype(np.int16)

