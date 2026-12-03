import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { z } from "zod";
import { buildAgentDecisionPrompt } from "./prompt.js";
import type {
  ContextResolution,
  ContextResolver,
  ContextResolverContext,
} from "./active-context.js";
import type {
  AgentDecision,
  IntentPlanner,
  PlannerContext,
} from "./types.js";
import { AgentDecisionSchema, ParsedIntentSchema } from "./types.js";

export interface OllamaGenerationOptions {
  temperature: number;
  top_k: number;
  top_p: number;
  seed: number;
  num_predict: number;
  num_ctx: number;
  num_batch: number;
}

export interface OllamaClientOptions {
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  keepAlive?: string;
  fetchImpl?: typeof fetch;
  generationOptions?: Partial<OllamaGenerationOptions>;
}

export interface OpenAICompatibleGenerationOptions {
  temperature: number;
  top_p: number;
  seed: number;
  max_tokens: number;
}

export type OpenAIResponseFormatMode = "json_object" | "json_schema" | "none";

export interface OpenAICompatibleClientOptions {
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  localAddress?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  responseFormat?: OpenAIResponseFormatMode;
  generationOptions?: Partial<OpenAICompatibleGenerationOptions>;
}

export interface StructuredCompletionClient {
  complete(
    prompt: string,
    format?: "json" | Record<string, unknown>,
  ): Promise<string>;
}

const DEFAULT_OLLAMA_OPTIONS: OllamaGenerationOptions = {
  temperature: 0,
  top_k: 20,
  top_p: 0.8,
  seed: 7,
  num_predict: 512,
  num_ctx: 3072,
  num_batch: 512,
};

const DEFAULT_OPENAI_COMPATIBLE_OPTIONS: OpenAICompatibleGenerationOptions = {
  temperature: 0,
  top_p: 0.8,
  seed: 7,
  max_tokens: 512,
};

interface TextResponse {
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

function postJsonWithLocalAddress(
  urlString: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
  localAddress: string,
): Promise<TextResponse> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const requestImpl = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = requestImpl(
      url,
      {
        method: "POST",
        headers: {
          ...headers,
          "content-length": Buffer.byteLength(body),
        },
        localAddress,
        timeout: timeoutMs,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        response.on("end", () => {
          const bodyText = Buffer.concat(chunks).toString("utf8");
          resolve({
            ok: (response.statusCode ?? 0) >= 200 && (response.statusCode ?? 0) < 300,
            status: response.statusCode ?? 0,
            statusText: response.statusMessage ?? "",
            async text() {
              return bodyText;
            },
            async json() {
              return JSON.parse(bodyText);
            },
          });
        });
      },
    );
    request.on("timeout", () => {
      request.destroy(new Error(`OpenAI-compatible request timed out after ${timeoutMs}ms`));
    });
    request.on("error", reject);
    request.end(body);
  });
}

function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Model response did not contain JSON");
  return candidate.slice(start, end + 1);
}

function decisionJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(
    z.object({
      kind: z.literal("intent"),
      intent: ParsedIntentSchema,
    }),
  ) as Record<string, unknown>;
}

function contextResolutionJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(
    z.object({
      relation: z.enum([
        "continue_previous",
        "new_intent",
        "unclear",
      ]),
      direction: z.enum(["increase", "decrease"]).optional(),
      degree: z.enum(["small", "medium", "large"]).optional(),
      rewrite: z.string().optional(),
      reason: z.string().optional(),
    }),
  ) as Record<string, unknown>;
}

const ContextResolutionSchema = z.object({
  relation: z.enum([
    "continue_previous",
    "new_intent",
    "unclear",
  ]),
  direction: z.enum(["increase", "decrease"]).optional(),
  degree: z.enum(["small", "medium", "large"]).optional(),
  rewrite: z.string().optional(),
  reason: z.string().optional(),
});

function unavailableAnswer(context: PlannerContext, reason: string): AgentDecision {
  return {
    kind: "intent",
    intent: {
      language: context.locale,
      status: "answer",
      actions: [],
      llmDecision: "answer",
      llmReason: reason,
      confidence: 0.2,
      replyCandidates: {
        answer:
          context.locale === "zh"
            ? "抱歉，智能管家的理解服务暂时不可用，请稍后再试。"
            : "Sorry, the assistant's understanding service is temporarily unavailable. Please try again later.",
      },
    },
  };
}

