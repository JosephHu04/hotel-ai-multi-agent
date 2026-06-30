import { z } from "zod";

export const LanguageSchema = z.enum(["zh", "en"]);
export type Language = z.infer<typeof LanguageSchema>;

export const DeviceTargetSchema = z.enum([
  "light",
  "curtain",
  "air_conditioner",
  "screen",
  "speaker",
  "scene",
  "dnd_indicator",
  "mur_indicator",
  "unknown",
]);
export type DeviceTarget = z.infer<typeof DeviceTargetSchema>;

export const LightLocationSchema = z.enum([
  "room",
  "bathroom",
  "corridor",
  "bedside",
  "all",
]);
export type LightLocation = z.infer<typeof LightLocationSchema>;

export const PhysicalLightLocationSchema = z.enum([
  "room",
  "bathroom",
  "corridor",
  "bedside",
]);
export type PhysicalLightLocation = z.infer<typeof PhysicalLightLocationSchema>;

export const OperationSchema = z.enum([
  "turn_on",
  "turn_off",
  "set_brightness",
  "adjust_brightness",
  "set_position",
  "set_temperature",
  "adjust_temperature",
  "set_fan_speed",
  "adjust_fan_speed",
  "set_mode",
  "set_volume",
  "adjust_volume",
  "execute_scene",
  "exit_scene",
  "flash",
  "set_color",
  "set_light_effect",
  "schedule",
  "unknown",
]);
export type Operation = z.infer<typeof OperationSchema>;

export const GuestRequestSchema = z.object({
  sessionId: z.string().min(1),
  roomId: z.string().min(1),
  transcript: z.string().min(1),
  locale: z.string().optional(),
  utteranceId: z.string().min(1).optional(),
});
export type GuestRequest = z.infer<typeof GuestRequestSchema>;

export const ParsedActionSchema = z.object({
  target: DeviceTargetSchema,
  operation: OperationSchema,
  value: z.number().optional(),
  mode: z.string().optional(),
  scene: z.string().optional(),
  location: LightLocationSchema.optional(),
  excludeLocations: z.array(PhysicalLightLocationSchema).min(1).max(4).optional(),
  durationMinutes: z.number().optional(),
  requestedEntity: z.string().optional(),
  targetScope: z.enum(["single", "all"]).default("single"),
  roomScope: z.enum(["current", "unknown"]).default("current"),
  requestedRoom: z.string().optional(),
  confidence: z.number().min(0).max(1).default(0.9),
  sourceText: z.string().default(""),
});
export type ParsedAction = z.infer<typeof ParsedActionSchema>;

export const LlmReplyCandidatesSchema = z.object({
  clarify: z.string().optional(),
  reject: z.string().optional(),
  answer: z.string().optional(),
});
export type LlmReplyCandidates = z.infer<typeof LlmReplyCandidatesSchema>;

export const ParsedIntentSchema = z.object({
  language: LanguageSchema,
  status: z.enum(["parsed", "need_clarify", "out_of_scope", "answer"]),
  actions: z.array(ParsedActionSchema),
  confidence: z.number().min(0).max(1).default(0.9),
  clarification: z.string().optional(),
  llmDecision: z.enum(["execute", "clarify", "reject", "answer"]).optional(),
  llmReason: z.string().optional(),
  replyCandidates: LlmReplyCandidatesSchema.optional(),
});
export type ParsedIntent = z.infer<typeof ParsedIntentSchema>;

export const AgentDecisionSchema = z.object({
  kind: z.literal("intent"),
  intent: ParsedIntentSchema,
});
export type AgentDecision = z.infer<typeof AgentDecisionSchema>;

