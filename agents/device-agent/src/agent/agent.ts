import { randomUUID } from "node:crypto";
import {
  type ActiveContext,
  contextFromClarifyAction,
  contextFromExecutedAction,
  type ContextResolver,
} from "./active-context.js";
import { createConfiguredPlanner } from "./llm.js";
import { buildRoomManifest } from "./manifest.js";
import { buildResponseText } from "./response.js";
import { detectLanguage } from "./time-utils.js";
import { validateIntent, withExecutionResults } from "./validator.js";
import type {
  AgentResult,
  DeviceController,
  ExecutionResult,
  GuestRequest,
  IntentPlanner,
  ParsedAction,
  ParsedIntent,
} from "./types.js";
import {
  AgentDecisionSchema,
  AgentResultSchema,
  GuestRequestSchema,
  ParsedIntentSchema,
} from "./types.js";

export interface HotelControlAgentOptions {
  planner?: IntentPlanner;
  contextResolver?: ContextResolver;
  description?: string;
}

function sessionKey(request: GuestRequest): string {
  return `${request.roomId}:${request.sessionId}`;
}

function actionRoomId(action: ParsedAction, fallbackRoomId: string): string {
  const requested = action.requestedRoom?.trim();
  return requested && requested.length > 0 ? requested : fallbackRoomId;
}

function answerIntent(params: {
  locale: "zh" | "en";
  answer: string;
}): ParsedIntent {
  return {
    language: params.locale,
    status: "answer",
    llmDecision: "answer",
    actions: [],
    confidence: 0.95,
    replyCandidates: { answer: params.answer },
  };
}

function cancelAnswerText(locale: "zh" | "en"): string {
  return locale === "zh"
    ? "好的，那就先这样。"
    : "Okay, I'll leave it as is.";
}

function isPureCancelRequest(text: string): boolean {
  return /^(?:算了|不用了|不需要了|先这样(?:吧)?|就这样(?:吧)?|不设了|不用设置了)[。！!.\s]*$/i.test(
    text.trim(),
  );
}

function firstPendingClarifyAction(
  intent: ParsedIntent | undefined,
): ParsedAction | undefined {
  if (!intent || intent.status !== "need_clarify") return undefined;
  return intent.actions.find((action) => {
    if (action.operation === "unknown") return true;
    if (action.operation === "set_mode" && !action.mode) return true;
    if (action.operation === "execute_scene" && !action.scene) return true;
    return (
      [
        "set_brightness",
        "adjust_brightness",
        "set_position",
        "set_temperature",
        "adjust_temperature",
        "set_fan_speed",
        "adjust_fan_speed",
        "set_volume",
        "adjust_volume",
      ].includes(action.operation) &&
      action.value === undefined
    );
  });
}

function explicitAirConditionerFollowUpAction(
  pendingAction: ParsedAction,
  text: string,
): ParsedAction | undefined {
  const modeMappings = [
    { pattern: /制冷|cool/i, mode: "cool" },
    { pattern: /制热|heat/i, mode: "heat" },
    { pattern: /除湿|dry/i, mode: "dry" },
    { pattern: /送风|fan/i, mode: "fan" },
    { pattern: /自动|auto/i, mode: "auto" },
  ] as const;
  const numberMatch = text.match(/[+-]?\d+(?:\.\d+)?/);
  const parsedNumber = numberMatch ? Number(numberMatch[0]) : undefined;

  for (const { pattern, mode } of modeMappings) {
    if (pattern.test(text)) {
      return {
        target: "air_conditioner",
        operation: "set_mode",
        mode,
        targetScope: pendingAction.targetScope,
        roomScope: pendingAction.roomScope,
        ...(pendingAction.requestedRoom
          ? { requestedRoom: pendingAction.requestedRoom }
          : {}),
        confidence: 0.98,
        sourceText: text,
      };
    }
  }

  if (
    parsedNumber !== undefined &&
    /风速|fan(?:\s*speed)?/i.test(text)
  ) {
    return {
      target: "air_conditioner",
      operation: "set_fan_speed",
      value: parsedNumber,
      targetScope: pendingAction.targetScope,
      roomScope: pendingAction.roomScope,
      ...(pendingAction.requestedRoom
        ? { requestedRoom: pendingAction.requestedRoom }
        : {}),
      confidence: 0.98,
      sourceText: text,
    };
  }

  if (parsedNumber !== undefined) {
    return {
      target: "air_conditioner",
      operation: "set_temperature",
      value: parsedNumber,
      targetScope: pendingAction.targetScope,
      roomScope: pendingAction.roomScope,
      ...(pendingAction.requestedRoom
        ? { requestedRoom: pendingAction.requestedRoom }
        : {}),
      confidence: 0.98,
      sourceText: text,
    };
  }

  return undefined;
}

function intentFromClarifyFollowUp(params: {
  locale: "zh" | "en";
  previousIntent: ParsedIntent | undefined;
  transcript: string;
}): ParsedIntent | undefined {
  const pendingAction = firstPendingClarifyAction(params.previousIntent);
  if (!pendingAction) return undefined;
  const text = params.transcript.trim();

  if (pendingAction.target === "air_conditioner") {
    const action = explicitAirConditionerFollowUpAction(pendingAction, text);
    if (!action) return undefined;
    return ParsedIntentSchema.parse({
      language: params.locale,
      status: "parsed",
      llmDecision: "execute",
      actions: [action],
      confidence: 0.98,
    });
  }

  return undefined;
}

