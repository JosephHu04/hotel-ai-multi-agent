import {
  CAPABILITIES,
  CONFIG,
  CORE_TARGETS,
  DEFAULT_LIGHT_LOCATION,
  DEFAULT_ROOM_ID,
  LIGHT_LOCATION_DISPLAY,
  PHYSICAL_LIGHT_LOCATIONS,
  SCENES,
  targetLightLocations,
} from "./domain.js";
import type {
  DeviceController,
  DeviceState,
  DeviceTarget,
  ExecutionResult,
  PhysicalLightLocation,
  ParsedAction,
  RoomDeviceManifest,
} from "./types.js";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function kindFor(target: DeviceTarget): DeviceState["kind"] {
  if (target === "dnd_indicator" || target === "mur_indicator") return "door_panel";
  return target === "unknown" ? "scene" : target;
}

interface LightLocationState {
  on: boolean;
  brightness: number;
}

type LightLocationsState = Record<PhysicalLightLocation, LightLocationState>;

function createLightLocations(): LightLocationsState {
  return Object.fromEntries(
    PHYSICAL_LIGHT_LOCATIONS.map((location) => [
      location,
      { on: false, brightness: CONFIG.light.defaultBrightness },
    ]),
  ) as LightLocationsState;
}

function lightLocationsFrom(attrs: Record<string, unknown>): LightLocationsState {
  const existing =
    attrs.locations && typeof attrs.locations === "object"
      ? (attrs.locations as Partial<Record<PhysicalLightLocation, Partial<LightLocationState>>>)
      : {};
  const defaults = createLightLocations();
  if (Object.keys(existing).length === 0) {
    defaults[DEFAULT_LIGHT_LOCATION] = {
      on: Boolean(attrs.on),
      brightness: clamp(
        Number(attrs.brightness ?? CONFIG.light.defaultBrightness),
        0,
        100,
      ),
    };
  }
  for (const location of PHYSICAL_LIGHT_LOCATIONS) {
    const current = existing[location];
    if (!current) continue;
    defaults[location] = {
      on: Boolean(current.on),
      brightness: clamp(
        Number(current.brightness ?? CONFIG.light.defaultBrightness),
        0,
        100,
      ),
    };
  }
  return defaults;
}

function syncLightAggregate(
  attrs: Record<string, unknown>,
  locations: LightLocationsState,
  preferredLocation: PhysicalLightLocation,
): void {
  attrs.locations = locations;
  attrs.on = PHYSICAL_LIGHT_LOCATIONS.some((location) => locations[location].on);
  attrs.brightness = locations[preferredLocation].brightness;
}

function lightAlreadySatisfied(
  attrs: Record<string, unknown>,
  action: ParsedAction,
): boolean {
  const locations = lightLocationsFrom(attrs);
  const targets = targetLightLocations(action);
  switch (action.operation) {
    case "turn_on":
      return targets.every((location) => locations[location].on === true);
    case "turn_off":
      return targets.every((location) => locations[location].on === false);
    case "set_brightness":
      return targets.every(
        (location) => locations[location].brightness === action.value,
      );
    default:
      return false;
  }
}

function applyLightAction(attrs: Record<string, unknown>, action: ParsedAction): void {
  const locations = lightLocationsFrom(attrs);
  const targets = targetLightLocations(action);

  for (const location of targets) {
    const current = locations[location];
    switch (action.operation) {
      case "turn_on":
        current.on = true;
        if (current.brightness <= 0) current.brightness = CONFIG.light.defaultBrightness;
        break;
      case "turn_off":
        current.on = false;
        break;
      case "set_brightness":
        current.brightness = clamp(Number(action.value ?? 0), 0, 100);
        current.on = current.brightness > 0;
        break;
      case "adjust_brightness":
        current.brightness = clamp(
          Number(current.brightness ?? 0) + Number(action.value ?? 0),
          0,
          100,
        );
        current.on = current.brightness > 0;
        break;
      default:
        break;
    }
  }

  const preferred =
    action.location && action.location !== "all"
      ? action.location
      : DEFAULT_LIGHT_LOCATION;
  syncLightAggregate(attrs, locations, preferred);
}

