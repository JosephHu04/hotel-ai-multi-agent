const elements = {
  chatForm: document.querySelector("#chat-form"),
  chatScroll: document.querySelector("#chat-scroll"),
  connectionStatus: document.querySelector("#connection-status"),
  deviceList: document.querySelector("#device-list"),
  input: document.querySelector("#message-input"),
  messages: document.querySelector("#messages"),
  modelName: document.querySelector("#model-name"),
  modelRole: document.querySelector("#model-role"),
  newChat: document.querySelector("#new-chat"),
  refreshDevices: document.querySelector("#refresh-devices"),
  resetDevices: document.querySelector("#reset-devices"),
  roomNumber: document.querySelector("#room-number"),
  sendButton: document.querySelector("#send-button"),
  toast: document.querySelector("#toast"),
};

const deviceLabels = {
  light: "灯",
  curtain: "窗帘",
  air_conditioner: "空调",
  screen: "客房屏幕",
  speaker: "音箱",
  scene: "场景",
  dnd_indicator: "请勿打扰",
  mur_indicator: "请即打扫",
};

const lightLocationLabels = {
  room: "房间灯",
  bathroom: "卫生间灯",
  corridor: "廊灯",
  bedside: "床头灯",
};

const lightLocationOrder = ["room", "bathroom", "corridor", "bedside"];
const deviceOrder = Object.keys(deviceLabels);
const sessionStorageKey = "device-control-agent-session";
let sessionId = getOrCreateSession();
let busy = false;
let toastTimer;
let modelDisplayName = "千问 3.5 4B";

function randomUUID() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback for insecure contexts (HTTP non-localhost)
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(
    /[xy]/g,
    (c) => ((Math.random() * 16) | (c === "x" ? 0 : 8)).toString(16),
  );
}

function getOrCreateSession() {
  const existing = localStorage.getItem(sessionStorageKey);
  if (existing) return existing;
  const next = `web-${randomUUID()}`;
  localStorage.setItem(sessionStorageKey, next);
  return next;
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function currentTime() {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

function appendMessage(role, text, options = {}) {
  const row = createElement("div", `message ${role}`);
  const avatar = createElement(
    "div",
    "avatar",
    role === "user" ? "您" : "管家",
  );
  const bubble = createElement("div", "bubble");

  if (options.loading) {
    bubble.dataset.loading = "true";
    const typing = createElement("div", "typing");
    typing.append(document.createElement("i"));
    typing.append(document.createElement("i"));
    typing.append(document.createElement("i"));
    bubble.append(typing);
  } else {
    bubble.append(createElement("div", "", text));
    bubble.append(createElement("div", "message-meta", currentTime()));
  }

  row.append(avatar, bubble);
  elements.messages.append(row);
  scrollToBottom();
  return row;
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    elements.chatScroll.scrollTop = elements.chatScroll.scrollHeight;
  });
}

function setBusy(nextBusy) {
  busy = nextBusy;
  elements.sendButton.disabled = nextBusy;
  elements.input.disabled = nextBusy;
  elements.connectionStatus.textContent = nextBusy
    ? `${modelDisplayName} 正在理解您的需求...`
    : "客房系统已连接";
}

function showToast(message) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("visible");
  }, 2600);
}

async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(options.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || "请求失败，请稍后再试。");
  }
  return body;
}

function isDeviceActive(device) {
  if (!device.online) return false;
  const attributes = device.attributes ?? {};
  if (typeof attributes.on === "boolean") return attributes.on;
  if (typeof attributes.playing === "boolean") return attributes.playing;
  if (typeof attributes.activeScene === "string") return true;
  if (device._locationState) return device._locationState.on;
  return true;
}

function isLightLocationActive(locState) {
  if (!locState) return false;
  return locState.on === true;
}

function formatAcMode(mode) {
  const labels = {
    auto: "自动",
    cool: "制冷",
    heat: "制热",
    dry: "除湿",
    fan: "送风",
  };
  return labels[mode] ?? mode;
}

function formatDeviceValue(device) {
  const online = device._kind === "light_location" ? device._parentOnline : device.online;
  if (!online) return "设备离线";
  const attributes = device.attributes ?? {};

  if (device._locationState) {
    const loc = device._locationState;
    return loc.on ? `已开启 · 亮度 ${loc.brightness}%` : "已关闭";
  }

  if (typeof attributes.temperatureC === "number") {
    const details = [`${attributes.temperatureC}°C`];
    if (attributes.mode) details.push(formatAcMode(attributes.mode));
    if (typeof attributes.fanSpeed === "number") {
      details.push(`风速${attributes.fanSpeed}%`);
    }
    return details.join(" · ");
  }
  if (typeof attributes.position === "number") {
    return `开启 ${attributes.position}%`;
  }
  if (typeof attributes.brightness === "number") {
    return `${attributes.on ? "开启" : "关闭"} · 亮度 ${attributes.brightness}%`;
  }
  if (typeof attributes.playing === "boolean") {
    return attributes.playing
      ? `正在播放 · 音量 ${attributes.volume ?? "-"}`
      : "已暂停";
  }
  if (typeof attributes.volume === "number") {
    return `${attributes.on ? "开启" : "关闭"} · 音量 ${attributes.volume}`;
  }
  if ("activeScene" in attributes) {
    return typeof attributes.activeScene === "string"
      ? `当前：${attributes.activeScene}`
      : "未启用场景";
  }
  if (typeof attributes.on === "boolean") {
    return attributes.on ? "已开启" : "已关闭";
  }
  return "状态正常";
}