export const ReasonCodeSchema = z.enum([
  "clarification_limit_reached",
  "missing_required_slot",
  "invalid_enum",
  "out_of_range_clamped",
  "capability_unsupported",
  "ambiguous_entity",
  "entity_not_found",
  "locale_missing_defaulted",
  "intent_conflict",
  "low_confidence",
  "parse_time_failed",
  "parse_duration_failed",
  "device_unavailable",
  "out_of_scope",
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const DeviceStateSchema = z.object({
  roomId: z.string(),
  target: DeviceTargetSchema,
  deviceId: z.string(),
  kind: z.enum([
    "light",
    "curtain",
    "air_conditioner",
    "screen",
    "speaker",
    "scene",
    "door_panel",
  ]),
  online: z.boolean(),
  capabilities: z.array(OperationSchema),
  attributes: z.record(z.string(), z.unknown()),
});
export type DeviceState = z.infer<typeof DeviceStateSchema>;

export const ExecutionResultSchema = z.object({
  action: ParsedActionSchema,
  success: z.boolean(),
  code: z.enum([
    "EXECUTED",
    "ALREADY_IN_STATE",
    "DUPLICATE_IGNORED",
    "DEVICE_ERROR",
  ]),
  message: z.string().optional(),
  state: DeviceStateSchema.optional(),
});
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>;

export const StandardCandidateSchema = z.object({
  type: z
    .enum(["intent", "device", "location", "scene", "slot_value"])
    .optional(),
  canonical: z.string(),
  display: z.string(),
  score: z.number().min(0).max(1).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});
export type StandardCandidate = z.infer<typeof StandardCandidateSchema>;

export const StandardActionStatusSchema = z.enum([
  "PENDING",
  "SUCCESS",
  "ERROR",
  "OFFLINE",
  "REJECTED",
]);
export type StandardActionStatus = z.infer<typeof StandardActionStatusSchema>;

export const StandardActionResultSchema = z.object({
  target: DeviceTargetSchema,
  operation: OperationSchema,
  params: z.record(z.string(), z.unknown()),
  status: StandardActionStatusSchema,
  reason_code: ReasonCodeSchema.optional(),
  state_after: DeviceStateSchema.optional(),
});
export type StandardActionResult = z.infer<typeof StandardActionResultSchema>;

export const BrdStandardOutputSchema = z.object({
  result_type: z.enum(["execute", "need_clarify", "reject", "answer", "partial"]),
  reason_code: ReasonCodeSchema.optional(),
  reason: z.string().optional(),
  final_intent: z
    .object({
      id: z.string(),
      intent_L1: z.string(),
      intent_L2: z.string(),
      intent_L3: z.string(),
    })
    .optional(),
  final_slots: z.record(z.string(), z.unknown()),
  resolved_entities: z.array(
    z.object({
      type: z.literal("device"),
      canonical: z.string(),
      display: z.string(),
      device_id: z.string().optional(),
    }),
  ),
  action: z.string().optional(),
  actions: z.array(StandardActionResultSchema),
  clarify_actions: z.array(StandardActionResultSchema),
  rejected_actions: z.array(StandardActionResultSchema),
  clarify_slot: z.string().optional(),
  prompt_key: z.string().optional(),
  candidates: z.array(StandardCandidateSchema).optional(),
  reply_candidates: LlmReplyCandidatesSchema.optional(),
  decision_trace: z.array(z.string()),
});
export type BrdStandardOutput = z.infer<typeof BrdStandardOutputSchema>;

export const ValidationDecisionSchema = z.object({
  action: ParsedActionSchema,
  allowed: z.boolean(),
  executableAction: ParsedActionSchema.optional(),
  reasonCode: ReasonCodeSchema.optional(),
});
export type ValidationDecision = z.infer<typeof ValidationDecisionSchema>;

export const ValidationEvaluationSchema = z.object({
  resultType: z.enum(["execute", "need_clarify", "reject", "answer", "partial"]),
  reasonCode: ReasonCodeSchema.optional(),
  decisions: z.array(ValidationDecisionSchema),
  executableActions: z.array(ParsedActionSchema),
  clarifyActions: z.array(ValidationDecisionSchema),
  rejectedActions: z.array(ValidationDecisionSchema),
  standardOutput: BrdStandardOutputSchema,
});
export type ValidationEvaluation = z.infer<typeof ValidationEvaluationSchema>;

export const RoomDeviceManifestSchema = z.object({
  target: DeviceTargetSchema,
  deviceId: z.string(),
  displayName: z.string(),
  aliases: z.array(z.string()),
  area: z.string().optional(),
  online: z.boolean(),
  capabilities: z.array(OperationSchema),
  state: DeviceStateSchema,
});
export type RoomDeviceManifest = z.infer<typeof RoomDeviceManifestSchema>;

export const RoomManifestSchema = z.object({
  roomId: z.string(),
  devices: z.array(RoomDeviceManifestSchema),
});
export type RoomManifest = z.infer<typeof RoomManifestSchema>;

export interface PlannerContext {
  request: GuestRequest;
  locale: Language;
  roomManifest: RoomManifest;
  previousIntent?: ParsedIntent;
}

export interface IntentPlanner {
  decide(context: PlannerContext): Promise<AgentDecision>;
}

export interface DeviceController {
  getState(roomId: string, target: DeviceTarget): Promise<DeviceState | undefined>;
  listStates(roomId: string): Promise<DeviceState[]>;
  controlDevice(
    roomId: string,
    action: ParsedAction,
    requestId: string,
  ): Promise<ExecutionResult>;
  executeScene(
    roomId: string,
    scene: string,
    requestId: string,
  ): Promise<ExecutionResult>;
  reset(roomId: string): Promise<void>;
}

export const AgentResultSchema = z.object({
  sessionId: z.string(),
  roomId: z.string(),
  transcript: z.string(),
  locale: LanguageSchema,
  parsedIntent: ParsedIntentSchema.optional(),
  validation: ValidationEvaluationSchema.optional(),
  executionResult: z.array(ExecutionResultSchema),
  responseText: z.string(),
  standardOutput: BrdStandardOutputSchema,
});
export type AgentResult = z.infer<typeof AgentResultSchema>;
