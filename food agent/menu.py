"""
菜单服务模块 — 新版菜单（BRD §12.2）：9 类 26 道、套餐配置组、addon、歧义检测。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Optional
from dataclasses import dataclass, field
from datetime import datetime, time


# ---------------------------------------------------------------------------
# 数据模型
# ---------------------------------------------------------------------------

@dataclass
class ComboOption:
    label_zh: str
    value: str


@dataclass
class ComboGroup:
    group_name: str
    required: bool
    multiple: bool
    options: list[ComboOption] = field(default_factory=list)


@dataclass
class MenuItem:
    id: str
    name_zh: str
    name_en: str
    price: float
    category_id: str
    category_name_zh: str
    description_zh: str = ""
    description_en: str = ""
    is_combo: bool = False
    combo_groups: list[ComboGroup] = field(default_factory=list)
    supports_addon: list[str] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)
    supply_slot: str = "regular"  # "breakfast" | "regular"


@dataclass
class Category:
    id: str
    name_zh: str
    name_en: str
    supply_slot: str = "regular"
    items: list[MenuItem] = field(default_factory=list)


# ---------------------------------------------------------------------------
# 菜单服务
# ---------------------------------------------------------------------------

class MenuService:
    """菜单服务 — 加载/查询/校验。"""

    def __init__(self, menu_path: Optional[Path] = None) -> None:
        if menu_path is None:
            menu_path = Path(__file__).resolve().parent / "data" / "menu.json"
        self._data = self._load(menu_path)
        self.categories: list[Category] = []
        self._items_by_id: dict[str, MenuItem] = {}
        self._items_by_name: dict[str, MenuItem] = {}
        self._ambiguity: dict[str, list[str]] = {}
        self._addons: dict[str, dict] = {}
        self._supply_hours: dict[str, dict] = {}
        self._parse()

    # ---- 加载 ----------------------------------------------------------

    @staticmethod
    def _load(path: Path) -> dict:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def _parse(self) -> None:
        # 元数据
        self._ambiguity = self._data.get("ambiguity_rules", {})
        self._addons = self._data.get("addons", {})
        self._supply_hours = self._data["meta"]["supply_hours"]

        for cat_data in self._data["categories"]:
            cat = Category(
                id=cat_data["id"],
                name_zh=cat_data["name_zh"],
                name_en=cat_data["name_en"],
                supply_slot=cat_data.get("supply_slot", "regular"),
            )
            for item_data in cat_data["items"]:
                # 套餐配置组
                groups = []
                for g_data in item_data.get("combo_groups", []):
                    opts = [
                        ComboOption(label_zh=o["label_zh"], value=o["value"])
                        for o in g_data["options"]
                    ]
                    groups.append(ComboGroup(
                        group_name=g_data["group_name"],
                        required=g_data.get("required", True),
                        multiple=g_data.get("multiple", False),
                        options=opts,
                    ))
                item = MenuItem(
                    id=item_data["id"],
                    name_zh=item_data["name_zh"],
                    name_en=item_data["name_en"],
                    price=item_data["price"],
                    category_id=cat.id,
                    category_name_zh=cat.name_zh,
                    description_zh=item_data.get("description_zh", ""),
                    description_en=item_data.get("description_en", ""),
                    is_combo=item_data.get("is_combo", False),
                    combo_groups=groups,
                    supports_addon=item_data.get("supports_addon", []),
                    tags=item_data.get("tags", []),
                    supply_slot=cat.supply_slot,
                )
                cat.items.append(item)
                self._items_by_id[item.id] = item
                self._items_by_name[item.name_zh] = item
            self.categories.append(cat)

    # ---- 属性 ----------------------------------------------------------

    @property
    def service_charge_rate(self) -> float:
        return self._data["meta"]["service_charge_rate"]

    @property
    def gst_rate(self) -> float:
        return self._data["meta"].get("gst_rate", 0.0)

    @property
    def currency(self) -> str:
        return self._data["meta"]["currency"]

    # ---- 查询 ----------------------------------------------------------

    def get_categories(self) -> list[Category]:
        return self.categories

    def get_category(self, category_id: str) -> Optional[Category]:
        for c in self.categories:
            if c.id == category_id:
                return c
        return None

    def get_item(self, item_id: str) -> Optional[MenuItem]:
        return self._items_by_id.get(item_id)

    def search(self, keyword: str) -> list[MenuItem]:
        """按菜名/分类名/标签搜索。菜名匹配优先。"""
        kw = keyword.lower().strip()
        results = []
        for item in self._items_by_id.values():
            haystack = (
                f"{item.name_zh} {item.name_en} {item.category_name_zh} "
                f"{' '.join(item.tags)} {item.description_zh}"
            ).lower()
            if kw in haystack:
                results.append(item)
        # 如果有菜名命中的，只保留菜名命中的（排除仅通过分类/描述匹配的噪音）
        name_matches = [r for r in results if kw in r.name_zh.lower()]
        if name_matches:
            return name_matches
        return results

    def find_combo_option(self, keyword: str) -> list[tuple[str, str]]:
        """检查关键词是否匹配某个套餐的配置选项。返回[(套餐名, 组名)]。"""
        kw = keyword.strip().lower()
        matches = []
        for item in self._items_by_id.values():
            if not item.is_combo: continue
            for g in item.combo_groups:
                for o in g.options:
                    if kw in o.label_zh.lower() or kw in o.value.lower():
                        matches.append((item.name_zh, g.group_name))
        return matches

    def find_category(self, name_or_id: str) -> Optional[Category]:
        """按中文名、英文名或 ID 查找分类。"""
        needle = name_or_id.lower().strip()
        for cat in self.categories:
            if (needle == cat.id.lower()
                    or needle in cat.name_zh.lower()
                    or needle in cat.name_en.lower()):
                return cat
        return None

    def find_item(self, name: str) -> Optional[MenuItem]:
        """按 ID / 完整菜名 / 部分菜名 / 关键词 查找。"""
        if not name:
            return None
        name = name.strip()

        # 1. 精确 ID 匹配
        if name in self._items_by_id:
            return self._items_by_id[name]

        # 2. 精确菜名匹配
        if name in self._items_by_name:
            return self._items_by_name[name]

        # 3. 处理 "分类/ID" 格式（如 "salads/caesar-salad"）
        if "/" in name:
            parts = name.rsplit("/", 1)
            if parts[-1] in self._items_by_id:
                return self._items_by_id[parts[-1]]

        # 4. 关键词搜索（模糊匹配）
        results = self.search(name)
        for r in results:
            if r.name_zh == name:
                return r

        # 5. 精准中文匹配（模型常用完整菜名）
        for r in results:
            if r.name_zh in name or name in r.name_zh:
                return r

        # 6. 模糊匹配：模型用别名时（如 "鸡肉沙拉"→香脆面条沙爹鸡肉沙拉）
        keywords = name.replace(" ", "").replace("沙拉", "").replace("沙爹", "")
        for item in self._items_by_id.values():
            item_clean = item.name_zh.replace(" ", "")
            if keywords and all(k in item_clean for k in keywords):
                return item
        # 6b. 反向：菜名字符全在用户输入里出现过（"我想知道本地风味早餐"→本地早餐）
        for item in self._items_by_id.values():
            item_clean = item.name_zh.replace(" ", "")
            if len(item_clean) >= 2 and all(k in name for k in item_clean):
                return item

        # 7. 兜底：返回第一个搜索结果
        return results[0] if results else None

    # ---- 歧义检测 ------------------------------------------------------

    def check_ambiguity(self, keyword: str) -> Optional[list[str]]:
        """
        如果用户说的词有歧义，返回候选菜品名称列表。
        比如：薯条 → ["炸薯条", "松露薯条"]
        """
        return self._ambiguity.get(keyword)

    # ---- Addon ---------------------------------------------------------

    def get_addon_info(self, addon_name: str) -> Optional[dict]:
        """获取附加项信息。"""
        return self._addons.get(addon_name)

    def item_supports_addon(self, item: MenuItem, addon_name: str) -> bool:
        """检查某道菜是否支持某附加项。"""
        return addon_name in item.supports_addon

    # ---- 时段校验 ------------------------------------------------------

    def check_supply_time(self, item: MenuItem) -> tuple[bool, str]:
        """
        检查当前时间是否在供应时段内。
        返回 (可用, 提示文本)。
        """
        slot = self._supply_hours.get(item.supply_slot)
        if not slot:
            return True, ""
        now = datetime.now()
        start_h, start_m = map(int, slot["start"].split(":"))
        end_h, end_m = map(int, slot["end"].split(":"))
        slot_start = time(start_h, start_m)
        slot_end = time(end_h, end_m)
        current = time(now.hour, now.minute)
        if slot_start <= current <= slot_end:
            return True, ""
        return False, (
            f"⏰ {item.name_zh} 供应时段为 "
            f"{slot['start']}—{slot['end']}，当前暂不可点。"
        )

    # ---- 格式化 --------------------------------------------------------

    def category_list_text(self, lang: str = "zh") -> str:
        if lang == "en":
            names = ", ".join(cat.name_en.replace("&", "and") for cat in self.categories)
            return f"We have: {names}. Which one would you like?"
        names = "、".join(cat.name_zh.replace("&", "和") for cat in self.categories)
        return f"我们有：{names}。想看哪个，跟我说就行。"

    def category_menu_text(self, category_id: str) -> str:
        cat = self.find_category(category_id) or self.get_category(category_id)
        if not cat:
            return f"未找到分类: {category_id}"
        lines = [f"**{cat.name_zh}** ({cat.name_en})："]
        for i, item in enumerate(cat.items, 1):
            tags = " · ".join(item.tags) if item.tags else ""
            tag_str = f" [{tags}]" if tags else ""
            combo = " 🧩套餐" if item.is_combo else ""
            time_label = self._supply_time_label(item)
            lines.append(f"  {i}. {item.name_zh} — ${item.price:.2f}{tag_str}{combo}{time_label}")
        return "\n".join(lines)

    def _supply_time_label(self, item) -> str:
        """动态时段标签。可点→空 | 未开始→[不可点-未开始 HH:MM起] | 已结束→[不可点-已结束]"""
        slot = self._supply_hours.get(item.supply_slot)
        if not slot:
            return ""
        ok, _ = self.check_supply_time(item)
        if ok:
            return ""
        now = datetime.now()
        end_h, end_m = map(int, slot["end"].split(":"))
        if now.time() > time(end_h, end_m):
            return f" [不可点-已结束]"
        return f" [不可点-{slot['start']}起]"

    def item_detail_text(self, item_id: str) -> str:
        item = self.get_item(item_id)
        if not item:
            return f"未找到菜品: {item_id}"

        lines = [
            f"**{item.name_zh}** ({item.name_en})",
            f"价格：${item.price:.2f}",
            f"简介：{item.description_zh}",
        ]
        if item.tags:
            lines.append(f"标签：{' · '.join(item.tags)}")
        if item.supply_slot == "breakfast":
            lines.append("⏰ 供应时段：06:30-10:30")

        # 套餐配置组
        if item.is_combo and item.combo_groups:
            lines.append("")
            lines.append("**套餐配置（必须逐项选择）**：")
            for g in item.combo_groups:
                opts = " / ".join(o.label_zh for o in g.options)
                req = "（必选）" if g.required else ""
                lines.append(f"  ▸ {g.group_name} {req}: {opts}")

        # 附加项
        if item.supports_addon:
            lines.append("")
            lines.append("**可选附加**：")
            for a in item.supports_addon:
                info = self._addons.get(a, {})
                addon_price = info.get("price", 0)
                lines.append(f"  ▸ {a} +${addon_price:.2f}")

        return "\n".join(lines)

    def search_results_text(self, keyword: str) -> str:
        results = self.search(keyword)
        if not results:
            # 检查歧义
            ambiguous = self._ambiguity.get(keyword)
            if ambiguous:
                candidates = " / ".join(ambiguous)
                return f"「{keyword}」有多种可能，具体要哪一种？\n  候选：{candidates}"
            categories = self.category_list_text()
            return f"未找到与「{keyword}」相关的菜品。\n\n{categories}"
        lines = [f"搜索「{keyword}」找到 {len(results)} 个结果："]
        for item in results:
            lines.append(f"  • {item.name_zh} ({item.name_en}) — ${item.price:.2f} [ID: {item.id}]")
        return "\n".join(lines)
