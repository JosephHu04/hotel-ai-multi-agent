#!/usr/bin/env python3
"""
24小时客房送餐 Agent — CLI 交互入口。

默认使用 Ollama 本地模型（免费，离线），
也可通过 .env 切换到 DeepSeek API。

使用方式:
    python main.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# ---- Windows 终端编码修复 ----
if sys.platform == "win32":
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from dotenv import load_dotenv
from rich.console import Console
from rich.markdown import Markdown
from rich.panel import Panel
from rich.prompt import Prompt
from rich.rule import Rule

from menu import MenuService
from cart import Cart
from agent import OrderAgent
from tools import exec_tool

# ---------------------------------------------------------------------------
# 配置
# ---------------------------------------------------------------------------

def _create_agent() -> tuple[OrderAgent, Console, str]:
    """
    创建 Agent 实例。自动检测使用 Ollama 本地模型还是 DeepSeek API。

    优先级:
      1. 如果设置了 DEEPSEEK_API_KEY，使用 DeepSeek 云端 API
      2. 否则尝试连接本地 Ollama
      3. 都不可用则报错退出
    """
    env_path = Path(__file__).resolve().parent / ".env"
    if env_path.exists():
        load_dotenv(env_path)

    menu = MenuService()
    cart = Cart(menu)
    console = Console()

    deepseek_key = os.getenv("DEEPSEEK_API_KEY", "")

    # ---- 模式1: DeepSeek 云端 ----
    if deepseek_key:
        console.print("[dim]使用 DeepSeek API (云端模式)[/]")
        agent = OrderAgent(
            api_key=deepseek_key,
            menu=menu,
            cart=cart,
            model="deepseek-chat",
            base_url="https://api.deepseek.com"
        )
        return agent, console, "DeepSeek API"

    # ---- 模式2: Ollama 本地 / 远程 ----
    ollama_model = os.getenv("OLLAMA_MODEL", "qwen3:4b-instruct")
    ollama_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1")

    is_local = "localhost" in ollama_url or "127.0.0.1" in ollama_url

    if is_local:
        try:
            from openai import OpenAI
            client = OpenAI(api_key="ollama", base_url=ollama_url)
            models = client.models.list()
            available = [m.id for m in models]
            console.print(f"[dim]检测到 Ollama · 模型: {', '.join(available[:5])}[/]")

            search_names = {ollama_model}
            if not ollama_model.endswith(":latest"):
                search_names.add(ollama_model + ":latest")
            else:
                search_names.add(ollama_model.replace(":latest", ""))

            if not (search_names & set(available)):
                console.print(f"\n[yellow]模型 {ollama_model} 未在 {available} 中找到[/]")
                console.print(f"[yellow]请运行: ollama pull {ollama_model}[/]")
                sys.exit(1)
            ollama_model = next(n for n in search_names if n in available)

        except Exception as e:
            console.print("\n[red]无法连接本地 Ollama！[/]")
            console.print(f"[dim]错误: {e}[/]")
            sys.exit(1)

    agent = OrderAgent(
        api_key="ollama",
        menu=menu,
        cart=cart,
        model=ollama_model,
        base_url=ollama_url,
    )
    return agent, console, f"{'本地' if is_local else '远程'} ({ollama_model})"


WELCOME = """\
# 🏨 24小时客房送餐服务

欢迎来到新加坡五星级酒店客房送餐！
我是您的点餐助手 **小陈** 🧑‍🍳

**快捷命令**：
  `/菜单` · `/搜索 关键词` · `/购物车` · `/清空` · `/下单` · `/帮助` · `/退出`

现在就让我为您介绍菜单吧！请问您想吃点什么？😊
"""


# ---------------------------------------------------------------------------
# 主程序
# ---------------------------------------------------------------------------

def main() -> None:
    console = Console()

    # 初始化 Agent
    agent, console, mode = _create_agent()

    # 欢迎
    console.clear()
    console.print(Markdown(WELCOME))
    console.print(f"[dim]当前: {mode}[/]")
    console.print(Rule(style="dim"))

    # 交互循环
    while True:
        try:
            user_input = Prompt.ask("\n[bold green]您[/]").strip()
        except (EOFError, KeyboardInterrupt):
            console.print("\n\n👋 感谢您的光临，再见！")
            break

        if not user_input:
            continue

        # ---- 内置命令 ----
        lowered = user_input.lower().strip()

        if lowered in ("/退出", "/quit", "/exit", "退出"):
            if not agent.cart.is_empty:
                console.print(
                    "\n[yellow]购物车还有菜品。"
                    "输入 [bold]/下单[/] 确认，或再次退出。[/]"
                )
                try:
                    second = Prompt.ask("\n[bold green]您[/]").strip().lower()
                except (EOFError, KeyboardInterrupt):
                    console.print("\n\n👋 再见！")
                    break
                if second in ("/退出", "/quit", "/exit", "退出"):
                    console.print("\n👋 再见！购物车已清空。")
                    break
                continue
            console.print("\n👋 感谢您的光临，再见！")
            break

        if lowered in ("/帮助", "/help"):
            console.print(Markdown("""\
**快捷命令**:
| 命令 | 功能 |
|------|------|
| `/菜单` `/menu` | 浏览菜单分类 |
| `/搜索 <关键词>` | 搜索菜品 |
| `/购物车` `/cart` | 查看购物车和账单 |
| `/清空` | 清空购物车 |
| `/下单` | 确认下单 |
| `/帮助` | 显示此帮助 |
| `/退出` | 退出 |
"""))
            continue

        if lowered in ("/菜单", "/menu"):
            console.print(Markdown(agent.menu.category_list_text()))
            continue

        if lowered.startswith(("/搜索 ", "/search ")):
            kw = user_input.split(" ", 1)[1] if " " in user_input else ""
            if kw:
                console.print(Markdown(agent.menu.search_results_text(kw)))
            continue

        if lowered in ("/购物车", "/cart"):
            console.print(Markdown(agent.cart.summary_text()))
            continue

        if lowered in ("/清空", "/clear"):
            agent.cart.clear()
            console.print("🧹 购物车已清空。")
            continue

        if lowered in ("/下单",):
            if agent.cart.is_empty:
                console.print("🛒 购物车是空的，请先点餐。")
                continue
            console.print(Markdown(agent.cart.summary_text()))
            ok = Prompt.ask(
                "\n[bold yellow]确认下单？(yes/no)[/]",
                default="yes",
            )
            if ok.lower() in ("yes", "y", "是", "确认"):
                result = exec_tool("confirm_order", {"room_number": agent.room_number}, agent.menu, agent.cart)
                if "OK 下单成功" in result:
                    agent._save_order(agent.room_number)
                    agent.cart.clear()
                    print(f"\n📋 订单已保存 → order.json")
                console.print(Markdown(result))
            else:
                console.print("好的，继续点餐～")
            continue

        # ---- 调用 Agent ----
        with console.status("[dim]小陈正在思考...[/]"):
            try:
                reply = agent.chat(user_input)
            except Exception as e:
                reply = f"出错了: {e}"

        console.print()
        console.print(Panel.fit(
            Markdown(reply),
            title="小陈",
            border_style="green",
        ))


if __name__ == "__main__":
    main()
