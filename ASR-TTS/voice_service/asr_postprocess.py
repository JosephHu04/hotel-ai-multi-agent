from __future__ import annotations

import re
import unicodedata


ASR_HOTWORDS = [
    "空调", "冷气", "风速", "温度", "窗帘", "纱帘", "布帘", "灯光", "大灯",
    "筒灯", "阅读灯", "氛围灯", "电视", "音量", "风扇", "摇头", "前台",
    "柜台", "客厅", "卧室", "睡房", "房间", "全开模式", "全关模式", "睡眠模式",
    "观影模式", "清扫模式", "勿扰模式", "冚唪唥", "开晒", "关晒", "熄晒",
    "TV", "AC", "air conditioner", "fan speed", "curtains", "lights",
    "front desk", "reception", "room service", "breakfast", "checkout",
]

CHINESE_DIGITS = {
    "零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
    "五": 5, "六": 6, "七": 7, "八": 8, "九": 9,
}

DOMAIN_REPLACEMENTS = [
    ("关春莲", "关窗帘"),
    ("打开一般不连", "打开一半布帘"),
    ("打开一般布帘", "打开一半布帘"),
    ("一般不连", "一半布帘"),
    ("三连", "纱帘"),
    ("全光模式", "全关模式"),
    ("传开模式", "全开模式"),
    ("风扇分数", "风扇风速"),
]

CANTONESE_REPLACEMENTS = [
    ("校到", "较到"),
    ("调到", "较到"),
    ("啦", "喇"),
    ("系", "係"),
]


def normalize_asr_text(text: str, language_key: str | None = None) -> str:
    text = unicodedata.normalize("NFKC", text or "").strip()
    text = normalize_english_abbreviations(text)
    text = normalize_chinese_numbers(text)
    text = apply_replacements(text, DOMAIN_REPLACEMENTS)
    if should_apply_cantonese_replacements(text, language_key):
        text = apply_replacements(text, CANTONESE_REPLACEMENTS)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def should_apply_cantonese_replacements(text: str, language_key: str | None) -> bool:
    return (language_key or "").lower() == "yue" or has_cantonese_marker(text)


def normalize_english_abbreviations(text: str) -> str:
    text = re.sub(r"\b[tT]\s+[vV]\b", "TV", text)
    text = re.sub(r"\b[aA]\s+[cC]\b", "AC", text)
    text = re.sub(r"\bgood\s+night\b", "goodnight", text, flags=re.IGNORECASE)
    text = re.sub(r"\bcheck\s+out\b", "checkout", text, flags=re.IGNORECASE)
    return text


def normalize_chinese_numbers(text: str) -> str:
    text = re.sub(r"百分之([零〇一二两三四五六七八九十廿卅\d]{1,4})", replace_chinese_percent, text)
    text = re.sub(r"([零〇一二两三四五六七八九十廿卅\d]{1,4})度", replace_chinese_degree, text)
    text = re.sub(r"([零〇一二两三四五六七八九十\d]{1,3})档", replace_chinese_level, text)
    return text


def replace_chinese_percent(match) -> str:
    value = parse_chinese_number(match.group(1))
    return match.group(0) if value is None else f"{value}%"


def replace_chinese_degree(match) -> str:
    value = parse_chinese_number(match.group(1))
    return match.group(0) if value is None else f"{value}度"


def replace_chinese_level(match) -> str:
    value = parse_chinese_number(match.group(1))
    return match.group(0) if value is None else f"{value}档"


def parse_chinese_number(text: str) -> int | None:
    text = text.strip()
    if not text:
        return None
    if text.isdigit():
        return int(text)
    if text.startswith("卅"):
        tail = parse_chinese_tail(text[1:])
        return None if tail is None else 30 + tail
    if text.startswith("廿"):
        tail = parse_chinese_tail(text[1:])
        return None if tail is None else 20 + tail
    if "十" in text:
        left, _, right = text.partition("十")
        tens = 1 if left == "" else CHINESE_DIGITS.get(left)
        ones = parse_chinese_tail(right)
        if tens is None or ones is None:
            return None
        return tens * 10 + ones
    return CHINESE_DIGITS.get(text)


def parse_chinese_tail(text: str) -> int | None:
    if text == "":
        return 0
    return CHINESE_DIGITS.get(text)


def apply_replacements(text: str, replacements: list[tuple[str, str]]) -> str:
    for source, target in replacements:
        text = text.replace(source, target)
    return text


def has_cantonese_marker(text: str) -> bool:
    markers = ("唔", "咩", "冇", "係", "喺", "嘅", "啲", "咗", "冚唪唥", "较到", "校到")
    return any(marker in text for marker in markers)

