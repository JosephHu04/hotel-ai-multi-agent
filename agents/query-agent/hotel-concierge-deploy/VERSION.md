# 🏨 hotel-asking_agent — 版本说明

GitHub: https://github.com/BocrieM11/hotel-asking_agent

---

## 当前版本: v4.1

| 项目 | 说明 |
|------|------|
| **架构** | LangGraph 三节点状态机 |
| **模型** | vLLM 远程推理 (默认 qwen35-4b) |
| **检索** | 增强关键词 (同义词扩展 + 标题加权 + 文件名匹配) |
| **意图分类** | 代码层关键词路由 |
| **服务边界** | 双重保险 (预处理+回复检测) |
| **知识库** | kb/*.md (6文件, 91段落) |
| **依赖** | 纯 Node.js 内置模块，零 npm 依赖 |
| **LLM 地址** | vLLM (通过 `LLM_BASE_URL` 环境变量配置，默认 localhost:8013) |

---

## v4.1 改进 (vs v4.0)

- ❌ 移除 bge-m3 语义向量 → 不再需要 Ollama
- ✅ 新增同义词词典 (21组) — "撸铁"自动映射"健身"
- ✅ 标题加权 — 段落标题命中额外加分
- ✅ 文件名匹配 — 跨文件关联检索
- ✅ 召回 top5→top7 — 更多上下文给 LLM
- ✅ 启动时间从 ~60s 降到 0s（无需构建向量索引）

---

## 快速启动

```bash
cd engine
# 默认连接 vLLM 服务器
node api-server.js
# → http://localhost:3009/chat

# 或指定 LLM 地址
LLM_BASE_URL=http://your-server:8013 LLM_MODEL=your-model node api-server.js
```

- 模型: vLLM 服务器 (默认 localhost:8013，通过 LLM_BASE_URL 配置)
- 检索: 增强关键词 + 同义词词典
- 知识库: kb/*.md (6文件, 91段落)
- 启动日志: `[KB] 知识库加载完成 (91段落, 6文件)`
