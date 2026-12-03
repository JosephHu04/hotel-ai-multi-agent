"""
工具定义 + 执行 + 文本解析 — 从 agent.py 分离。
"""
import json, re
from menu import MenuService
from cart import Cart

# ══════════════════════════════════════════════════════
# 工具定义
# ══════════════════════════════════════════════════════

def _t(n, d, p, r=None):
    return {"type":"function","function":{"name":n,"description":d,"parameters":{"type":"object","properties":p,"required":r or []}}}

TOOLS = [
    _t("browse_menu", "浏览菜单。不传category→显示全部分类列表（客人说'看看菜单'/'有什么'时）。category填分类名→只看该分类。注意：早餐/breakfast是歧义词不在此列。禁止传具体菜名或item_id。", {"category":{"type":"string"}}),
    _t("search_menu", "搜索具体菜品。客人提到任何菜名(如欧式早餐/炸薯条/咖啡/汉堡)时必须先调此工具。", {"keyword":{"type":"string"}}, ["keyword"]),
    _t("get_item_detail", "查看菜品详情。item_id用search_menu或recommend返回的ID。", {"item_id":{"type":"string"}}, ["item_id"]),
    _t("select_item", "将菜品加入购物车。客人明确说'冰的/加冰'时addons才填[\"冰饮\"]，没说就不填。先search_menu→再select_item。", {"item_id":{"type":"string"},"quantity":{"type":"integer"},"addons":{"type":"array","items":{"type":"string"}}}, ["item_id"]),
    _t("select_option", "选套餐配置组。item_id用套餐的ID(如continental-breakfast),group_name/selection_name用工具返回的原文。", {"item_id":{"type":"string"},"group_name":{"type":"string"},"selection_name":{"type":"string"}}, ["group_name","selection_name"]),
    _t("add_addon", "加冰饮(+$0.50)。item_id用菜品ID(如americano)。", {"item_id":{"type":"string"}}, ["item_id"]),
    _t("remove_addon", "删冰饮。item_id用菜品ID。", {"item_id":{"type":"string"}}, ["item_id"]),
    _t("add_remark", "加备注。item_id用菜品ID。", {"item_id":{"type":"string"},"remarks":{"type":"string"}}, ["item_id","remarks"]),
    _t("cancel_order", "取消菜品。item_id=删指定项，keep_item_id=保留指定项并删除购物车中其余所有项，都不传=清空全部。客人说'除了X其他都不要'/'只要X别的取消'/'留着X剩下删'时用keep_item_id。", {"item_id":{"type":"string"},"keep_item_id":{"type":"string"}}),
    _t("recommend", "按偏好推荐菜品。客人说'推荐'/'有什么好吃'/'推荐一下'时必调。preference_tags用逗号分隔: 不吃辣→不含辣, 不吃海鲜→不含海鲜, 素食→素食, 无偏好→空串。", {"preference_tags":{"type":"string"}}, ["preference_tags"]),
    _t("view_order", "查看购物车+账单+配置完整性。客人说下单前必调用。", {}),
    _t("confirm_order", "确认下单。客人说过房间号才能传room_number，没说过不要传。配置完整时成功，缺少room_number时会提示。", {"room_number":{"type":"string"}}),
    _t("get_order_history", "查历史订单。客人说'之前点的/上次点的/我的订单/刚才的订单'时调用。room_number留空查全部。", {"room_number":{"type":"string"}}),
]

# ══════════════════════════════════════════════════════
# 歧义消息模板
# ══════════════════════════════════════════════════════

def amb_msg(keyword: str, candidates: list[str], menu: MenuService) -> str:
    """生成歧义追问消息。英文 query 附带英文名。"""
    is_en = sum(1 for c in keyword if c.isascii() and c.isalpha()) > len(keyword) * 0.5
    lines = [f"[歧义] 「{keyword}」有 {len(candidates)} 种: "]
    for name in candidates:
        item = menu.find_item(name)
        id_str = f" [ID:{item.id}]" if item else ""
        en_str = f" ({item.name_en})" if (is_en and item) else ""
        lines.append(f"  · {name}{en_str}{id_str}")
    tip = "Show these options to the guest, let them choose." if is_en else "把以上选项展示给客人，让客人自己选。禁止替客人选。"
    lines.append(tip)
    return "\n".join(lines)