function configuredResponseFormatMode(): OpenAIResponseFormatMode {
  const value = process.env.VLLM_RESPONSE_FORMAT?.toLowerCase();
  if (value === "json_schema" || value === "none") return value;
  return "json_object";
}

export class OllamaClient implements StructuredCompletionClient {
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly keepAlive: string;
  private readonly fetchImpl: typeof fetch;
  private readonly generationOptions: OllamaGenerationOptions;

  constructor(options: OllamaClientOptions = {}) {
    this.model = options.model ?? process.env.OLLAMA_MODEL ?? "qwen3.5:4b";
    this.baseUrl = (options.baseUrl ?? process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.keepAlive = options.keepAlive ?? process.env.OLLAMA_KEEP_ALIVE ?? "30m";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.generationOptions = {
      ...DEFAULT_OLLAMA_OPTIONS,
      ...options.generationOptions,
    };
  }

  async complete(
    prompt: string,
    format?: "json" | Record<string, unknown>,
  ): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      stream: false,
      think: false,
      keep_alive: this.keepAlive,
      options: this.generationOptions,
      messages: [{ role: "user", content: prompt }],
    };
    if (format !== undefined) body.format = format;

    const response = await this.fetchImpl(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
    }
    const payload = (await response.json()) as {
      message?: { content?: string };
      response?: string;
    };
    const content = payload.message?.content ?? payload.response;
    if (!content) throw new Error("Ollama returned an empty response");
    return content;
  }
}

export class OpenAICompatibleClient implements StructuredCompletionClient {
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly localAddress: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly responseFormat: OpenAIResponseFormatMode;
  private readonly generationOptions: OpenAICompatibleGenerationOptions;

  constructor(options: OpenAICompatibleClientOptions = {}) {
    this.model =
      options.model ??
      process.env.VLLM_MODEL ??
      process.env.OPENAI_MODEL ??
      "Qwen3.5-4B";
    this.baseUrl = (
      options.baseUrl ??
      process.env.VLLM_BASE_URL ??
      process.env.OPENAI_BASE_URL ??
      "http://127.0.0.1:8000/v1"
    ).replace(/\/$/, "");
    this.apiKey =
      options.apiKey ?? process.env.VLLM_API_KEY ?? process.env.OPENAI_API_KEY;
    this.localAddress =
      options.localAddress ??
      process.env.VLLM_LOCAL_ADDRESS ??
      process.env.OPENAI_LOCAL_ADDRESS;
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.responseFormat = options.responseFormat ?? configuredResponseFormatMode();
    this.generationOptions = {
      ...DEFAULT_OPENAI_COMPATIBLE_OPTIONS,
      ...options.generationOptions,
    };
  }

  async complete(
    prompt: string,
    format?: "json" | Record<string, unknown>,
  ): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      stream: false,
      ...this.generationOptions,
      messages: [{ role: "user", content: prompt }],
    };

    if (this.responseFormat === "json_schema" && typeof format === "object") {
      body.response_format = {
        type: "json_schema",
        json_schema: {
          name: "agent_decision",
          schema: format,
          strict: true,
        },
      };
    } else if (this.responseFormat === "json_object" && format !== undefined) {
      body.response_format = { type: "json_object" };
    }

    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;

    const bodyText = JSON.stringify(body);
    const url = `${this.baseUrl}/chat/completions`;
    const response = this.localAddress
      ? await postJsonWithLocalAddress(
          url,
          headers,
          bodyText,
          this.timeoutMs,
          this.localAddress,
        )
      : await this.fetchImpl(url, {
          method: "POST",
          headers,
          body: bodyText,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `OpenAI-compatible request failed: ${response.status} ${response.statusText}${detail ? ` ${detail}` : ""}`,
      );
    }
    const payload = (await response.json()) as {
      choices?: Array<{
        message?: { content?: string | Array<{ text?: string }> };
        text?: string;
      }>;
    };
    const choice = payload.choices?.[0];
    const content = choice?.message?.content ?? choice?.text;
    const text =
      typeof content === "string"
        ? content
        : content?.map((part) => part.text ?? "").join("");
    if (!text) throw new Error("OpenAI-compatible server returned an empty response");
    return text;
  }
}

