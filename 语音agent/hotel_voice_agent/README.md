# Hotel ASR-TTS Agent

酒店语音服务（纯 ASR/TTS），负责语音识别和语音合成，**不负责业务路由**。

业务路由由 Router Agent 负责。统一聊天界面同时连接 Router API 和 ASR/TTS API，实现完整的文本/语音交互。

## 架构

```
用户 → 统一聊天面板（ui界面文件/路由agent聊天面板.html）
        │
        ├─ 文本输入 → POST Router /api/chat → 展示 response + dispatch_results
        │
        └─ 语音输入 → 录音 → POST Voice /api/asr → transcript
                       → POST Router /api/chat → response + dispatch_results
                       → POST Voice /api/tts → 播放音频 + 展示 dispatch_results
```

## 功能

- **ASR**：复用 `funasr/Fun-ASR`（Fun-ASR-Nano），支持普通话、英语、粤语识别。
- **TTS**：复用 `cosyvoice/pretrained_models/Fun-CosyVoice3-0.5B`，支持多语种播报。
- **模型预热**：启动时自动加载 ASR/TTS 模型，后续接口复用同一实例。
- 浏览器端 `AudioContext + encodeWav` 生成 16k wav 上传，不依赖 ffmpeg。

## API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查，返回模型文件是否存在 |
| GET | `/api/config` | 返回当前配置（API 地址、语言列表、模型路径） |
| POST | `/api/asr` | **纯语音识别**：上传音频文件，返回 `{transcript, language, confidence}` |
| POST | `/api/tts` | **纯语音合成**：输入 `{text, language}`，返回 `{audio_base64, audio_mime, sample_rate, language}` |
| POST | `/api/chat/text` | （保留）文本聊天：ASR 语言检测 → Router → TTS |
| POST | `/api/chat/audio` | （保留）音频聊天：ASR → Router → TTS |
| WS | `/api/chat/ws` | （保留）WebSocket 流式聊天 |

### POST /api/asr

请求：`multipart/form-data`，字段 `audio`（WAV 文件，建议 16k 单声道）。

响应：
```json
{
  "transcript": "请问早餐几点开始",
  "language": "zh",
  "confidence": 0.95
}
```

### POST /api/tts

请求：
```json
{
  "text": "早餐在二楼餐厅供应，时间为早上六点半到十点。",
  "language": "auto"
}
```

`language` 可选 `auto`（默认，自动检测）、`zh`、`en`、`yue`。

响应：
```json
{
  "audio_base64": "UklGRi4...",
  "audio_mime": "audio/wav",
  "sample_rate": 24000,
  "language": "zh"
}
```

## 目录

```text
hotel_voice_agent/
  app/
    main.py          — FastAPI 应用 & 全部端点
    config.py        — 配置（模型路径、设备、Chat API 地址等）
    schemas.py       — Pydantic 数据模型
    services/
      asr.py         — FunASRService（语音识别）
      tts.py         — CosyVoiceService（语音合成）
      llm.py         — HttpChatClient（向 Router 发 HTTP 请求）
      text_postprocess.py — 语言检测 & 文本清理
      asr_postprocess.py  — ASR 后处理（热词、数字归一化）
      cosyvoice/     — CosyVoice 模型代码（上游，不修改）
  static/
    index.html       — 语音 Agent 自带测试页面
    styles.css
    app.js
  .env.example
  requirements.txt
  README.md
```

## 启动顺序

### 1. 启动 ASR/TTS Agent

```powershell
cd hotel_voice_agent
uvicorn app.main:app --host 0.0.0.0 --port 7860
```

启动日志中应能看到：
```
warming up ASR model
warming up TTS model and speaker cache
ASR and TTS warmup complete
```

验证：
```bash
curl http://127.0.0.1:7860/api/health
# → {"status":"ok","asr_model_exists":true,"tts_model_exists":true,"tts_prompt_exists":true}
```

### 2. 确认 Router Agent 在线

```bash
curl http://192.168.252.11:8080/api/health
# → {"status":"ok","agent":"RouterAgent",...}
```

### 3. 打开统一聊天面板

浏览器访问 Router Agent 的聊天页面：
```
http://192.168.252.11:8080/chat
```

或直接打开文件：
```
ui界面文件/路由agent聊天面板.html
```

### 4. 测试

**文本测试**：在输入框输入 "请问早餐几点开始？"，点击发送。
- 请求链路：`POST ROUTER_API/api/chat → 展示 response + dispatch_results`

**语音测试**：点击 🎤 按钮录音，说完后再次点击停止。
- 请求链路：`录音 → POST VOICE_API/api/asr → POST ROUTER_API/api/chat → POST VOICE_API/api/tts → 播放音频`
- dispatch_results 仍会在聊天区展示各 Agent 耗时和状态。

**TTS 开关**：点击 🔊 按钮可切换语音播报开/关。关闭后语音输入只做 ASR + Router，不合成语音。

## 配置

默认配置已指向当前仓库里的模型路径。需要改路径或设备时，可参考 `.env.example` 设置环境变量。

常用变量：

```powershell
$env:HOTEL_AGENT_DEVICE="cuda:0"
$env:HOTEL_AGENT_ASR_DEVICE="cuda:0"
$env:HOTEL_AGENT_CHAT_API_URL="http://192.168.252.11:8080/api/chat"
$env:HOTEL_AGENT_TTS_MODE="instruct2"
$env:HOTEL_AGENT_TTS_CACHE_ENABLED="true"
```

`HOTEL_AGENT_TTS_MODE` 可选：

- `instruct2`：默认，适合控制中文、英文、粤语播报风格。
- `zero_shot`：只按 prompt 音频和 prompt 文本做音色复刻，不额外给语言风格指令。
- `cross_lingual`：只用 prompt 音频提取音色，适合不知道 prompt 音频实际内容的参考音频。

默认开启音色缓存。第一次合成某个模式/语言时会提取一次 prompt 音色，后续会复用缓存 speaker id。`instruct2` 会按语言分别缓存，避免普通话、英语、粤语的播报指令互相覆盖。

## 统一聊天面板 API 配置

面板顶部集中配置了两个常量：

```javascript
const ROUTER_API = 'http://192.168.252.11:8080/api/chat';
const VOICE_API = 'http://192.168.252.11:7860';
```

如果 ASR/TTS Agent 部署在其他 IP，只需修改 `VOICE_API`。
如果 Router Agent 部署在其他 IP，只需修改 `ROUTER_API`。

## 同语种回复测试文本

```text
普通话：请问早餐几点开始？
English: What time does breakfast start?
粤语：我想问下早餐有咩食，几点开始喇？
```