# ══════════════════════════════════════════════════════
# 工具执行
# ══════════════════════════════════════════════════════

def exec_tool(name: str, args: dict, menu: MenuService, cart: Cart) -> str:
    m, c = menu, cart

    if name == "browse_menu":
        cat = args.get("category", "").strip()
        if cat in ("", "{}"):
            cat = ""
        if cat:
            amb = m.check_ambiguity(cat)
            if amb: return amb_msg(cat, amb, m)
            found = m.find_category(cat)
            if found:
                return m.category_menu_text(found.id)
            return m.category_menu_text(cat)
        return m.category_list_text()

    if name == "search_menu":
        kw = args.get("keyword", "")
        if not kw: return "请提供关键词。"
        # 带"冰"的关键词：先搜原词，搜不到就删"冰"再搜
        has_ice = "冰" in kw
        if has_ice and not m.search(kw):
            kw_clean = kw.replace("冰", "")
            if m.search(kw_clean):
                kw = kw_clean
        # 检查是否是套餐配置选项
        combo_hits = m.find_combo_option(kw)
        if combo_hits and not m.search(kw):
            meals = "、".join(f"{name}({grp})" for name, grp in combo_hits)
            return f"「{kw}」不是独立菜品，它是{meals}的配置选项。如需点套餐请用select_item，选配置用select_option。"
        amb = m.check_ambiguity(kw)
        if amb: return amb_msg(kw, amb, m)
        results = m.search(kw)
        if not results:
            # 去修饰词重试: "本地风味早餐" → "本地早餐"
            for filler in ["风味", "味道", "口味", "特色"]:
                if filler in kw:
                    results = m.search(kw.replace(filler, ""))
                    if results: break
        if not results:
            # find_item 7 层模糊匹配兜底
            fallback = m.find_item(kw)
            if fallback:
                results = [fallback]
        if results:
            text = "\n".join(f"  • {it.name_zh} ({it.name_en}) — ${it.price:.2f} [ID: {it.id}]" for it in results)
            text = f"搜索「{kw}」找到 {len(results)} 个结果：\n{text}"
        else:
            text = m.search_results_text(kw)
        if combo_hits:
            meals = "、".join(f"{name}" for name, _ in combo_hits)
            text += f"\n注意：「{kw}」同时是{meals}的套餐配置选项，不是独立菜品。请按搜索结果处理。"
        if len(results) == 1:
            rid = results[0].id
            addon_part = ", addons=[\"冰饮\"]" if (has_ice and "冰饮" in results[0].supports_addon) else ""
            text += f"\n唯一匹配: {rid}。这就是客人要的，直接 select_item(item_id=\"{rid}\"{addon_part})，无需再确认。"
        elif len(results) > 1:
            ids = ", ".join(f"{it.name_zh}={it.id}" for it in results)
            text += f"\n多结果({ids})。客人选后立即 select_item。"
        return text

    if name == "get_item_detail":
        iid = args.get("item_id") or ""
        if not iid: return "请提供item_id。"
        amb = m.check_ambiguity(iid)
        if amb: return amb_msg(iid, amb, m)
        item = m.find_item(iid) or m.get_item(iid)
        if not item: return f"ERROR: 未找到「{iid}」。请用 search_menu 搜索。"
        ok, tmsg = m.check_supply_time(item)
        detail = m.item_detail_text(item.id)
        if not ok: detail += f"\n\n{tmsg}"
        return detail

    if name == "select_item":
        iid = args.get("item_id") or ""
        if not iid: return "请提供item_id。"
        amb = m.check_ambiguity(iid)
        if amb: return amb_msg(iid, amb, m)
        item = m.find_item(iid)
        if not item:
            ids = ", ".join(f"{it.id}({it.name_zh})" for it in list(m._items_by_id.values())[:15])
            return f"ERROR: 未找到「{iid}」。可用: {ids}"
        ok, tmsg = m.check_supply_time(item)
        if not ok: return f"[时段限制] {tmsg}"
        qty = max(1, int(args.get("quantity", 1)))
        addons_want = args.get("addons") or []
        # 同ID+同addon+非套餐 → 合并到已有行
        if not item.is_combo:
            for existing in c._items:
                if existing.menu_item.id == item.id and existing.addons == addons_want:
                    existing.quantity += qty
                    total_qty = sum(it.quantity for it in c._items if it.menu_item.id == item.id)
                    if total_qty > 10:
                        existing.quantity -= qty
                        return f"ERROR:ADD_FAILED | {item.name_zh}最多点10份，购物车已有{total_qty - qty}份。"
                    return f"已加入: {item.name_zh} ×{existing.quantity} 单价${existing.unit_price:.2f} 小计${existing.line_total:.2f}（服务费另计）"
        ci = c.add_item(item.id)
        if not ci: return f"ERROR:ADD_FAILED | 添加{iid}失败。"
        ci.quantity = qty
        # 同类商品总计不超过10份
        total_qty = sum(it.quantity for it in c._items if it.menu_item.id == item.id)
        if total_qty > 10:
            c._items.remove(ci)
            return f"ERROR:ADD_FAILED | {item.name_zh}最多点10份，购物车已有{total_qty - ci.quantity}份。"
        for an in addons_want:
            if an not in item.supports_addon:
                c._items.remove(ci)
                return f"ERROR:ADDON_NOT_SUPPORTED | {item.name_zh}不支持{an}。已回滚。不要对不支持冰饮的菜品加冰。"
            if an not in ci.addons:
                ci.addons.append(an)
        extra = ""
        if item.is_combo and item.combo_groups:
            all_groups = "\n".join(f"  ▸ {g.group_name}: {' / '.join(o.label_zh for o in g.options)}" for g in item.combo_groups)
            first_g = item.combo_groups[0]
            first_opts = " / ".join(o.label_zh for o in first_g.options)
            extra = (f"\n\n套餐{len(item.combo_groups)}组需配置:\n{all_groups}\n"
                     f"请先问客人选{first_g.group_name}({first_opts})。只展示第一组，后续组隐藏。")
        prefix = "⚠️ 需配置: " if (item.is_combo and item.combo_groups) else "已加入: "
        return f"{prefix}{item.name_zh} ×{ci.quantity} 单价${ci.unit_price:.2f} 小计${ci.line_total:.2f}（服务费另计）{extra}"

    if name == "select_option":
        iid = args.get("item_id", "")
        gn = args.get("group_name","")
        sn = args.get("selection_name","")

        idx = c.find_by_id(iid) if iid else 0
        if idx == 0:
            # fallback: 按 group_name 扫描需补配的套餐
            for i, ci in enumerate(c.items, 1):
                if not ci.menu_item.is_combo: continue
                _, missing = ci.is_combo_complete()
                if gn in missing:
                    idx = i
                    break
        if idx < 1 or idx > len(c.items):
            ids = ", ".join(f"{ci.menu_item.id}({ci.menu_item.name_zh})" for ci in c.items)
            return f"ERROR: 找不到套餐。「{iid or gn}」不在购物车中。购物车有: {ids}"
        ci = c.select_combo_option(idx, gn, sn, sn)
        if not ci:
            return f"ERROR:ITEM_NOT_COMBO | 第{idx}项不是套餐。"
        complete, missing = ci.is_combo_complete()
        if complete: return "OK 套餐配置完成。等客人说'下单'后再 confirm_order。"
        next_g = missing[0]
        for g in ci.menu_item.combo_groups:
            if g.group_name == next_g:
                opts = " / ".join(o.label_zh for o in g.options)
                return f"OK 已选。下一组: {next_g} ({opts})"
        return f"OK 已选。还需选: {', '.join(missing)}"

    if name == "add_addon":
        iid = args.get("item_id", "")

        if iid:
            # 只给第一个未加冰的加，不给全部
            for i, ci in enumerate(c.items, 1):
                if ci.menu_item.id == iid and "冰饮" not in ci.addons:
                    ci2, err = c.add_addon(i, "冰饮")
                    if ci2:
                        return f"OK 已加冰饮 (+$0.50)"
                    return f"ERROR:ADDON_FAILED | {err}"
            # 所有都加了冰 → 自动加入新的一杯
            item = m.find_item(iid)
            if not item:
                return f"ERROR:ITEM_NOT_FOUND | 未找到{iid}。请先search_menu找到正确的item_id。"
            if "冰饮" not in item.supports_addon:
                return f"ERROR:ADDON_FAILED | {item.name_zh}不支持冰饮。仅美式咖啡和双倍浓缩咖啡支持。"
            ci_new = c.add_item(item.id)
            if not ci_new:
                return f"ERROR:ADD_FAILED | 添加{iid}失败。"
            ci_new2, err2 = c.add_addon(len(c.items), "冰饮")
            return f"OK 已加入{item.name_zh}并加冰饮 (+$0.50)"
        # 无item_id → 扫描购物车中支持冰饮的项
        for i, ci in enumerate(c.items, 1):
            if "冰饮" in ci.menu_item.supports_addon and "冰饮" not in ci.addons:
                ci3, err3 = c.add_addon(i, "冰饮")
                return f"ERROR:ADDON_FAILED | {err3}" if not ci3 else f"OK 已加冰饮 (+$0.50)"
        return "ERROR:ADDON_FAILED | 购物车中没有支持冰饮的项。"

    if name == "remove_addon":
        iid = args.get("item_id", "")
        if iid:
            idx = c.find_by_id(iid, prefer_incomplete_combo=False)
            if idx == 0:
                return f"ERROR: {iid} 不在购物车中。"
            c.remove_addon(idx, "冰饮")
            return "OK 已删冰饮。"
        # fallback: 扫描有冰饮的项
        for i, ci in enumerate(c.items, 1):
            if "冰饮" in ci.addons:
                c.remove_addon(i, "冰饮")
                return "OK 已删冰饮。"
        return "ERROR: 购物车中没有冰饮可删。"

    if name == "add_remark":
        iid = args.get("item_id", "")
        idx = c.find_by_id(iid, prefer_incomplete_combo=False) if iid else 0
        if idx == 0 and iid:
            return f"ERROR: {iid} 不在购物车中。"
        return c.add_remark(idx if idx else None, args.get("remarks",""))

    if name == "cancel_order":
        keep_id = args.get("keep_item_id", "")
        if keep_id:
            idx = c.find_by_id(keep_id, prefer_incomplete_combo=False)
            if idx == 0:
                ids = ", ".join(f"{ci.menu_item.id}({ci.menu_item.name_zh})" for ci in c.items)
                return f"ERROR: {keep_id} 不在购物车中，无法保留。购物车有: {ids}"
            removed = c.remove_all_except(keep_id)
            kept_name = c.items[0].menu_item.name_zh if c.items else keep_id
            rm_list = "、".join(removed) if removed else "无"
            return f"OK 已保留{kept_name}，删除：{rm_list}。"
        iid = args.get("item_id")
        if iid:
            idx = c.find_by_id(iid, prefer_incomplete_combo=False)
            if idx == 0:
                ids = ", ".join(f"{ci.menu_item.id}({ci.menu_item.name_zh})" for ci in c.items)
                return f"ERROR: {iid} 不在购物车中。购物车有: {ids}"
            ci = c.remove_item(idx)
            return f"OK 已移除{ci.menu_item.name_zh}。" if ci else f"ERROR:REMOVE_FAILED"
        c.clear()
        return "OK 购物车已清空。"

    if name == "recommend":
        raw = args.get("preference_tags","")
        tags = [t.strip() for t in raw.replace("，",",").split(",") if t.strip()]
        include = [t for t in tags if not t.startswith("不含")]
        exclude = [t.replace("不含","") for t in tags if t.startswith("不含")]

        scored = []
        for it in m._items_by_id.values():
            if any(e in it.tags or e in it.name_zh for e in exclude):
                continue
            s = sum(1 for t in include if t in it.name_zh or t in it.tags)
            scored.append((s, it))
        scored.sort(key=lambda x: -x[0])
        if include:
            scored = [(s, it) for s, it in scored if s > 0]
        if not scored:
            scored = [(0, it) for it in list(m._items_by_id.values())[:8]]

        lines = []
        for _, it in scored[:10]:
            time_label = m._supply_time_label(it)
            tags_fmt = f" [{'·'.join(it.tags)}]" if it.tags else ""
            lines.append(f"• {it.name_zh} ${it.price:.2f}{tags_fmt}{time_label} [ID: {it.id}]")
        return "\n".join(lines)

    if name == "view_order":
        text = c.summary_text()
        errs = c.validation_errors()
        if errs: text += "\n\n配置不完整:\n" + "\n".join(f"  · {e}" for e in errs)
        return text

    if name == "confirm_order":
        room = args.get("room_number", "").strip()
        if c.is_empty: return "ERROR:EMPTY_CART | 购物车为空。"
        errs = c.validation_errors()
        if errs:
            fix_hints = []
            for idx, ci in enumerate(c.items, 1):
                if not ci.menu_item.is_combo: continue
                _, missing = ci.is_combo_complete()
                for mg in missing:
                    for g in ci.menu_item.combo_groups:
                        if g.group_name == mg:
                            opts = " / ".join(o.label_zh for o in g.options)
                            fix_hints.append(f"select_option(item_id=\"{ci.menu_item.id}\", group_name=\"{mg}\", selection_name=在[{opts}]中选)")
            return "ERROR:MISSING_GROUP | 配置不完整。\n" + "\n".join(f"  · {h}" for h in fix_hints)
        if not room:
            return "ROOM_NEEDED | 菜品就绪但订单未提交。先问客人房间号，客人回复后再confirm_order。"
        if not room.replace("-","").isdigit():
            return "ROOM_NEEDED | 房号格式异常。请告知房间号，纯数字格式。"
        return f"OK 下单成功。房间{room}。"

    if name == "get_order_history":
        import json as _json
        from pathlib import Path as _Path
        room = args.get("room_number", "").strip()
        path = _Path(__file__).parent / "order.json"
        if not path.exists():
            return "暂无历史订单。"
        orders = _json.loads(path.read_text("utf-8"))
        if room:
            orders = [o for o in orders if o.get("room", "") == room]
        if not orders:
            return f"房间{room}暂无历史订单。" if room else "暂无历史订单。"
        lines = [f"历史订单（{len(orders)}条）："]
        for o in orders[-5:]:
            items = "、".join(f"{it['name']}×{it.get('qty',1)}" for it in o.get("items", []))
            lines.append(f"  · {o['time']} 房号{o.get('room','?')} | {items} | ${o.get('total',0):.2f}")
        return "\n".join(lines)

    return f"ERROR: 未知工具: {name}"


