import {
  CAPABILITIES,
  CONFIG,
  SCENES,
  boundsForOperation,
  displayTarget,
  intentFor,
  operationLabel,
  targetLightLocations,
} from "./domain.js";
import type {
  BrdStandardOutput,
  DeviceController,
  ExecutionResult,
  GuestRequest,
  ParsedAction,
  ParsedIntent,
  ReasonCode,
  StandardActionResult,
  ValidationDecision,
  ValidationEvaluation,
} from "./types.js";
import { BrdStandardOutputSchema, ValidationEvaluationSchema } from "./types.js";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function actionRoomId(action: ParsedAction, fallbackRoomId: string): string {
  const requested = action.requestedRoom?.trim();
  return requested && requested.length > 0 ? requested : fallbackRoomId;
}

function firstRequestedNumber(text: string): number | undefined {
  const match = text.match(/[+-]?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : undefined;
}

function actionParams(action: ParsedAction): Record<string, unknown> {
  return {
    ...(action.value !== undefined ? { value: action.value } : {}),
    ...(action.mode ? { mode: action.mode } : {}),
    ...(action.scene ? { scene: action.scene } : {}),
    ...(action.location ? { location: action.location } : {}),
    ...(action.excludeLocations?.length
      ? { excludeLocations: action.excludeLocations }
      : {}),
    ...(action.requestedEntity ? { requestedEntity: action.requestedEntity } : {}),
    ...(action.requestedRoom ? { requestedRoom: action.requestedRoom } : {}),
  };
}

function toStandardAction(
  action: ParsedAction,
  status: StandardActionResult["status"],
  reasonCode?: ReasonCode,
): StandardActionResult {
  return {
    target: action.target,
    operation: action.operation,
    params: actionParams(action),
    status,
    ...(reasonCode ? { reason_code: reasonCode } : {}),
  };
}

function requestLooksInformational(request: GuestRequest): boolean {
  return /有哪些|有什么|可以选|可选|能选|支持什么|能做什么|有什么功能|列表|清单|what .*can|available .*scene|which .*scene|scene .*available/i.test(
    request.transcript,
  );
}

function requestLooksLightColorCommand(request: GuestRequest): boolean {
  const text = request.transcript.toLowerCase();
  const asksCapability =
    /能不能|能否|是否|有没有|支不支持|支持.*吗|可以.*吗|can .*|support/.test(
      text,
    );
  if (asksCapability) return false;
  return (
    /灯|light/.test(text) &&
    /颜色|色温|灯效|彩色|红色|蓝色|绿色|黄色|紫色|白色|暖色|冷色|暧昧|color|colour|rgb|hue|warm white|cool white/.test(
      text,
    ) &&
    /把|调到|调成|调为|设置|设成|改成|变成|换成|set|change|make/.test(
      text,
    )
  );
}

function unsupportedLightColorAction(request: GuestRequest): ParsedAction {
  return {
    target: "light",
    operation: "set_color",
    requestedEntity: request.transcript,
    targetScope: "single",
    roomScope: "current",
    confidence: 0.99,
    sourceText: request.transcript,
  };
}

function needsValue(action: ParsedAction): boolean {
  return [
    "set_brightness",
    "adjust_brightness",
    "set_position",
    "set_temperature",
    "adjust_temperature",
    "set_fan_speed",
    "adjust_fan_speed",
    "set_volume",
    "adjust_volume",
  ].includes(action.operation);
}

function clarifySlot(action: ParsedAction): string {
  if (action.target === "curtain") return "curtain_position";
  if (action.target === "air_conditioner") return "temperature_or_mode";
  return "operation";
}

function finalSlots(actions: ParsedAction[]): Record<string, unknown> {
  const first = actions[0];
  if (!first) return {};
  return {
    target: first.target,
    operation: first.operation,
    ...actionParams(first),
  };
}

function resolvedEntities(actions: ParsedAction[]) {
  return actions
    .filter((action) => action.target !== "unknown")
    .map((action) => ({
      type: "device" as const,
      canonical: action.target,
      display: displayTarget(action.target, "zh"),
    }));
}

function standardOutput(input: {
  resultType: ValidationEvaluation["resultType"];
  reasonCode?: ReasonCode;
  reason?: string;
  actions: ParsedAction[];
  executableActions: ParsedAction[];
  actionResults: StandardActionResult[];
  clarifyActionResults?: StandardActionResult[];
  rejectedActionResults?: StandardActionResult[];
  replyCandidates?: NonNullable<ParsedIntent["replyCandidates"]>;
  clarifySlot?: string;
  trace: string[];
}): BrdStandardOutput {
  const first = input.executableActions[0] ?? input.actions[0];
  return BrdStandardOutputSchema.parse({
    result_type: input.resultType,
    ...(input.reasonCode ? { reason_code: input.reasonCode } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    ...(first ? { final_intent: intentFor(first) } : {}),
    final_slots: finalSlots(input.executableActions.length ? input.executableActions : input.actions),
    resolved_entities: resolvedEntities(input.actions),
    ...(first ? { action: operationLabel(first.operation) } : {}),
    actions: input.actionResults,
    clarify_actions: input.clarifyActionResults ?? [],
    rejected_actions: input.rejectedActionResults ?? [],
    ...(input.clarifySlot ? { clarify_slot: input.clarifySlot } : {}),
    ...(input.replyCandidates ? { reply_candidates: input.replyCandidates } : {}),
    decision_trace: input.trace,
  });
}

function withStandardOutput(
  evaluation: Omit<ValidationEvaluation, "standardOutput">,
  input: Parameters<typeof standardOutput>[0],
): ValidationEvaluation {
  return ValidationEvaluationSchema.parse({
    ...evaluation,
    standardOutput: standardOutput(input),
  });
}

async function validateAction(
  request: GuestRequest,
  action: ParsedAction,
  devices: DeviceController,
): Promise<{
  decision: ValidationDecision;
  reasonCode?: ReasonCode;
  resultType?: ValidationEvaluation["resultType"];
}> {
  if (action.target === "light" && action.targetScope === "all") {
    action = { ...action, location: "all", targetScope: "single" };
  }
  if (action.excludeLocations?.length) {
    if (action.target !== "light") {
      return {
        decision: { action, allowed: false, reasonCode: "invalid_enum" },
        reasonCode: "invalid_enum",
        resultType: "reject",
      };
    }
    const excludeLocations = [...new Set(action.excludeLocations)];
    action = {
      ...action,
      location: "all",
      excludeLocations,
    };
    if (targetLightLocations(action).length === 0) {
      return {
        decision: { action, allowed: false, reasonCode: "intent_conflict" },
        reasonCode: "intent_conflict",
        resultType: "reject",
      };
    }
  }
  if (action.target === "light" && !action.location) {
    action = { ...action, location: "all" };
  }

  if (action.target === "unknown") {
    return {
      decision: { action, allowed: false, reasonCode: "out_of_scope" },
      reasonCode: "out_of_scope",
      resultType: "reject",
    };
  }

  if (action.operation === "unknown") {
    return {
      decision: { action, allowed: false, reasonCode: "missing_required_slot" },
      reasonCode: "missing_required_slot",
      resultType: "need_clarify",
    };
  }

  if (["flash", "set_color", "set_light_effect", "schedule"].includes(action.operation)) {
    return {
      decision: { action, allowed: false, reasonCode: "capability_unsupported" },
      reasonCode: "capability_unsupported",
      resultType: "reject",
    };
  }

  if (action.location && action.target !== "light") {
    return {
      decision: { action, allowed: false, reasonCode: "invalid_enum" },
      reasonCode: "invalid_enum",
      resultType: "reject",
    };
  }

  const state = await devices.getState(
    actionRoomId(action, request.roomId),
    action.target,
  );
  if (!state) {
    return {
      decision: { action, allowed: false, reasonCode: "entity_not_found" },
      reasonCode: "entity_not_found",
      resultType: "reject",
    };
  }
  if (!state.online) {
    return {
      decision: { action, allowed: false, reasonCode: "device_unavailable" },
      reasonCode: "device_unavailable",
      resultType: "reject",
    };
  }

  if (!CAPABILITIES[action.target].includes(action.operation)) {
    return {
      decision: { action, allowed: false, reasonCode: "capability_unsupported" },
      reasonCode: "capability_unsupported",
      resultType: "reject",
    };
  }

  if (needsValue(action) && action.value === undefined) {
    return {
      decision: { action, allowed: false, reasonCode: "missing_required_slot" },
      reasonCode: "missing_required_slot",
      resultType: "need_clarify",
    };
  }

  if (action.operation === "set_mode") {
    if (!action.mode) {
      return {
        decision: { action, allowed: false, reasonCode: "missing_required_slot" },
        reasonCode: "missing_required_slot",
        resultType: "need_clarify",
      };
    }
    if (!CONFIG.airConditioner.modes.includes(action.mode as typeof CONFIG.airConditioner.modes[number])) {
      return {
        decision: { action, allowed: false, reasonCode: "invalid_enum" },
        reasonCode: "invalid_enum",
        resultType: "reject",
      };
    }
  }

  if (action.operation === "execute_scene") {
    if (!action.scene) {
      return {
        decision: { action, allowed: false, reasonCode: "missing_required_slot" },
        reasonCode: "missing_required_slot",
        resultType: "need_clarify",
      };
    }
    if (!SCENES[action.scene]) {
      return {
        decision: { action, allowed: false, reasonCode: "invalid_enum" },
        reasonCode: "invalid_enum",
        resultType: "reject",
      };
    }
  }

  let executableAction = action;
  const bounds = boundsForOperation(action.operation);
  let reasonCode: ReasonCode | undefined;
  if (bounds && action.value !== undefined) {
    const nextValue = clamp(action.value, bounds.min, bounds.max);
    if (nextValue !== action.value) {
      executableAction = { ...action, value: nextValue };
      reasonCode = "out_of_range_clamped";
    } else {
      const requestedValue = firstRequestedNumber(request.transcript);
      if (
        requestedValue !== undefined &&
        (requestedValue < bounds.min || requestedValue > bounds.max)
      ) {
        reasonCode = "out_of_range_clamped";
      }
    }
  }

  return {
    decision: { action, allowed: true, executableAction, ...(reasonCode ? { reasonCode } : {}) },
    ...(reasonCode ? { reasonCode } : {}),
    resultType: "execute",
  };
}

export async function validateIntent(
  request: GuestRequest,
  intent: ParsedIntent,
  devices: DeviceController,
): Promise<ValidationEvaluation> {
  const trace = [
    `planner: ${intent.llmDecision ?? intent.status}`,
    ...(intent.llmReason ? [`planner_reason: ${intent.llmReason}`] : []),
  ];

  if (requestLooksLightColorCommand(request)) {
    const action = unsupportedLightColorAction(request);
    const reasonCode: ReasonCode = "capability_unsupported";
    return withStandardOutput(
      {
        resultType: "reject",
        reasonCode,
        decisions: [{ action, allowed: false, reasonCode }],
        executableActions: [],
        clarifyActions: [],
        rejectedActions: [{ action, allowed: false, reasonCode }],
      },
      {
        resultType: "reject",
        reasonCode,
        reason: "抱歉，当前灯不支持调节颜色或灯效。",
        actions: [action],
        executableActions: [],
        actionResults: [toStandardAction(action, "REJECTED", reasonCode)],
        clarifyActionResults: [],
        rejectedActionResults: [toStandardAction(action, "REJECTED", reasonCode)],
        replyCandidates: {
          reject: "抱歉，当前灯不支持调节颜色或灯效。",
        },
        trace: [...trace, "validator: unsupported light color/effect request"],
      },
    );
  }

  if (intent.status === "answer") {
    return withStandardOutput(
      {
        resultType: "answer",
        decisions: [],
        executableActions: [],
        clarifyActions: [],
        rejectedActions: [],
      },
      {
        resultType: "answer",
        actions: [],
        executableActions: [],
        actionResults: [],
        clarifyActionResults: [],
        rejectedActionResults: [],
        ...(intent.clarification ? { reason: intent.clarification } : {}),
        ...(intent.replyCandidates ? { replyCandidates: intent.replyCandidates } : {}),
        trace: [...trace, "validator: answer"],
      },
    );
  }

  if (intent.status === "parsed" && requestLooksInformational(request)) {
    const infoDecisions = intent.actions.map((action) => ({
      action,
      allowed: false,
      reasonCode: "low_confidence" as const,
    }));
    return withStandardOutput(
      {
        resultType: "answer",
        decisions: infoDecisions,
        executableActions: [],
        clarifyActions: [],
        rejectedActions: infoDecisions,
      },
      {
        resultType: "answer",
        reason: "informational_request_cannot_execute_device_action",
        actions: [],
        executableActions: [],
        actionResults: [],
        clarifyActionResults: [],
        rejectedActionResults: infoDecisions.map((d) =>
          toStandardAction(d.action, "REJECTED", "low_confidence"),
        ),
        ...(intent.replyCandidates ? { replyCandidates: intent.replyCandidates } : {}),
        trace: [...trace, "validator: informational request blocked device action"],
      },
    );
  }

  if (intent.status === "out_of_scope" && intent.actions.length === 0) {
    intent = {
      ...intent,
      actions: [{
        target: "unknown" as const,
        operation: "unknown" as const,
        targetScope: "single" as const,
        roomScope: "current" as const,
        requestedEntity: request.transcript,
        confidence: intent.confidence,
        sourceText: request.transcript,
      }],
    };
  }

  // ── Per-action validation (handles parsed, need_clarify with mixed actions, out_of_scope)
  // Empty actions → generic need_clarify
  if (intent.actions.length === 0) {
    const reasonCode: ReasonCode = "missing_required_slot";
    return withStandardOutput(
      {
        resultType: "need_clarify",
        reasonCode,
        decisions: [],
        executableActions: [],
        clarifyActions: [],
        rejectedActions: [],
      },
      {
        resultType: "need_clarify",
        reasonCode,
        actions: [],
        executableActions: [],
        actionResults: [],
        clarifyActionResults: [],
        rejectedActionResults: [],
        clarifySlot: "request",
        trace: [...trace, "validator: no actions, need clarification"],
      },
    );
  }

  // Run per-action validation
  const decisions: ValidationDecision[] = [];
  const executableActions: ParsedAction[] = [];
  let mostSevere: "execute" | "need_clarify" | "reject" = "execute";
  let reasonCode: ReasonCode | undefined;

  for (const action of intent.actions) {
    const validation = await validateAction(request, action, devices);
    decisions.push(validation.decision);
    if (validation.decision.executableAction) {
      executableActions.push(validation.decision.executableAction);
    }
    if (validation.resultType === "reject") mostSevere = "reject";
    if (mostSevere !== "reject" && validation.resultType === "need_clarify") {
      mostSevere = "need_clarify";
    }
    reasonCode ??= validation.reasonCode;
  }

  // Classify decisions into three buckets
  const executableDecisions = decisions.filter((d) => d.allowed);
  const clarifyDecisions = decisions.filter((d) => !d.allowed && d.reasonCode === "missing_required_slot");
  const rejectedDecisions = decisions.filter((d) => !d.allowed && d.reasonCode !== "missing_required_slot");

  // Build action results per bucket
  const executableActionResults = executableDecisions.map((d) =>
    toStandardAction(d.executableAction ?? d.action, "PENDING"),
  );
  const clarifyActionResults = clarifyDecisions.map((d) =>
    toStandardAction(d.action, "REJECTED", d.reasonCode),
  );
  const rejectedActionResults = rejectedDecisions.map((d) =>
    toStandardAction(d.action, "REJECTED", d.reasonCode),
  );
  const allActionResults = [...executableActionResults, ...clarifyActionResults, ...rejectedActionResults];

  // Derive resultType from bucket combination
  let resultType: ValidationEvaluation["resultType"];
  if (executableActions.length > 0 && clarifyDecisions.length === 0 && rejectedDecisions.length === 0) {
    resultType = "execute";
  } else if (executableActions.length === 0 && clarifyDecisions.length > 0 && rejectedDecisions.length === 0) {
    resultType = "need_clarify";
  } else if (executableActions.length === 0 && clarifyDecisions.length === 0 && rejectedDecisions.length > 0) {
    resultType = "reject";
  } else {
    resultType = "partial";
  }

  // Highest-severity reasonCode as overall reasonCode
  const overallReasonCode: ReasonCode | undefined =
    rejectedDecisions.length > 0 ? rejectedDecisions[0]!.reasonCode :
    clarifyDecisions.length > 0 ? "missing_required_slot" :
    reasonCode;

  const replyCandidates = intent.replyCandidates;

  return withStandardOutput(
    {
      resultType,
      ...(overallReasonCode ? { reasonCode: overallReasonCode } : {}),
      decisions,
      executableActions,
      clarifyActions: clarifyDecisions,
      rejectedActions: rejectedDecisions,
    },
    {
      resultType,
      ...(overallReasonCode ? { reasonCode: overallReasonCode } : {}),
      actions: intent.actions,
      executableActions,
      actionResults: allActionResults,
      clarifyActionResults,
      rejectedActionResults,
      ...(replyCandidates ? { replyCandidates } : {}),
      ...(clarifyDecisions[0] ? { clarifySlot: clarifySlot(clarifyDecisions[0].action) } : {}),
      trace: [
        ...trace,
        resultType === "execute"
          ? "validator: all executable"
          : resultType === "need_clarify"
            ? "validator: need clarification"
            : resultType === "reject"
              ? "validator: all rejected"
              : `validator: partial (exec=${executableActions.length} clarify=${clarifyDecisions.length} reject=${rejectedDecisions.length})`,
        ...(overallReasonCode === "out_of_scope" ? ["validator: cross-room or unsupported scope"] : []),
      ],
    },
  );
}

export function withExecutionResults(
  standardOutput: BrdStandardOutput,
  executionResults: ExecutionResult[],
): BrdStandardOutput {
  if (!standardOutput.actions.length || !executionResults.length) return standardOutput;
  return BrdStandardOutputSchema.parse({
    ...standardOutput,
    actions: standardOutput.actions.map((action, index) => {
      const result = executionResults[index];
      if (!result) return action;
      return {
        ...action,
        status: result.success ? "SUCCESS" : "ERROR",
        ...(result.state ? { state_after: result.state } : {}),
      };
    }),
  });
}