export class HotelControlAgent {
  readonly description: string;
  private readonly planner: IntentPlanner;
  private readonly contextResolver: ContextResolver | undefined;
  private readonly previousIntents = new Map<string, ParsedIntent>();
  private readonly activeContexts = new Map<string, ActiveContext>();

  constructor(
    readonly devices: DeviceController,
    options: HotelControlAgentOptions = {},
  ) {
    const selection = options.planner
      ? {
          planner: options.planner,
          contextResolver: options.contextResolver,
          description: options.description ?? "custom planner",
        }
      : createConfiguredPlanner();
    this.planner = selection.planner;
    this.contextResolver = selection.contextResolver;
    this.description = selection.description;
  }

  private async execute(
    request: GuestRequest,
    actions: ParsedIntent["actions"],
  ): Promise<ExecutionResult[]> {
    const requestId = request.utteranceId ?? randomUUID();
    const results: ExecutionResult[] = [];
    for (const action of actions) {
      const roomId = actionRoomId(action, request.roomId);
      if (action.operation === "execute_scene") {
        results.push(
          await this.devices.executeScene(roomId, action.scene!, requestId),
        );
      } else {
        results.push(await this.devices.controlDevice(roomId, action, requestId));
      }
    }
    return results;
  }

  async invoke(input: GuestRequest): Promise<AgentResult> {
    const request = GuestRequestSchema.parse(input);
    const key = sessionKey(request);
    const previousIntent = this.previousIntents.get(key);
    const activeContext = this.activeContexts.get(key);
    const detected = detectLanguage(request.transcript, request.locale);
    const locale =
      detected === "en" && previousIntent?.language === "zh" ? "zh" : detected;

    let intent: ParsedIntent | undefined;

    if (activeContext && isPureCancelRequest(request.transcript)) {
      this.activeContexts.delete(key);
      intent = ParsedIntentSchema.parse(
        answerIntent({
          locale,
          answer: cancelAnswerText(locale),
        }),
      );
    }

    if (!intent) {
      intent = intentFromClarifyFollowUp({
        locale,
        previousIntent,
        transcript: request.transcript,
      });
    }

    if (!intent && activeContext && this.contextResolver) {
      const currentDeviceState =
        activeContext.kind === "device_continuation"
          ? await this.devices.getState(
              activeContext.requestedRoom ?? request.roomId,
              activeContext.target,
            )
          : undefined;
      const resolution = await this.contextResolver.resolve({
        request,
        locale,
        activeContext,
        ...(currentDeviceState ? { currentDeviceState } : {}),
      });

      if (
        resolution.relation === "new_intent" ||
        resolution.relation === "unclear"
      ) {
        this.activeContexts.delete(key);
      }
      // continue_previous falls through to the main LLM planner so the
      // language model can reinterpret richer continuation wording.
    }

    if (!intent) {
      const roomManifest = await buildRoomManifest(this.devices, request.roomId);
      const decision = AgentDecisionSchema.parse(
        await this.planner.decide({
          request,
          locale,
          roomManifest,
          ...(previousIntent ? { previousIntent } : {}),
        }),
      );

      intent = ParsedIntentSchema.parse({
        ...decision.intent,
        language: locale,
      });

      if (
        activeContext?.kind === "device_continuation" &&
        !intent.actions.some((action) => action.target === "scene")
      ) {
        const newTarget = intent.actions[0]?.target;
        if (
          newTarget &&
          newTarget !== "unknown" &&
          newTarget !== activeContext.target
        ) {
          this.activeContexts.delete(key);
        }
      }
    }

    const parsedIntent = ParsedIntentSchema.parse({
      ...intent,
      language: locale,
    });
    this.previousIntents.set(key, parsedIntent);

    const evaluation = await validateIntent(request, parsedIntent, this.devices);
    const executionResult =
      evaluation.resultType === "execute" || evaluation.resultType === "partial"
        ? await this.execute(request, evaluation.executableActions)
        : [];
    const standardOutput = withExecutionResults(
      evaluation.standardOutput,
      executionResult,
    );
    const responseText = buildResponseText(
      { ...evaluation, standardOutput },
      executionResult,
      locale,
    );

    const nextContext =
      contextFromClarifyAction(evaluation.clarifyActions[0]?.action) ??
      (executionResult[0]
        ? contextFromExecutedAction(executionResult[0].action)
        : undefined);

    if (nextContext) {
      this.activeContexts.set(key, nextContext);
    } else {
      this.activeContexts.delete(key);
    }

    return AgentResultSchema.parse({
      sessionId: request.sessionId,
      roomId: request.roomId,
      transcript: request.transcript,
      locale,
      parsedIntent,
      validation: { ...evaluation, standardOutput },
      executionResult,
      responseText,
      standardOutput,
    });
  }
}

export function createHotelControlAgent(
  devices: DeviceController,
  options: HotelControlAgentOptions = {},
): HotelControlAgent {
  return new HotelControlAgent(devices, options);
}
