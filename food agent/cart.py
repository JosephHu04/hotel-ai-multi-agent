"""
购物车模块 — 新版：addon、套餐配置组、备注、10% 服务费。
"""

from __future__ import annotations
from dataclasses import dataclass, field
from typing import Optional
from menu import MenuItem, MenuService


@dataclass
class CartItem:
    """购物车条目。"""

    menu_item: MenuItem
    quantity: int = 1

    # 套餐配置组选择：{group_name: selected_option_value}
    combo_selections: dict[str, str] = field(default_factory=dict)
    combo_selections_label: dict[str, str] = field(default_factory=dict)

    # 附加项列表：["冰饮"]
    addons: list[str] = field(default_factory=list)

    # 备注
    remarks: list[str] = field(default_factory=list)

    # ---- 定价 ----

    @property
    def addon_total(self) -> float:
        total = 0.0
        for a in self.addons:
            total += 0.50  # 冰饮固定 $0.50
        return total

    @property
    def unit_price(self) -> float:
        return self.menu_item.price + self.addon_total

    @property
    def line_total(self) -> float:
        return self.unit_price * self.quantity

    # ---- 格式化 ----

    def combo_summary(self) -> str:
        if not self.combo_selections_label:
            return ""
        parts = []
        for g in self.menu_item.combo_groups:
            if g.group_name in self.combo_selections_label:
                parts.append(f"{self.combo_selections_label[g.group_name]}")
        return " · ".join(parts) if parts else ""

    def summary_zh(self) -> str:
        parts = []
        combo = self.combo_summary()
        if combo:
            parts.append(combo)
        if self.addons:
            parts.append("+" + "、+".join(self.addons))
        if self.remarks:
            parts.append(f"备注: {'; '.join(self.remarks)}")
        return "  ".join(parts) if parts else ""

    def is_combo_complete(self) -> tuple[bool, list[str]]:
        """检查套餐必选组是否全部完成。返回 (完成?, [缺失组名])。"""
        if not self.menu_item.is_combo:
            return True, []
        missing = []
        for g in self.menu_item.combo_groups:
            if g.required and g.group_name not in self.combo_selections:
                missing.append(g.group_name)
        return len(missing) == 0, missing


