"""
Agent 核心 — 酒店点餐 (Qwen3-4B via Ollama Native API)。
"""
import json
import re
from pathlib import Path
from datetime import datetime
from dataclasses import dataclass

import requests

from menu import MenuService
from cart import Cart
from tools import TOOLS, exec_tool, parse_text_tc, clean_tc_text
from prompt import SYSTEM_PROMPT as _SP_BASE

# 中文数字映射
_CN_NUM = {"一":1,"二":2,"两":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9,"十":10}

# ══════════════════════════════════════════════════════
# Ollama 原生 API 客户端
# ══════════════════════════════════════════════════════

@dataclass
class _Fn: name: str; arguments: str
@dataclass
class _TC: id: str; function: _Fn; type: str = "function"
@dataclass
class _Msg: content: str; tool_calls: list[_TC] | None = None
@dataclass
class _Choice: message: _Msg
@dataclass
class _Resp: choices: list[_Choice]

class _Completions:
    def __init__(self, c): self._c = c
    def create(self, **kw) -> _Resp: return self._c._chat(**kw)

class _Chat:
    def __init__(self, c): self.completions = _Completions(c)

class OllamaClient:
    """Ollama /api/chat 原生客户端（Session 复用连接）。"""
    def __init__(self, base: str, model: str = "qwen3:4b-instruct"):
        self._url = base.replace("/v1", "") + "/api/chat"
        self._sess = requests.Session()
        self._sess.headers["Connection"] = "keep-alive"
        self._model = model
        self.chat = _Chat(self)

    def _chat(self, messages, tools=None, temperature=0.7, max_tokens=200,
              top_p=None, repetition_penalty=None, **kw) -> _Resp:
        fixed = []
        for m in messages:
            m2 = dict(m)
            for tc in m2.get("tool_calls", []):
                a = tc["function"].get("arguments", "{}")
                tc["function"]["arguments"] = json.loads(a) if isinstance(a, str) else (a if isinstance(a, dict) else {})
            if m2.get("role") == "assistant" and "content" not in m2:
                m2["content"] = ""
            fixed.append(m2)

        opts = {"temperature": temperature, "num_predict": max_tokens, "num_ctx": 8192}
        opts["enable_thinking"] = False
        if top_p is not None:
            opts["top_p"] = top_p
        if repetition_penalty is not None:
            opts["repeat_penalty"] = repetition_penalty
        r = self._sess.post(self._url, json={
            "model": self._model, "messages": fixed, "stream": False,
            "tools": tools or [],
            "options": opts,
        }, timeout=120)
        if r.status_code != 200:
            raise RuntimeError(f"Ollama {r.status_code}: {r.text[:300]}")
        data = r.json()
        msg = data.get("message", {})
        tcs = []
        for i, tc in enumerate(msg.get("tool_calls", [])):
            a = tc["function"].get("arguments", {})
            if isinstance(a, dict): a = json.dumps(a, ensure_ascii=False)
            tcs.append(_TC(id=tc.get("id", f"c{i}"), function=_Fn(name=tc["function"]["name"], arguments=a)))
        return _Resp(choices=[_Choice(message=_Msg(content=msg.get("content") or "", tool_calls=tcs or None))])

# ══════════════════════════════════════════════════════
# Agent
# ══════════════════════════════════════════════════════