export class StructuredIntentPlanner implements IntentPlanner {
  constructor(private readonly client: StructuredCompletionClient = new OllamaClient()) {}

  async decide(context: PlannerContext): Promise<AgentDecision> {
    try {
      const raw = await this.client.complete(
        buildAgentDecisionPrompt(context),
        decisionJsonSchema(),
      );
      const parsed = JSON.parse(extractJson(raw)) as unknown;
      return AgentDecisionSchema.parse(parsed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return unavailableAnswer(context, `LLM unavailable or invalid output: ${message}`);
    }
  }
}

function buildContextResolutionPrompt(
  context: ContextResolverContext,
): string {
  return `你是酒店客房设备控制 Agent 的上下文解析器。

任务：根据 activeContext 判断用户当前输入是在延续上一轮上下文、另起新意图、或不清楚。

只输出合法 JSON：{"relation":"continue_previous|new_intent|unclear","direction":"increase|decrease 可选","degree":"small|medium|large 可选","rewrite":"可选","reason":"可选"}。

分类规则：
- continue_previous：activeContext 是 device_continuation，且当前输入是省略主语的延续动作，例如上一轮是窗帘，当前说”开一点吧””再关一点”；上一轮是灯，当前说”亮一点”。输出 direction：开/调高/升/大/亮= increase；关/调低/降/小/暗/吵/闹/静= decrease。degree 默认 small。注意：”都打开/都关了/全打开/全关/都调亮”这种”都/全+动词”且没有新设备名，仍是 continue_previous，不要因为”都”字误判为 new_intent。
- new_intent：用户当前输入包含新的设备控制、场景、其它请求，或混合请求，例如窗帘上下文后说“开灯”。
- unclear：无法可靠判断和 activeContext 的关系。

上下文：
- 用户语言：${context.locale}
- activeContext：${JSON.stringify(context.activeContext)}
- 当前上下文设备状态：${JSON.stringify(context.currentDeviceState?.attributes ?? null)}
- 用户当前输入：${JSON.stringify(context.request.transcript)}

输出：`;
}

export class LlmContextResolver implements ContextResolver {
  constructor(private readonly client: StructuredCompletionClient = new OllamaClient()) {}

  async resolve(context: ContextResolverContext): Promise<ContextResolution> {
    try {
      const raw = await this.client.complete(
        buildContextResolutionPrompt(context),
        contextResolutionJsonSchema(),
      );
      const parsed = JSON.parse(extractJson(raw)) as unknown;
      const resolution = ContextResolutionSchema.parse(parsed);
      return {
        relation: resolution.relation,
        ...(resolution.direction !== undefined
          ? { direction: resolution.direction }
          : {}),
        ...(resolution.degree !== undefined ? { degree: resolution.degree } : {}),
        ...(resolution.rewrite !== undefined ? { rewrite: resolution.rewrite } : {}),
        ...(resolution.reason !== undefined
          ? { reason: resolution.reason }
          : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        relation: "unclear",
        reason: `context resolver unavailable or invalid output: ${message}`,
      };
    }
  }
}

export interface PlannerSelection {
  planner: IntentPlanner;
  contextResolver?: ContextResolver;
  description: string;
}

export function createConfiguredPlanner(): PlannerSelection {
  const provider = (process.env.MODEL_PROVIDER ?? "ollama").toLowerCase();

  if (provider === "vllm" || provider === "openai") {
    const model =
      process.env.VLLM_MODEL ?? process.env.OPENAI_MODEL ?? "Qwen3.5-4B";
    const client = new OpenAICompatibleClient({ model });
    return {
      planner: new StructuredIntentPlanner(client),
      contextResolver: new LlmContextResolver(client),
      description: `one-shot vLLM/OpenAI-compatible ${model} planner + JSON guard`,
    };
  }

  if (provider !== "ollama") {
    throw new Error(`Unsupported MODEL_PROVIDER: ${provider}`);
  }

  const model = process.env.OLLAMA_MODEL ?? "qwen3.5:4b";
  const client = new OllamaClient({ model });
  return {
    planner: new StructuredIntentPlanner(client),
    contextResolver: new LlmContextResolver(client),
    description: `one-shot local Ollama ${model} planner + JSON guard`,
  };
}