function createState(
  roomId: string,
  target: DeviceTarget,
  attributes: Record<string, unknown>,
): DeviceState {
  return {
    roomId,
    target,
    deviceId: `${roomId}-${target.replaceAll("_", "-")}`,
    kind: kindFor(target),
    online: true,
    capabilities: [...CAPABILITIES[target]],
    attributes,
  };
}

export class InMemoryDeviceController implements DeviceController {
  private readonly states = new Map<string, DeviceState>();
  private readonly processed = new Set<string>();
  private readonly seededRooms = new Set<string>();

  constructor(roomId = DEFAULT_ROOM_ID) {
    this.seed(roomId);
  }

  private key(roomId: string, target: DeviceTarget): string {
    return `${roomId}:${target}`;
  }

  private seed(roomId: string): void {
    this.seededRooms.add(roomId);
    this.states.set(
      this.key(roomId, "light"),
      createState(roomId, "light", {
        on: false,
        brightness: CONFIG.light.defaultBrightness,
        locations: createLightLocations(),
      }),
    );
    this.states.set(
      this.key(roomId, "curtain"),
      createState(roomId, "curtain", { position: CONFIG.curtain.open }),
    );
    this.states.set(
      this.key(roomId, "air_conditioner"),
      createState(roomId, "air_conditioner", {
        on: true,
        temperatureC: CONFIG.airConditioner.defaultTemperatureC,
        fanSpeed: CONFIG.airConditioner.defaultFanSpeed,
        mode: "auto",
      }),
    );
    this.states.set(
      this.key(roomId, "screen"),
      createState(roomId, "screen", { on: true }),
    );
    this.states.set(
      this.key(roomId, "speaker"),
      createState(roomId, "speaker", {
        on: false,
        volume: CONFIG.volume.default,
      }),
    );
    this.states.set(
      this.key(roomId, "scene"),
      createState(roomId, "scene", {
        activeScene: null,
        availableScenes: Object.keys(SCENES),
      }),
    );
    this.states.set(
      this.key(roomId, "dnd_indicator"),
      createState(roomId, "dnd_indicator", { on: false }),
    );
    this.states.set(
      this.key(roomId, "mur_indicator"),
      createState(roomId, "mur_indicator", { on: false }),
    );
  }

  private ensureRoomSeeded(roomId: string): void {
    if (!this.seededRooms.has(roomId)) this.seed(roomId);
  }

  async reset(roomId: string): Promise<void> {
    this.ensureRoomSeeded(roomId);
    for (const target of CORE_TARGETS) {
      this.states.delete(this.key(roomId, target));
    }
    this.seededRooms.delete(roomId);
    this.processed.clear();
    this.seed(roomId);
  }

  async getState(
    roomId: string,
    target: DeviceTarget,
  ): Promise<DeviceState | undefined> {
    this.ensureRoomSeeded(roomId);
    const state = this.states.get(this.key(roomId, target));
    return state ? clone(state) : undefined;
  }

  async listStates(roomId: string): Promise<DeviceState[]> {
    this.ensureRoomSeeded(roomId);
    return [...this.states.values()]
      .filter((state) => state.roomId === roomId)
      .map(clone);
  }

  setDeviceOnline(roomId: string, target: DeviceTarget, online: boolean): void {
    this.ensureRoomSeeded(roomId);
    const current = this.states.get(this.key(roomId, target));
    if (current) this.states.set(this.key(roomId, target), { ...current, online });
  }

