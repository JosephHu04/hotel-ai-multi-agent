import { z } from "zod";
import {
  AgentResultSchema,
  GuestRequestSchema,
  type AgentResult,
  type GuestRequest,
  type HotelControlAgent,
} from "./agent/index.js";

export const AgentDomainSchema = z.enum([
  "device_control",
  "food_order",
  "hotel_service",
  "information_query",
  "supervisor",
  "unknown",
]);
export type AgentDomain = z.infer<typeof AgentDomainSchema>;

export const DeviceAgentRequestSchema = GuestRequestSchema.extend({
  traceId: z.string().min(1).optional(),
  sourceAgent: z.string().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type DeviceAgentRequest = z.infer<typeof DeviceAgentRequestSchema>;

export const DeviceAgentStatusSchema = z.enum([
  "handled",
  "needs_input",
  "handoff",
  "rejected",
  "failed",
]);
export type DeviceAgentStatus = z.infer<typeof DeviceAgentStatusSchema>;

export const DeviceAgentRouteCodeSchema = z.enum([
  "completed",
  "needs_input",
  "domain_mismatch",
  "mixed_domain_request",
  "validation_rejected",
  "agent_error",
]);
export type DeviceAgentRouteCode = z.infer<
  typeof DeviceAgentRouteCodeSchema
>;

export const DeviceAgentIntegrationResultSchema = z.object({
  schemaVersion: z.literal("1.0"),
  agentId: z.literal("device_control"),
  status: DeviceAgentStatusSchema,
  shouldRespond: z.boolean(),
  route: z.object({
    decision: z.enum(["complete", "stay", "handoff", "reject", "error"]),
    code: DeviceAgentRouteCodeSchema,
    suggestedDomains: z.array(AgentDomainSchema),
    reason: z.string(),
  }),
  traceId: z.string().optional(),
  responseText: z.string().optional(),
  result: AgentResultSchema.optional(),
});
export type DeviceAgentIntegrationResult = z.infer<
  typeof DeviceAgentIntegrationResultSchema
>;

export const DEVICE_CONTROL_AGENT_MANIFEST = {
  schemaVersion: "1.0",
  id: "device_control",
  displayName: "Hotel Room Device Control Agent",
  description:
    "Controls the simplified hotel-room device set after one-shot intent planning and rule validation.",
  ownsIntentL1: [
    "AC_FANSPEED",
    "AC_MODE",
    "AC_POWER",
    "AC_TEMPERATURE",
    "CURTAIN_CONTROL",
    "LIGHTING_BRIGHTNESS",
    "LIGHTING_POWER",
    "SCENE_CONTROL",
    "SCREEN_POWER",
    "SPEAKER_POWER",
    "SPEAKER_VOLUME",
  ],
  extensions: ["DND_INDICATOR", "MAKE_UP_ROOM_INDICATOR"],
  excludesIntentL1: [
    "FAQ_QUERY",
    "HOTEL_CALL",
    "HOUSEKEEPING",
    "ROOM_SERVICE",
    "TIME_QUERY",
    "WEATHER_QUERY",
    "FOOD_ORDER",
    "EXIT",
  ],
} as const;

interface DomainSignals {
  hasDevice: boolean;
  otherDomains: AgentDomain[];
}

const DEVICE_PATTERN =
  /灯|窗帘|纱帘|遮光帘|空调|冷气|屏幕|音箱|音响|音乐|请勿打扰|免打扰|请即打扫|打扫模式|场景|模式|light|lighting|lamp|curtain|drape|blind|air ?con|air condition|\bac\b|screen|display|speaker|music|\bdnd\b|make up room|scene|mode/i;

const SERVICE_PATTERN =
  /送.{0,8}(?:水|毛巾|牙刷|拖鞋|枕头)|补充.{0,6}(?:水|毛巾|用品)|打扫(?:一下|房间)|清洁(?:一下|房间)|客房服务|前台|人工|打电话|叫车|报修|维修|坏了|故障|不能用|room service|send .{0,12}(?:water|towels?)|housekeeping|clean (?:the )?room|front desk|operator|repair|broken|not working|taxi/i;

const INFORMATION_PATTERN =
  /天气|现在几点|现在时间|当地时间|早餐(?:几点|时间|什么时候)|健身房|无线网|wifi|退房|泳池|停车|水疗|酒店设施|餐厅(?:几点|时间|在哪里)|weather|what time|current time|breakfast (?:time|hours)|gym|wi-?fi|checkout|pool|parking|spa|hotel facilities|restaurant (?:hours|location)/i;

const FOOD_PATTERN =
  /点餐|下单|菜单|购物车|点一份|来一份|要一份|早餐套餐|薯条|沙爹|沙拉|沙律|汉堡|三明治|鸡饭|河粉|咖啡|果汁|伯爵茶|甘菊|order food|place an order|menu|cart|breakfast set|fries|satay|salad|burger|sandwich|chicken rice|coffee|juice|tea/i;

const SYSTEM_PATTERN =
  /^(?:请)?(?:退出|结束对话|停止监听|不用了|再见)[。！!.\s]*$|^(?:exit|stop listening|end conversation|goodbye)[.!?\s]*$/i;

function uniqueDomains(domains: AgentDomain[]): AgentDomain[] {
  return [...new Set(domains)];
}

export function detectDomainSignals(text: string): DomainSignals {
  const otherDomains: AgentDomain[] = [];
  if (INFORMATION_PATTERN.test(text)) otherDomains.push("information_query");
  if (SERVICE_PATTERN.test(text)) otherDomains.push("hotel_service");
  if (FOOD_PATTERN.test(text) && !INFORMATION_PATTERN.test(text)) {
    otherDomains.push("food_order");
  }
  if (SYSTEM_PATTERN.test(text) && !DEVICE_PATTERN.test(text)) {
    otherDomains.push("supervisor");
  }
  return {
    hasDevice: DEVICE_PATTERN.test(text),
    otherDomains: uniqueDomains(otherDomains),
  };
}

function integrationResult(
  input: DeviceAgentRequest,
  fields: Omit<DeviceAgentIntegrationResult, "schemaVersion" | "agentId" | "traceId">,
): DeviceAgentIntegrationResult {
  return DeviceAgentIntegrationResultSchema.parse({
    schemaVersion: "1.0",
    agentId: "device_control",
    ...(input.traceId ? { traceId: input.traceId } : {}),
    ...fields,
  });
}

/**
 * Stable boundary for a future supervisor.
 *
 * It prevents mixed-domain partial execution before any device side effect.
 */
export class DeviceControlAgentAdapter {
  readonly manifest = DEVICE_CONTROL_AGENT_MANIFEST;

  constructor(private readonly agent: HotelControlAgent) {}

  async invoke(rawInput: DeviceAgentRequest): Promise<DeviceAgentIntegrationResult> {
    const input = DeviceAgentRequestSchema.parse(rawInput);
    const signals = detectDomainSignals(input.transcript);

    if (signals.hasDevice && signals.otherDomains.length > 0) {
      return integrationResult(input, {
        status: "handoff",
        shouldRespond: false,
        route: {
          decision: "handoff",
          code: "mixed_domain_request",
          suggestedDomains: [
            "supervisor",
            "device_control",
            ...signals.otherDomains,
          ],
          reason:
            "mixed_domain_request: supervisor must split the request before any side effect",
        },
      });
    }

    if (!signals.hasDevice && signals.otherDomains.length > 0) {
      return integrationResult(input, {
        status: "handoff",
        shouldRespond: false,
        route: {
          decision: "handoff",
          code: "domain_mismatch",
          suggestedDomains: signals.otherDomains,
          reason: "request belongs to another hotel agent domain",
        },
      });
    }

    try {
      const result = await this.agent.invoke(input);
      const reasonCode = result.standardOutput.reason_code;

      if (result.standardOutput.result_type === "need_clarify") {
        return integrationResult(input, {
          status: "needs_input",
          shouldRespond: true,
          route: {
            decision: "stay",
            code: "needs_input",
            suggestedDomains: ["device_control"],
            reason: reasonCode ?? "device request needs clarification",
          },
          responseText: result.responseText,
          result,
        });
      }

      if (result.standardOutput.result_type === "reject") {
        return integrationResult(input, {
          status: "rejected",
          shouldRespond: true,
          route: {
            decision: "reject",
            code: "validation_rejected",
            suggestedDomains: ["device_control"],
            reason: reasonCode ?? "device request rejected by validator",
          },
          responseText: result.responseText,
          result,
        });
      }

      return integrationResult(input, {
        status: "handled",
        shouldRespond: true,
        route: {
          decision: "complete",
          code: "completed",
          suggestedDomains: ["device_control"],
          reason: "device request completed",
        },
        responseText: result.responseText,
        result,
      });
    } catch (error) {
      return integrationResult(input, {
        status: "failed",
        shouldRespond: false,
        route: {
          decision: "error",
          code: "agent_error",
          suggestedDomains: ["supervisor"],
          reason:
            error instanceof Error
              ? `device agent failed: ${error.message}`
              : "device agent failed",
        },
      });
    }
  }
}

export function createDeviceControlAgentAdapter(
  agent: HotelControlAgent,
): DeviceControlAgentAdapter {
  return new DeviceControlAgentAdapter(agent);
}

/**
 * Convenience node for a parent supervisor whose state contains `request`.
 * The parent decides how to route based on `deviceAgentResult.route`.
 */
export function createDeviceControlSupervisorNode(
  adapter: DeviceControlAgentAdapter,
): (state: { request: GuestRequest }) => Promise<{
  deviceAgentResult: DeviceAgentIntegrationResult;
}> {
  return async (state) => ({
    deviceAgentResult: await adapter.invoke(state.request),
  });
}
