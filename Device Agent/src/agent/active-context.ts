import type {
  DeviceState,
  DeviceTarget,
  LightLocation,
  PhysicalLightLocation,
  ParsedAction,
} from "./types.js";

export type ActiveContext =
  | {
      kind: "device_continuation";
      target: DeviceTarget;
      operation: string;
      location?: LightLocation;
      excludeLocations?: PhysicalLightLocation[];
      requestedRoom?: string;
    }
  | { kind: "none" };

export interface ContextResolverContext {
  request: { transcript: string };
  locale: string;
  activeContext: ActiveContext;
  currentDeviceState?: DeviceState;
}

export interface ContextResolution {
  relation: "continue_previous" | "new_intent" | "unclear" | "none";
  direction?: "increase" | "decrease";
  degree?: "small" | "medium" | "large";
  rewrite?: string;
  reason?: string;
}

export interface ContextResolver {
  resolve(
    context: ContextResolverContext,
  ): Promise<ContextResolution> | ContextResolution;
}

export function createDefaultContextResolver(): ContextResolver {
  return {
    resolve() {
      return { relation: "none" };
    },
  };
}

function contextFromAction(
  action: ParsedAction,
  options: { allowUnknownOperation?: boolean } = {},
): ActiveContext | undefined {
  if (
    action.target !== "unknown" &&
    action.target !== "scene" &&
    (options.allowUnknownOperation || action.operation !== "unknown")
  ) {
    return {
      kind: "device_continuation",
      target: action.target,
      operation: action.operation,
      ...(action.location ? { location: action.location } : {}),
      ...(action.excludeLocations?.length
        ? { excludeLocations: action.excludeLocations }
        : {}),
      ...(action.requestedRoom ? { requestedRoom: action.requestedRoom } : {}),
    };
  }
  return undefined;
}

export function contextFromExecutedAction(
  action: ParsedAction,
): ActiveContext | undefined {
  return contextFromAction(action);
}

export function contextFromClarifyAction(
  action: ParsedAction | undefined,
): ActiveContext | undefined {
  if (!action) return undefined;
  return contextFromAction(action, { allowUnknownOperation: true });
}

function deviceStepFor(
  ctx: {
    target: string;
    location?: LightLocation;
    direction: "increase" | "decrease";
    degree: "small" | "medium" | "large";
  },
  state: Record<string, unknown>,
): { operation: string; value: number } | undefined {
  const deg = { small: 0.25, medium: 0.5, large: 0.75 }[ctx.degree];
  if (ctx.target === "curtain") {
    const cur = Number(state.position ?? 50);
    const delta = Math.round(100 * deg);
    const next = ctx.direction === "increase"
      ? Math.min(100, cur + delta)
      : Math.max(0, cur - delta);
    return { operation: "set_position", value: next };
  }
  if (ctx.target === "light") {
    const locationState =
      ctx.location &&
      ctx.location !== "all" &&
      state.locations &&
      typeof state.locations === "object"
        ? (state.locations as Record<string, { brightness?: unknown }>)[ctx.location]
        : undefined;
    const cur = Number(locationState?.brightness ?? state.brightness ?? 50);
    const delta = Math.round(20 * deg);
    const next = ctx.direction === "increase"
      ? Math.min(100, cur + delta)
      : Math.max(0, cur - delta);
    return { operation: "set_brightness", value: next };
  }
  return undefined;
}

export function buildGenericContinuation(params: {
  context: ActiveContext & { kind: "device_continuation" };
  resolution: ContextResolution;
  sourceText: string;
  state: Record<string, unknown>;
}): ParsedAction | undefined {
  const { context, resolution, sourceText, state } = params;
  if (
    resolution.relation === "continue_previous" &&
    resolution.direction &&
    resolution.degree
  ) {
    const step = deviceStepFor(
      {
        target: context.target,
        ...(context.location ? { location: context.location } : {}),
        direction: resolution.direction,
        degree: resolution.degree,
      },
      state,
    );
    if (step) {
      return {
        target: context.target as ParsedAction["target"],
        operation: step.operation as ParsedAction["operation"],
        value: step.value,
        ...(context.target === "light" && context.location
          ? { location: context.location }
          : {}),
        ...(context.target === "light" && context.excludeLocations?.length
          ? { excludeLocations: context.excludeLocations }
          : {}),
        ...(context.requestedRoom ? { requestedRoom: context.requestedRoom } : {}),
        targetScope: "single",
        roomScope: "current",
        confidence: 0.94,
        sourceText: resolution.rewrite ?? sourceText,
      };
    }
  }
  return undefined;
}