function renderDevices(devices) {
  elements.deviceList.replaceChildren();

  // Expand light device into per-location virtual devices
  const expanded = [];
  for (const device of devices) {
    if (device.target === "light" && device.attributes?.locations) {
      const locations = device.attributes.locations;
      for (const locKey of lightLocationOrder) {
        const locState = locations[locKey];
        if (locState) {
          expanded.push({
            _kind: "light_location",
            _sortKey: `light_${locKey}`,
            _locationKey: locKey,
            _locationState: locState,
            _parentOnline: device.online,
            target: "light",
          });
        }
      }
    } else {
      expanded.push({
        ...device,
        _sortKey: device.target,
      });
    }
  }

  expanded.sort((left, right) => {
    const leftTarget = left._kind === "light_location" ? "light" : (left._sortKey ?? "");
    const rightTarget = right._kind === "light_location" ? "light" : (right._sortKey ?? "");
    return deviceOrder.indexOf(leftTarget) - deviceOrder.indexOf(rightTarget);
  });

  for (const item of expanded) {
    const card = createElement("article", "device-card");

    if (item._kind === "light_location") {
      const active = isLightLocationActive(item._locationState);
      if (active) card.classList.add("active");
      if (!item._parentOnline) card.classList.add("offline");

      const title = createElement("div", "device-title");
      title.append(createElement("span", "device-dot"));
      title.append(
        createElement(
          "span",
          "device-name",
          lightLocationLabels[item._locationKey] ?? item._locationKey,
        ),
      );
      card.append(title);
      card.append(
        createElement("p", "device-value", formatDeviceValue(item)),
      );
    } else {
      if (isDeviceActive(item)) card.classList.add("active");
      if (!item.online) card.classList.add("offline");

      const title = createElement("div", "device-title");
      title.append(createElement("span", "device-dot"));
      title.append(
        createElement(
          "span",
          "device-name",
          deviceLabels[item.target] ?? item.target,
        ),
      );
      card.append(title);
      card.append(
        createElement("p", "device-value", formatDeviceValue(item)),
      );
    }

    elements.deviceList.append(card);
  }
}

async function loadConfig() {
  const config = await requestJson("/api/config");
  elements.roomNumber.textContent = config.roomId;
  modelDisplayName = formatModelName(config.model);
  elements.modelName.textContent = modelDisplayName;
  elements.modelRole.textContent = `${modelDisplayName} 一次理解需求，系统负责校验执行`;
}

function formatModelName(description) {
  const text = String(description ?? "");
  const vllmModel = text.match(/vLLM\/OpenAI-compatible\s+([^\s]+)/i)?.[1];
  if (vllmModel) return formatQwenModel(vllmModel, "vLLM");

  const ollamaModel = text.match(/Ollama\s+([^\s]+)/i)?.[1];
  if (ollamaModel) return formatQwenModel(ollamaModel, "本地");

  return formatQwenModel(text);
}

function formatQwenModel(model, prefix = "") {
  if (/qwen3\.5:4b|qwen35-4b|qwen3\.5-4b|Qwen3\.5-4B/i.test(model)) {
    return `${prefix ? `${prefix} ` : ""}千问 3.5 4B`;
  }
  if (/qwen/i.test(model)) return `${prefix ? `${prefix} ` : ""}千问 ${model}`;
  return model || "千问 3.5 4B";
}

async function loadDevices() {
  const body = await requestJson("/api/states");
  renderDevices(body.devices);
}

async function sendMessage(rawMessage) {
  const message = rawMessage.trim();
  if (!message || busy) return;

  appendMessage("user", message);
  elements.input.value = "";
  resizeInput();
  setBusy(true);
  const loadingRow = appendMessage("assistant", "", { loading: true });

  try {
    const result = await requestJson("/api/device-control", {
      method: "POST",
      body: JSON.stringify({ message, sessionId }),
    });
    sessionId = result.sessionId;
    localStorage.setItem(sessionStorageKey, sessionId);
    loadingRow.remove();
    appendMessage("assistant", result.reply);
    renderDevices(result.devices);
  } catch (error) {
    loadingRow.remove();
    appendMessage(
      "assistant",
      error instanceof Error
        ? error.message
        : "智能管家暂时无法处理请求，请稍后再试。",
    );
  } finally {
    setBusy(false);
    elements.input.focus();
  }
}

function resizeInput() {
  elements.input.style.height = "auto";
  elements.input.style.height = `${Math.min(elements.input.scrollHeight, 128)}px`;
}

elements.chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void sendMessage(elements.input.value);
});

elements.input.addEventListener("input", resizeInput);
elements.input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.chatForm.requestSubmit();
  }
});

document.querySelectorAll("[data-prompt]").forEach((button) => {
  button.addEventListener("click", () => {
    void sendMessage(button.dataset.prompt ?? "");
  });
});

elements.refreshDevices.addEventListener("click", async () => {
  try {
    await loadDevices();
    showToast("设备状态已刷新");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "刷新失败");
  }
});

elements.resetDevices.addEventListener("click", async () => {
  try {
    const body = await requestJson("/api/reset", {
      method: "POST",
      body: "{}",
    });
    renderDevices(body.devices);
    showToast("房间设备已恢复默认状态");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "重置失败");
  }
});

elements.newChat.addEventListener("click", () => {
  sessionId = `web-${randomUUID()}`;
  localStorage.setItem(sessionStorageKey, sessionId);
  elements.messages.replaceChildren();
  showToast("已开始新对话");
  elements.input.focus();
});

async function bootstrap() {
  try {
    await Promise.all([loadConfig(), loadDevices()]);
    elements.connectionStatus.textContent = "客房系统已连接";
    appendMessage(
      "assistant",
      "您好，我是本房间的智能管家。您可以直接说“开灯”“有点热”或“窗帘关一半”。",
    );
  } catch (error) {
    elements.connectionStatus.textContent = "客房系统连接失败";
    showToast(error instanceof Error ? error.message : "连接失败");
  }
}

void bootstrap();