  private updateState(
    roomId: string,
    target: DeviceTarget,
    update: (state: DeviceState) => void,
  ): DeviceState | undefined {
    this.ensureRoomSeeded(roomId);
    const current = this.states.get(this.key(roomId, target));
    if (!current?.online) return undefined;
    const next = clone(current);
    update(next);
    this.states.set(this.key(roomId, target), next);
    return clone(next);
  }

  private actionAlreadySatisfied(state: DeviceState, action: ParsedAction): boolean {
    const attrs = state.attributes;
    if (action.target === "light") {
      return lightAlreadySatisfied(attrs, action);
    }
    switch (action.operation) {
      case "turn_on":
        return attrs.on === true;
      case "turn_off":
        return attrs.on === false;
      case "set_brightness":
        return Number(attrs.brightness) === action.value;
      case "set_position":
        return Number(attrs.position) === action.value;
      case "set_temperature":
        return Number(attrs.temperatureC) === action.value;
      case "set_fan_speed":
        return Number(attrs.fanSpeed) === action.value;
      case "set_mode":
        return attrs.mode === action.mode && attrs.on !== false;
      case "set_volume":
        return Number(attrs.volume) === action.value;
      case "exit_scene":
        return attrs.activeScene === null;
      default:
        return false;
    }
  }

  private applyToSingle(roomId: string, action: ParsedAction): DeviceState | undefined {
    return this.updateState(roomId, action.target, (state) => {
      const attrs = state.attributes;
      if (action.target === "light") {
        applyLightAction(attrs, action);
        return;
      }
      switch (action.operation) {
        case "turn_on":
          attrs.on = true;
          break;
        case "turn_off":
          attrs.on = false;
          break;
        case "set_brightness":
          attrs.brightness = clamp(Number(action.value ?? 0), 0, 100);
          attrs.on = Number(attrs.brightness) > 0;
          break;
        case "adjust_brightness":
          attrs.brightness = clamp(
            Number(attrs.brightness ?? 0) + Number(action.value ?? 0),
            0,
            100,
          );
          attrs.on = Number(attrs.brightness) > 0;
          break;
        case "set_position":
          attrs.position = clamp(Number(action.value ?? 0), 0, 100);
          break;
        case "set_temperature":
          attrs.temperatureC = clamp(
            Number(action.value ?? CONFIG.airConditioner.defaultTemperatureC),
            CONFIG.airConditioner.minTemperatureC,
            CONFIG.airConditioner.maxTemperatureC,
          );
          attrs.on = true;
          break;
        case "adjust_temperature":
          attrs.temperatureC = clamp(
            Number(attrs.temperatureC ?? CONFIG.airConditioner.defaultTemperatureC) +
              Number(action.value ?? 0),
            CONFIG.airConditioner.minTemperatureC,
            CONFIG.airConditioner.maxTemperatureC,
          );
          attrs.on = true;
          break;
        case "set_fan_speed":
          attrs.fanSpeed = clamp(Number(action.value ?? 0), 0, 100);
          attrs.on = true;
          break;
        case "adjust_fan_speed":
          attrs.fanSpeed = clamp(
            Number(attrs.fanSpeed ?? CONFIG.airConditioner.defaultFanSpeed) +
              Number(action.value ?? 0),
            0,
            100,
          );
          attrs.on = true;
          break;
        case "set_mode":
          attrs.mode = action.mode;
          attrs.on = true;
          break;
        case "set_volume":
          attrs.volume = clamp(Number(action.value ?? 0), 0, 100);
          break;
        case "adjust_volume":
          attrs.volume = clamp(
            Number(attrs.volume ?? CONFIG.volume.default) + Number(action.value ?? 0),
            0,
            100,
          );
          break;
        case "exit_scene":
          attrs.activeScene = null;
          break;
        default:
          break;
      }
    });
  }

