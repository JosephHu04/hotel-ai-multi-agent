import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createConfiguredPlanner,
  createHotelControlAgent,
  InMemoryDeviceController,
  type DeviceController,
  type DeviceState,
  type HotelControlAgent,
  type PlannerSelection,
} from "./agent/index.js";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_ROOT = resolve(PROJECT_ROOT, "public");
const MAX_BODY_BYTES = 32_768;

const STATIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/app.js", "app.js"],
  ["/styles.css", "styles.css"],
]);

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

export interface DeviceControlWebAppOptions {
  roomId?: string;
  devices?: DeviceController;
  selection?: PlannerSelection;
}

export interface DeviceControlWebApp {
  roomId: string;
  devices: DeviceController;
  agent: HotelControlAgent;
  selection: PlannerSelection;
  server: Server;
}

function sendJson(
  response: ServerResponse,
  status: number,
  payload: unknown,
): void {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new Error("request_too_large");
    chunks.push(buffer);
  }

  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("invalid_json");
  }
}

const LOG_FILE = resolve(PROJECT_ROOT, "server.log");
const MAX_LOG_LINES = 500;

function apiLog(line: string): void {
  try {
    appendFileSync(LOG_FILE, line + "\n", "utf8");
    const content = readFileSync(LOG_FILE, "utf8");
    const lines = content.split("\n").filter(Boolean);
    if (lines.length > MAX_LOG_LINES) {
      writeFileSync(LOG_FILE, lines.slice(-MAX_LOG_LINES).join("\n") + "\n", "utf8");
    }
  } catch {
    // silently ignore log write failures
  }
  console.log(line);
}

function deviceSummary(state: DeviceState): Record<string, unknown> {
  return {
    target: state.target,
    kind: state.kind,
    online: state.online,
    attributes: state.attributes,
  };
}

function validSessionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(value)
  );
}

async function serveStatic(
  pathname: string,
  response: ServerResponse,
): Promise<boolean> {
  const filename = STATIC_FILES.get(pathname);
  if (!filename) return false;

  try {
    const filePath = resolve(PUBLIC_ROOT, filename);
    const content = await readFile(filePath);
    response.writeHead(200, {
      "cache-control": "no-cache",
      "content-type":
        CONTENT_TYPES[extname(filename)] ?? "application/octet-stream",
    });
    response.end(content);
  } catch {
    sendJson(response, 404, { error: "页面资源不存在。" });
  }
  return true;
}

export function createDeviceControlWebApp(
  options: DeviceControlWebAppOptions = {},
): DeviceControlWebApp {
  const roomId = options.roomId ?? process.env.DEFAULT_ROOM_ID ?? "1208";
  const devices = options.devices ?? new InMemoryDeviceController(roomId);
  const selection = options.selection ?? createConfiguredPlanner();
  const agent = createHotelControlAgent(devices, {
    planner: selection.planner,
    ...(selection.contextResolver
      ? { contextResolver: selection.contextResolver }
      : {}),
    description: selection.description,
  });

  const server = createServer(async (request, response) => {
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      if (method === "GET" && (await serveStatic(pathname, response))) return;

      if (method === "GET" && pathname === "/api/config") {
        sendJson(response, 200, {
          roomId,
          agentName: "客房智能管家",
          model: selection.description,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/states") {
        const states = await devices.listStates(roomId);
        sendJson(response, 200, {
          roomId,
          devices: states.map(deviceSummary),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/device-control") {
        const body = (await readJsonBody(request)) as Record<string, unknown>;
        const message =
          typeof body.message === "string" ? body.message.trim() : "";
        if (!message || message.length > 2_000) {
          sendJson(response, 400, {
            error: "请输入 1 到 2000 个字符的客房设备请求。",
          });
          return;
        }

        const sessionId = validSessionId(body.sessionId)
          ? body.sessionId
          : `web-${randomUUID()}`;
        const result = await agent.invoke({
          sessionId,
          roomId,
          transcript: message,
          utteranceId: `web-${randomUUID()}`,
        });
        apiLog(
          `[${new Date().toISOString()}] session=${sessionId} ` +
          `👤 "${message}" → 🤖 "${result.responseText}" ` +
          `(${result.standardOutput.result_type})`,
        );
        const states = await devices.listStates(roomId);

        sendJson(response, 200, {
          sessionId,
          reply: result.responseText,
          resultType: result.standardOutput.result_type,
          reasonCode: result.standardOutput.reason_code ?? null,
          standardOutput: result.standardOutput,
          executionResults: result.executionResult,
          devices: states.map(deviceSummary),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/reset") {
        await devices.reset(roomId);
        const states = await devices.listStates(roomId);
        sendJson(response, 200, {
          ok: true,
          devices: states.map(deviceSummary),
        });
        return;
      }

      sendJson(response, 404, { error: "接口不存在。" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "invalid_json") {
        sendJson(response, 400, { error: "请求内容不是有效 JSON。" });
        return;
      }
      if (message === "request_too_large") {
        sendJson(response, 413, { error: "请求内容过大。" });
        return;
      }

      console.error("Web request failed:", error);
      sendJson(response, 500, {
        error: "智能管家暂时无法处理请求，请稍后再试。",
      });
    }
  });

  return { roomId, devices, agent, selection, server };
}

export async function startDeviceControlWebApp(): Promise<DeviceControlWebApp> {
  const app = createDeviceControlWebApp();
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";

  await new Promise<void>((resolveListen, reject) => {
    app.server.once("error", reject);
    app.server.listen(port, host, () => {
      app.server.off("error", reject);
      resolveListen();
    });
  });

  console.log(
    `客房智能管家已启动：http://${host}:${port}（房间 ${app.roomId}，${app.selection.description}）`,
  );
  return app;
}

const entryPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (import.meta.url === entryPath) {
  await startDeviceControlWebApp();
}