# ══════════════════════════════════════════════════════
# 文本 tool_call 解析
# ══════════════════════════════════════════════════════

_TC_RE = re.compile(r'<tool_call>(.*?)</tool_call>', re.DOTALL)
_FUNC_NAMES = "|".join([
    "browse_menu","search_menu","get_item_detail","select_item","select_option",
    "add_addon","remove_addon","add_remark","cancel_order","recommend","view_order",
    "confirm_order","get_order_history"
])
_FC_RE = re.compile(rf'\b({_FUNC_NAMES})\s*\((\{{.*?\}}|)\)', re.DOTALL)

def parse_text_tc(text: str) -> list[dict]:
    """从文本中解析 tool_call。"""
    out = []
    for m in _TC_RE.finditer(text):
        try:
            d = json.loads(m.group(1))
            a = d.get("arguments",{})
            out.append({"id":f"t{len(out)}","type":"function","function":{"name":d["name"],"arguments":json.dumps(a)}})
        except: pass
    for m in _FC_RE.finditer(text):
        name, a = m.group(1), m.group(2) if len(m.group(2)) > 1 else "{}"
        try: json.loads(a)
        except: a = "{}"
        out.append({"id":f"t{len(out)}","type":"function","function":{"name":name,"arguments":a}})
    return out


def clean_tc_text(text: str) -> str:
    """清理文本中的 tool_call 标记。"""
    text = _TC_RE.sub('', text)
    text = re.sub(rf'\b({_FUNC_NAMES})\s*\([^)]*\)', '', text)
    return text.strip()