class Cart:
    """购物车管理器。"""

    def __init__(self, menu: MenuService) -> None:
        self._menu = menu
        self._items: list[CartItem] = []

    # ---- 属性 ----

    @property
    def items(self) -> list[CartItem]:
        return list(self._items)

    @property
    def count(self) -> int:
        return len(self._items)

    @property
    def is_empty(self) -> bool:
        return len(self._items) == 0

    @property
    def subtotal(self) -> float:
        return sum(it.line_total for it in self._items)

    @property
    def service_charge(self) -> float:
        return self.subtotal * self._menu.service_charge_rate

    @property
    def gst(self) -> float:
        return (self.subtotal + self.service_charge) * self._menu.gst_rate

    @property
    def total(self) -> float:
        return self.subtotal + self.service_charge + self.gst

    # ---- 定位 ----

    def find_by_id(self, item_id: str, prefer_incomplete_combo: bool = True) -> int:
        """用 item_id 找到购物车中条目的 1-based index，未找到返回 0。
        多个同ID条目时：prefer_incomplete_combo=True 返回首个未完成套餐；
        否则返回第一个匹配。"""
        best = 0
        for i, ci in enumerate(self._items, 1):
            if ci.menu_item.id == item_id:
                if prefer_incomplete_combo:
                    complete, _ = ci.is_combo_complete()
                    if not complete:
                        return i
                if best == 0:
                    best = i
        return best

    # ---- 操作 ----

    def add_item(self, item_id: str) -> CartItem | None:
        """添加一道菜到购物车。"""
        menu_item = self._menu.get_item(item_id)
        if not menu_item:
            return None
        ci = CartItem(menu_item=menu_item)
        self._items.append(ci)
        return ci

    def select_combo_option(
        self, index: int, group_name: str, selection_label: str, selection_value: str
    ) -> CartItem | None:
        """为套餐条目选择配置组选项。"""
        if not (1 <= index <= len(self._items)):
            return None
        ci = self._items[index - 1]
        if not ci.menu_item.is_combo:
            return None
        ci.combo_selections[group_name] = selection_value
        ci.combo_selections_label[group_name] = selection_label
        return ci

    def add_addon(self, index: int, addon_name: str) -> tuple[CartItem | None, str]:
        """添加附加项。返回 (条目, 错误信息)。"""
        if not (1 <= index <= len(self._items)):
            return None, f"购物车中无第 {index} 项"
        ci = self._items[index - 1]
        if addon_name not in ci.menu_item.supports_addon:
            return None, f"{ci.menu_item.name_zh} 不支持 {addon_name}。仅{'、'.join(ci.menu_item.supports_addon)}支持。"
        if addon_name in ci.addons:
            return None, f"{ci.menu_item.name_zh} 这杯已加{addon_name}。要第二杯请 select_item(item_id=\"{ci.menu_item.id}\") 加新的一杯，不加冰即可。"
        ci.addons.append(addon_name)
        return ci, ""

    def remove_addon(self, index: int, addon_name: str) -> CartItem | None:
        """删除附加项。"""
        if not (1 <= index <= len(self._items)):
            return None
        ci = self._items[index - 1]
        if addon_name in ci.addons:
            ci.addons.remove(addon_name)
        return ci

    def add_remark(self, index: int | None, remark: str) -> str:
        """添加备注。index=None 则加到全局。"""
        if index is not None and 1 <= index <= len(self._items):
            self._items[index - 1].remarks.append(remark)
            return f"已为第{index}项 {self._items[index-1].menu_item.name_zh} 添加备注：{remark}"
        # 全局备注 → 所有条目
        for ci in self._items:
            ci.remarks.append(remark)
        return f"已为全部 {len(self._items)} 道菜添加备注：{remark}"

    def remove_item(self, index: int, quantity: int | None = None) -> CartItem | None:
        """删菜品。quantity 不传则整项删，传了则减数量。"""
        if not (1 <= index <= len(self._items)):
            return None
        ci = self._items[index - 1]
        if quantity is not None and ci.quantity > quantity:
            ci.quantity -= quantity
            return ci
        return self._items.pop(index - 1)

    def remove_all_except(self, keep_item_id: str) -> list[str]:
        """保留指定item_id的条目，删除其余。返回被删除条目的名称列表。"""
        removed = [ci.menu_item.name_zh for ci in self._items if ci.menu_item.id != keep_item_id]
        self._items = [ci for ci in self._items if ci.menu_item.id == keep_item_id]
        return removed

    def clear(self) -> None:
        self._items.clear()

    # ---- 校验 ----

    def validation_errors(self) -> list[str]:
        """检查所有条目的合法性。返回错误列表。"""
        errors = []
        for i, ci in enumerate(self._items, 1):
            complete, missing = ci.is_combo_complete()
            if not complete:
                groups = "、".join(missing)
                errors.append(
                    f"第{i}项 {ci.menu_item.name_zh} 套餐配置未完成：缺少 {groups}"
                )
        return errors

    # ---- 格式化 ----

    def cart_info(self) -> list[dict]:
        """结构化购物车数据，供 API 返回给编排层实时展示。"""
        return [
            {
                "id": ci.menu_item.id,
                "name_zh": ci.menu_item.name_zh,
                "name_en": ci.menu_item.name_en,
                "price": ci.unit_price,
                "qty": ci.quantity,
                "combo": ci.combo_selections_label if ci.combo_selections_label else {},
                "addons": ci.addons,
                "remarks": ci.remarks,
            }
            for ci in self._items
        ]

    def summary_text(self) -> str:
        if self.is_empty:
            return "购物车是空的。"

        lines = ["**您的订单**："]
        for i, ci in enumerate(self._items, 1):
            line = f"  {i}. {ci.menu_item.name_zh} — ${ci.unit_price:.2f}"
            if ci.quantity > 1:
                line += f" × {ci.quantity}"
            extra = ci.summary_zh()
            if extra:
                line += f"  [{extra}]"
            lines.append(line)

        lines.append("")
        lines.append(self._totals_text())
        return "\n".join(lines)

    def _totals_text(self) -> str:
        sc = self.service_charge
        gst = self.gst
        total = self.total
        lines = [
            f"小计 Subtotal:        ${self.subtotal:.2f}",
        ]
        if sc > 0:
            lines.append(f"服务费 Service (10%):  ${sc:.2f}")
        if gst > 0:
            lines.append(f"消费税 GST (9%):       ${gst:.2f}")
        lines.extend([
            f"━━━━━━━━━━━━━━━━━━━━━━━━━",
            f"总计 Total:            ${total:.2f}",
        ])
        return "\n".join(lines)

    def invoice_text(self, room_number: str = "") -> str:
        if self.is_empty:
            return "购物车为空，无法生成账单。"

        lines = [
            "═══════════════════════════════════",
            "   🏨 客房送餐 · 账单",
        ]
        if room_number:
            lines.append(f"   房间号: {room_number}")
        lines.extend(["═══════════════════════════════════", ""])

        for i, ci in enumerate(self._items, 1):
            lines.append(f"{i}. {ci.menu_item.name_zh}")
            if ci.combo_summary():
                lines.append(f"   配置: {ci.combo_summary()}")
            if ci.addons:
                for a in ci.addons:
                    lines.append(f"   + {a} (${0.50:.2f})")
            if ci.remarks:
                lines.append(f"   备注: {'; '.join(ci.remarks)}")
            lines.append(f"   ${ci.unit_price:.2f} × {ci.quantity} = ${ci.line_total:.2f}")
            lines.append("")

        lines.append("───────────────────────────────────")
        lines.append(self._totals_text())
        lines.append("═══════════════════════════════════")
        lines.append("  感谢您的惠顾！请稍候，我们将为您送餐。")
        return "\n".join(lines)
