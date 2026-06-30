# Device Agent

这是精简后的课程提交版，保留了运行和阅读项目所需的核心内容：

- `src/`：Agent 核心逻辑、服务端入口、CLI 入口
- `public/`：网页交互界面
- `package.json`：Node.js 依赖与脚本
- `.env.example`：配置示例
- `Agent功能手册.md`：项目功能与设计说明

## 环境要求

- Node.js 20+
- npm
- 本地 Ollama，或兼容 OpenAI Chat Completions 的 vLLM 服务

## 安装

```bash
npm install
```

## 配置

复制 `.env.example` 为 `.env` 后按需修改模型和端口配置。

常见默认值如下：

```env
MODEL_PROVIDER=ollama
OLLAMA_MODEL=qwen3.5:4b
OLLAMA_BASE_URL=http://127.0.0.1:11434
PORT=8100
```

## 启动

```bash
npm start
```

启动后可访问：

- Web UI：`http://127.0.0.1:8100`
- API：`POST http://127.0.0.1:8100/api/device-control`

也可以运行命令行版本：

```bash
npm run chat
```

## 说明

这个压缩包是最小化提交版，因此没有包含测试、数据集、评测脚本、流程图图片、`docs/` 和 `package-lock.json`，只保留核心实现、基础配置和功能说明。