  async controlDevice(
    roomId: string,
    action: ParsedAction,
    requestId: string,
  ): Promise<ExecutionResult> {
    const dedupeKey = `${roomId}:${requestId}:${JSON.stringify(action)}`;
    if (this.processed.has(dedupeKey)) {
      const state = await this.getState(roomId, action.target);
      return {
        action,
        success: true,
        code: "DUPLICATE_IGNORED",
        ...(state ? { state } : {}),
      };
    }

    const current = await this.getState(roomId, action.target);
    if (current && this.actionAlreadySatisfied(current, action)) {
      this.processed.add(dedupeKey);
      return {
        action,
        success: true,
        code: "ALREADY_IN_STATE",
        message: "Device already in requested state",
        state: current,
      };
    }

    const state = this.applyToSingle(roomId, action);
    this.processed.add(dedupeKey);
    if (!state) {
      return {
        action,
        success: false,
        code: "DEVICE_ERROR",
        message: "Device is unavailable",
      };
    }
    return { action, success: true, code: "EXECUTED", state };
  }

  async executeScene(
    roomId: string,
    scene: string,
    requestId: string,
  ): Promise<ExecutionResult> {
    const action: ParsedAction = {
      target: "scene",
      operation: "execute_scene",
      scene,
      targetScope: "single",
      roomScope: "current",
      confidence: 1,
      sourceText: scene,
    };
    const dedupeKey = `${roomId}:${requestId}:scene:${scene}`;
    if (this.processed.has(dedupeKey)) {
      const state = await this.getState(roomId, "scene");
      return {
        action,
        success: true,
        code: "DUPLICATE_IGNORED",
        ...(state ? { state } : {}),
      };
    }

    const definition = SCENES[scene];
    if (!definition) {
      this.processed.add(dedupeKey);
      return {
        action,
        success: false,
        code: "DEVICE_ERROR",
        message: "Scene does not exist",
      };
    }

    for (const effect of definition.effects) {
      this.applyToSingle(roomId, {
        ...effect,
        targetScope: "single",
        roomScope: "current",
        confidence: 1,
        sourceText: scene,
      });
    }

    const state = this.updateState(roomId, "scene", (sceneState) => {
      sceneState.attributes.activeScene = scene;
    });
    this.processed.add(dedupeKey);
    return {
      action,
      success: Boolean(state),
      code: state ? "EXECUTED" : "DEVICE_ERROR",
      ...(state ? { state } : { message: "Scene device is unavailable" }),
    };
  }
}

/** Format device states into a human-readable summary string for the LLM prompt */
export function formatDeviceState(devices: RoomDeviceManifest[]): string {
  const lines: string[] = [];
  for (const device of devices) {
    const attrs = device.state.attributes;
    switch (device.target) {
      case "light":
        {
          const locations = lightLocationsFrom(attrs);
          const locationSummary = PHYSICAL_LIGHT_LOCATIONS.map((location) => {
            const state = locations[location];
            const label = LIGHT_LOCATION_DISPLAY[location].zh;
            return `${label}${state.on ? "开" : "关"}${state.brightness}%`;
          }).join("/");
          lines.push(`light: ${locationSummary}`);
        }
        break;
      case "curtain":
        lines.push(`curtain: 位置${attrs.position}%`);
        break;
      case "air_conditioner":
        lines.push(
          `air_conditioner: ${attrs.on ? "开" : "关"}, ${attrs.temperatureC}°C, 风速${attrs.fanSpeed}%, ${attrs.mode}`,
        );
        break;
      case "speaker":
        lines.push(`speaker: ${attrs.on ? "开" : "关"}, 音量${attrs.volume}`);
        break;
      case "screen":
        lines.push(`screen: ${attrs.on ? "开" : "关"}`);
        break;
      case "scene":
        lines.push(`scene: 当前${attrs.activeScene ?? "无"}`);
        break;
      case "dnd_indicator":
        lines.push(`dnd_indicator: ${attrs.on ? "开" : "关"}`);
        break;
      case "mur_indicator":
        lines.push(`mur_indicator: ${attrs.on ? "开" : "关"}`);
        break;
    }
  }
  return lines.join("; ");
}