class OrderAgent:
    def __init__(self, api_key="ollama", menu=None, cart=None, model="qwen3:4b-instruct", base_url="http://localhost:11434/v1"):
        self._model = model
        self._is_openai = not ("localhost" in base_url or "127.0.0.1" in base_url)
        if self._is_openai:
            self._client = _openai_client(api_key, base_url)
        else:
            self._client = OllamaClient(base_url, model=model)
        self.menu = menu or MenuService()
        self.cart = cart or Cart(self.menu)
        self.room_number = ""
        self._msgs: list[dict] = [{"role":"system","content":self._build_sp()}]
        self._verbose = True
        self._lang = "zh"

    def _build_sp(self):
        return _SP_BASE.format(time_now=datetime.now().strftime("%Y-%m-%d %H:%M"))

    @property
    def verbose(self): return self._verbose
    @verbose.setter
    def verbose(self, v: bool): self._verbose = v

    def reset(self):
        self._msgs = [{"role":"system","content":self._build_sp()}]
        self.cart.clear()
        self.room_number = ""

    # ── 滑动窗口 ──

    def _trim_history(self, max_rounds: int = 10):
        """只保留 system prompt + 最近 N 轮用户对话，防止上下文溢出。"""
        user_indices = [i for i, m in enumerate(self._msgs) if m["role"] == "user"]
        if len(user_indices) <= max_rounds:
            return
        cutoff = user_indices[-max_rounds]
        self._msgs = [self._msgs[0]] + self._msgs[cutoff:]

    # ── 对话 ──

    def _exec_one(self, name: str, arguments, call_id: str, tlog: list, combo_remind: str) -> tuple[str, str | None]:
        if isinstance(arguments, str):
            a = json.loads(arguments)
        elif isinstance(arguments, dict):
            a = arguments
        else:
            a = {}

        # 混合加冰：代码层拆分。_ice_done 存 item_id，只拦截同菜品的后续调用
        _ice_item = getattr(self, '_ice_done', "")
        if _ice_item and name in ("select_item", "add_addon") and a.get("item_id", "") == _ice_item:
            return combo_remind, None
        if name == "select_item" and getattr(self, '_ice_split', None):
            iced_qty, plain_qty = self._ice_split
            self._ice_split = None
            iid = a.get("item_id", "")
            self._ice_done = iid
            # 不执行模型的 select_item，用精确数量代替
            r1 = exec_tool("select_item", {"item_id": iid, "quantity": iced_qty, "addons": ["冰饮"]}, self.menu, self.cart)
            r2 = exec_tool("select_item", {"item_id": iid, "quantity": plain_qty}, self.menu, self.cart)
            if self._verbose:
                print(f"  🔧 select_item(iced×{iced_qty})  🔧 select_item(plain×{plain_qty})", flush=True)
            self._msgs.append({"role": "tool", "tool_call_id": call_id, "content": f"{r1}\n{r2}"})
            tlog.append({"n": "select_item", "ok": True})
            tlog.append({"n": "select_item", "ok": True})
            return combo_remind, None

        r = exec_tool(name, a, self.menu, self.cart)
        if name == "select_item" and "套餐" in r and "需配置" in r:
            combo_remind = r
        if name == "confirm_order" and "OK 下单成功" in r:
            self._save_order(a.get("room_number", "") or self.room_number)
            self.cart.clear()
        if self._verbose:
            print(f"  🔧 {name}({json.dumps(a, ensure_ascii=False)[:80]})", flush=True)
        tlog.append({"n": name, "ok": not self._is_err(r)})
        self._msgs.append({"role": "tool", "tool_call_id": call_id, "content": r})
        direct = None
        if name == "browse_menu" and not self._is_err(r) and ("我们有" in r or "We have" in r):
            direct = self.menu.category_list_text(lang=getattr(self, '_lang', 'zh'))
        if name == "view_order" and not self._is_err(r):
            direct = r
        return combo_remind, direct

    def chat(self, user_input: str, temperature=0.5, top_p=None, repetition_penalty=None) -> str:
        self._trim_history()
        # 语言锚定：英文输入→补充英文指令，抵抗97行中文prompt的惯性
        alpha_chars = re.sub(r'[^a-zA-Z]', '', user_input)
        cn_chars = re.sub(r'[^一-鿿]', '', user_input)
        if len(alpha_chars) > len(cn_chars) and len(alpha_chars) > 3:
            user_input = f"[IMPORTANT: Reply in English only, no Chinese.] {user_input}"
            self._lang = "en"
        else:
            self._lang = "zh"
        # 询问具体菜品 → 强制 search_menu，避免模型当分类浏览
        if re.search(r'(想知道|了解|什么是|什么是|介绍一下).{2,}', user_input):
            user_input = f"[内部] 客人想了解具体菜品，先search_menu提取关键词搜一下。不要走browse_menu。\n{user_input}"
        # 纯指代词
        if re.search(r'\b(another one|one more|the same|same one|same thing|再来一[份杯个]|再来[份杯个]|还要一[份杯个]|再加一[份杯个]|一样的|来一样的|同样来|跟刚才一样|跟上一个一样)\b', user_input):
            for ci in reversed(self.cart.items):
                if ci.menu_item.id:
                    user_input = f"[内部] 客人要再来一份{ci.menu_item.name_zh}。直接select_item(item_id=\"{ci.menu_item.id}\")，不要search_menu。\n{user_input}"
                    break
        # 混合加冰拆分：检测"X杯加冰Y杯不加"模式
        self._ice_split = None
        self._ice_done = ""
        def _ice_n(s): return _CN_NUM.get(s.strip(), int(s) if s.strip().isdigit() else 0)
        _iced = _plain = 0
        for _m in re.finditer(r'([\d一二两三四五六七八九十]+)\s*杯[^，。,.]{0,3}(加冰|冰的)', user_input):
            _iced += _ice_n(_m.group(1))
        for _m in re.finditer(r'([\d一二两三四五六七八九十]+)\s*杯[^，。,.]{0,3}(不加|不要冰|去冰)', user_input):
            _plain += _ice_n(_m.group(1))
        if _iced > 0 and _plain > 0:
            self._ice_split = (_iced, _plain)
        self._msgs.append({"role":"user","content":user_input})
        tlog = []
        combo_remind = ""

        for _ in range(16):
            kwargs = dict(model=self._model, messages=self._msgs, tools=TOOLS,
                          temperature=temperature, max_tokens=200)
            if self._is_openai:
                kwargs["extra_body"] = {"chat_template_kwargs": {"enable_thinking": False}}
            else:
                kwargs["top_p"] = top_p
                kwargs["repetition_penalty"] = repetition_penalty
            resp = self._client.chat.completions.create(**kwargs)
            msg = resp.choices[0].message
            text = msg.content or ""

            # 原生 tool_calls
            if msg.tool_calls:
                recs = [{"id":tc.id,"type":"function","function":{"name":tc.function.name,"arguments":tc.function.arguments}} for tc in msg.tool_calls]
                self._msgs.append({"role":"assistant","content":text or None,"tool_calls":recs})
                for tc in msg.tool_calls:
                    combo_remind, direct = self._exec_one(tc.function.name, tc.function.arguments, tc.id, tlog, combo_remind)
                    if direct:
                        if self._verbose and tlog: self._summary(tlog)
                        return self._clean_display(direct)
                continue

            # 文本 tool_call
            tcs = parse_text_tc(text)
            if tcs:
                clean = clean_tc_text(text)
                self._msgs.append({"role":"assistant","content":clean or None})
                for tc in tcs:
                    fn = tc["function"]
                    combo_remind, direct = self._exec_one(fn["name"], fn["arguments"], tc["id"], tlog, combo_remind)
                    if direct:
                        if self._verbose and tlog: self._summary(tlog)
                        return self._clean_display(direct)
                continue

            # 纯文本
            self._msgs.append({"role":"assistant","content":text})
            if combo_remind and "套餐" in combo_remind and "需配置" in combo_remind:
                first_group = re.search(r"▸\s*(\S+)\s*[:：]", combo_remind)
                first_opts = re.search(r"请先问客人选\S+\s*\((.+?)\)", combo_remind)
                if first_group and first_opts and first_group.group(1) not in text:
                    hint = f"先选{first_group.group(1)}吧：{first_opts.group(1)}，您要哪个？"
                    self._msgs.append({"role":"user","content":f"[内部] 套餐还没配置完。{hint}"})
                    continue
            if self._verbose and tlog: self._summary(tlog)
            return self._clean_display(text)

        if self._verbose and tlog: self._summary(tlog)
        return self._clean_display("（达到最大轮次）")

    # ── 订单持久化 ──

    def _save_order(self, room=""):
        path = Path(__file__).parent / "order.json"
        orders = json.loads(path.read_text("utf-8")) if path.exists() else []
        orders.append({
            "order_id": len(orders)+1,
            "time": datetime.now().isoformat(timespec="seconds"),
            "room": room or "未提供",
            "model": self._model,
            "items": [{"name": ci.menu_item.name_zh, "id": ci.menu_item.id,
                        "price": ci.unit_price, "qty": ci.quantity,
                        "combo": ci.combo_selections_label, "addons": ci.addons,
                        "remarks": ci.remarks}
                      for ci in self.cart.items],
            "subtotal": round(self.cart.subtotal, 2),
            "service_charge": round(self.cart.service_charge, 2),
            "total": round(self.cart.total, 2),
        })
        path.write_text(json.dumps(orders, ensure_ascii=False, indent=2), "utf-8")

    @staticmethod
    def _is_err(result: str) -> bool:
        return result.startswith("ERROR:") or result.startswith("[歧义]") or result.startswith("[时段限制]") or result.startswith("未找到")

    @staticmethod
    def _clean_display(text: str) -> str:
        """去掉工具内部标记，不暴露给客人。"""
        text = re.sub(r'\s*\[ID:\s*[^\]]+\]', '', text)
        text = re.sub(r'\[歧义\]\s*', '', text)
        text = re.sub(r'\n{3,}', '\n\n', text)
        return text.strip()

    def _summary(self, tlog):
        ok = sum(1 for t in tlog if t["ok"])
        has = any(t["n"] == "confirm_order" and t["ok"] for t in tlog)
        st = "🎉 已下单" if has else (f"🛒 {self.cart.count}件 ${self.cart.total:.2f}" if self.cart.count else "🛒 空")
        print(f"  {'─'*30}\n  📊 {st} | 工具: {ok}/{len(tlog)} 成功\n  {'─'*30}", flush=True)

    @property
    def conversation_history(self): return list(self._msgs)


def _openai_client(api_key, base_url):
    from openai import OpenAI
    return OpenAI(api_key=api_key, base_url=base_url)
