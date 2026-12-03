from dataclasses import dataclass
import re


@dataclass(frozen=True)
class LanguageSpec:
    key: str
    label: str
    asr_hint: str | None
    tts_instruction: str


@dataclass(frozen=True)
class LanguageDetection:
    key: str
    confidence: float
    reason: str


LANGUAGE_SPECS: dict[str, LanguageSpec] = {
    "auto": LanguageSpec(
        key="auto",
        label="auto",
        asr_hint=None,
        tts_instruction="You are a helpful assistant. 请用自然、亲切、清晰的酒店前台语气表达。<|endofprompt|>",
    ),
    "zh": LanguageSpec(
        key="zh",
        label="中文普通话",
        asr_hint="中文",
        tts_instruction="You are a helpful assistant. 请用标准普通话、亲切、清晰的酒店前台语气表达。<|endofprompt|>",
    ),
    "en": LanguageSpec(
        key="en",
        label="English",
        asr_hint="English",
        tts_instruction="You are a helpful assistant. Please speak in clear, warm English like a hotel front desk agent.<|endofprompt|>",
    ),
    "yue": LanguageSpec(
        key="yue",
        label="粤语",
        asr_hint="粤语",
        tts_instruction="You are a helpful assistant. 请用自然粤语、亲切、清晰的酒店前台语气表达。<|endofprompt|>",
    ),
}

_CANTONESE_STRONG_MARKERS = {
    "唔", "咩", "冇", "係", "喺", "嘅", "啲", "咗", "嚟", "俾", "畀", "佢", "哋",
    "嗰", "睇", "瞓", "唞", "闩", "熄", "晒", "喇", "噃", "啱", "嘢", "乜",
    "冚唪唥", "返嚟", "开晒", "关晒", "着晒",
}

_CANTONESE_WEAK_MARKERS = {
    "冷气", "较到", "校到", "较高", "较低", "较大", "较小", "少少", "一啲",
    "睡房", "柜台",
}


def get_language_spec(language: str | None) -> LanguageSpec:
    return LANGUAGE_SPECS.get((language or "auto").lower(), LANGUAGE_SPECS["auto"])


def detect_language(text: str) -> LanguageDetection:
    text = (text or "").strip()
    if not text:
        return LanguageDetection(key="zh", confidence=0.0, reason="empty text fallback")

    latin_chars = len(re.findall(r"[A-Za-z]", text))
    cjk_chars = len(re.findall(r"[\u3400-\u9fff]", text))
    non_space_chars = len(re.sub(r"\s+", "", text))
    english_words = re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", text)

    if latin_chars >= 3 and latin_chars / max(non_space_chars, 1) >= 0.45 and english_words:
        return LanguageDetection(key="en", confidence=min(0.99, latin_chars / max(non_space_chars, 1)), reason="latin text ratio")

    strong_hits = [marker for marker in _CANTONESE_STRONG_MARKERS if marker in text]
    weak_hits = [marker for marker in _CANTONESE_WEAK_MARKERS if marker in text]
    if strong_hits:
        confidence = min(0.98, 0.72 + 0.06 * len(strong_hits) + 0.03 * len(weak_hits))
        return LanguageDetection(key="yue", confidence=confidence, reason=f"cantonese markers: {','.join(strong_hits[:5])}")
    if len(weak_hits) >= 2:
        confidence = min(0.86, 0.55 + 0.08 * len(weak_hits))
        return LanguageDetection(key="yue", confidence=confidence, reason=f"weak cantonese markers: {','.join(weak_hits[:5])}")

    if cjk_chars > 0:
        return LanguageDetection(key="zh", confidence=0.70, reason="cjk text without cantonese markers")
    if latin_chars > 0:
        return LanguageDetection(key="en", confidence=0.55, reason="latin fallback")
    return LanguageDetection(key="zh", confidence=0.30, reason="default fallback")


def detect_language_spec(text: str) -> LanguageSpec:
    return get_language_spec(detect_language(text).key)


def clean_asr_text(text: str) -> str:
    text = re.sub(r"<[^>]*>", "", text or "")
    text = re.sub(r"\[.*?\]", "", text)
    text = text.replace("/sil", " ")
    text = re.sub(r"\s+", " ", text)
    return text.strip()

