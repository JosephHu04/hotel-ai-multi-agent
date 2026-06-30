import type {
  DeviceTarget,
  LightLocation,
  Operation,
  ParsedAction,
  PhysicalLightLocation,
} from "./types.js";

export const DEFAULT_ROOM_ID = "1208";

export const CONFIG = {
  light: {
    defaultBrightness: 60,
    brightnessStep: 20,
  },
  curtain: {
    closed: 0,
    half: 50,
    open: 100,
  },
  airConditioner: {
    defaultTemperatureC: 24,
    minTemperatureC: 16,
    maxTemperatureC: 30,
    fanSpeedStep: 20,
    defaultFanSpeed: 50,
    modes: ["cool", "heat", "dry", "fan", "auto"],
  },
  volume: {
    default: 30,
    step: 20,
  },
} as const;

export const CORE_TARGETS = [
  "light",
  "curtain",
  "air_conditioner",
  "screen",
  "speaker",
  "scene",
  "dnd_indicator",
  "mur_indicator",
] as const satisfies readonly DeviceTarget[];

export const TARGET_DISPLAY: Record<DeviceTarget, { zh: string; en: string }> = {
  light: { zh: "灯", en: "light" },
  curtain: { zh: "窗帘", en: "curtain" },
  air_conditioner: { zh: "空调", en: "air conditioner" },
  screen: { zh: "屏幕", en: "screen" },
  speaker: { zh: "音箱", en: "speaker" },
  scene: { zh: "场景模式", en: "scene" },
  dnd_indicator: { zh: "请勿打扰", en: "do not disturb" },
  mur_indicator: { zh: "请即打扫", en: "make up room" },
  unknown: { zh: "未知设备", en: "unknown device" },
};

export const TARGET_ALIASES: Record<DeviceTarget, string[]> = {
  light: [
    "灯",
    "灯光",
    "主灯",
    "房间灯",
    "客房灯",
    "卫生间灯",
    "厕所灯",
    "浴室灯",
    "洗手间灯",
    "廊灯",
    "过道灯",
    "走廊灯",
    "玄关灯",
    "门口灯",
    "床头灯",
    "床边灯",
    "所有灯",
    "全部灯",
    "全屋灯",
    "全房灯",
    "light",
    "lights",
    "lighting",
    "main light",
    "main lighting",
    "room light",
    "room lighting",
    "bathroom light",
    "corridor light",
    "hallway light",
    "entry light",
    "bedside lamp",
    "all lights",
  ],
  curtain: [
    "窗帘",
    "纱帘",
    "遮光帘",
    "curtain",
    "curtains",
    "drape",
    "drapes",
    "blind",
    "blinds",
    "electric curtain",
    "electric curtains",
    "motorized curtain",
    "motorized curtains",
    "sheer curtain",
    "blackout curtain",
  ],
  air_conditioner: ["空调", "冷气", "ac", "air conditioner", "air conditioning"],
  screen: ["屏幕", "显示屏", "screen", "display"],
  speaker: ["音箱", "音响", "音乐", "speaker", "music"],
  scene: ["场景", "模式", "场景模式", "scene", "mode"],
  dnd_indicator: ["请勿打扰", "免打扰", "dnd", "do not disturb"],
  mur_indicator: ["请即打扫", "请即清扫", "打扫模式", "make up room", "mur"],
  unknown: [],
};

export const DEFAULT_LIGHT_LOCATION: PhysicalLightLocation = "room";

export const PHYSICAL_LIGHT_LOCATIONS = [
  "room",
  "bathroom",
  "corridor",
  "bedside",
] as const satisfies readonly PhysicalLightLocation[];

export const LIGHT_LOCATION_DISPLAY: Record<LightLocation, { zh: string; en: string }> = {
  room: { zh: "房间灯", en: "room light" },
  bathroom: { zh: "卫生间灯", en: "bathroom light" },
  corridor: { zh: "廊灯", en: "corridor light" },
  bedside: { zh: "床头灯", en: "bedside light" },
  all: { zh: "所有灯", en: "all lights" },
};

export const LIGHT_LOCATION_ALIASES: Record<LightLocation, string[]> = {
  room: [
    "灯",
    "灯光",
    "主灯",
    "房间灯",
    "客房灯",
    "main light",
    "main lighting",
    "room light",
    "room lighting",
  ],
  bathroom: ["卫生间灯", "厕所灯", "浴室灯", "洗手间灯", "bathroom light", "toilet light"],
  corridor: ["廊灯", "过道灯", "走廊灯", "玄关灯", "门口灯", "corridor light", "hallway light", "entry light"],
  bedside: ["床头灯", "床边灯", "bedside lamp", "bedside light"],
  all: ["所有灯", "全部灯", "全屋灯", "全房灯", "灯都", "all lights", "all lighting"],
};

export function physicalLightLocations(
  location: LightLocation | undefined,
): PhysicalLightLocation[] {
  return location === "all"
    ? [...PHYSICAL_LIGHT_LOCATIONS]
    : [location ?? DEFAULT_LIGHT_LOCATION];
}

export function targetLightLocations(
  action: Pick<ParsedAction, "location" | "excludeLocations">,
): PhysicalLightLocation[] {
  const targets = physicalLightLocations(action.location);
  if (action.location !== "all" || !action.excludeLocations?.length) return targets;
  const excluded = new Set(action.excludeLocations);
  return targets.filter((location) => !excluded.has(location));
}

export function displayLightLocation(
  location: LightLocation | undefined,
  language = "zh",
): string {
  const key = location ?? DEFAULT_LIGHT_LOCATION;
  return language === "en" ? LIGHT_LOCATION_DISPLAY[key].en : LIGHT_LOCATION_DISPLAY[key].zh;
}

export const CAPABILITIES: Record<DeviceTarget, readonly Operation[]> = {
  light: ["turn_on", "turn_off", "set_brightness", "adjust_brightness"],
  curtain: ["set_position"],
  air_conditioner: [
    "turn_on",
    "turn_off",
    "set_temperature",
    "adjust_temperature",
    "set_fan_speed",
    "adjust_fan_speed",
    "set_mode",
  ],
  screen: ["turn_on", "turn_off"],
  speaker: ["turn_on", "turn_off", "set_volume", "adjust_volume"],
  scene: ["execute_scene", "exit_scene"],
  dnd_indicator: ["turn_on", "turn_off"],
  mur_indicator: ["turn_on", "turn_off"],
  unknown: [],
};

export interface SceneEffect {
  target: DeviceTarget;
  operation: Operation;
  location?: LightLocation;
  value?: number;
  mode?: string;
}

export interface SceneDefinition {
  aliases: string[];
  summaryZh: string;
  effects: SceneEffect[];
}

export const SCENES: Record<string, SceneDefinition> = {
  sleep: {
    aliases: ["睡眠", "睡觉", "sleep"],
    summaryZh: "关闭所有灯、窗帘、屏幕和音箱，空调调至24°C",
    effects: [
      { target: "light", location: "all", operation: "turn_off" },
      { target: "curtain", operation: "set_position", value: 0 },
      { target: "screen", operation: "turn_off" },
      { target: "speaker", operation: "turn_off" },
      { target: "air_conditioner", operation: "set_temperature", value: 24 },
    ],
  },
  wake: {
    aliases: ["起床", "早安", "wake"],
    summaryZh: "打开窗帘、房间灯70%、廊灯50%",
    effects: [
      { target: "curtain", operation: "set_position", value: 100 },
      { target: "light", location: "room", operation: "set_brightness", value: 70 },
      { target: "light", location: "corridor", operation: "set_brightness", value: 50 },
      { target: "light", location: "bedside", operation: "turn_off" },
      { target: "light", location: "bathroom", operation: "turn_off" },
    ],
  },
  reading: {
    aliases: ["阅读", "看书", "reading"],
    summaryZh: "床头灯80%、房间灯45%",
    effects: [
      { target: "light", location: "bedside", operation: "set_brightness", value: 80 },
      { target: "light", location: "room", operation: "set_brightness", value: 45 },
      { target: "light", location: "corridor", operation: "turn_off" },
      { target: "light", location: "bathroom", operation: "turn_off" },
    ],
  },
  movie: {
    aliases: ["观影", "电影", "movie"],
    summaryZh: "关闭所有灯、关闭窗帘、打开屏幕和音箱",
    effects: [
      { target: "light", location: "all", operation: "turn_off" },
      { target: "curtain", operation: "set_position", value: 0 },
      { target: "screen", operation: "turn_on" },
      { target: "speaker", operation: "turn_on" },
    ],
  },
  soft: {
    aliases: ["柔和", "soft"],
    summaryZh: "房间灯30%、床头灯25%",
    effects: [
      { target: "light", location: "room", operation: "set_brightness", value: 30 },
      { target: "light", location: "bedside", operation: "set_brightness", value: 25 },
      { target: "light", location: "corridor", operation: "turn_off" },
      { target: "light", location: "bathroom", operation: "turn_off" },
    ],
  },
  warm: {
    aliases: ["温馨", "warm"],
    summaryZh: "房间灯50%、床头灯35%、廊灯25%",
    effects: [
      { target: "light", location: "room", operation: "set_brightness", value: 50 },
      { target: "light", location: "bedside", operation: "set_brightness", value: 35 },
      { target: "light", location: "corridor", operation: "set_brightness", value: 25 },
      { target: "light", location: "bathroom", operation: "turn_off" },
    ],
  },
  ambience: {
    aliases: ["氛围", "浪漫", "ambience"],
    summaryZh: "房间灯40%、床头灯30%、廊灯20%、打开音箱",
    effects: [
      { target: "light", location: "room", operation: "set_brightness", value: 40 },
      { target: "light", location: "bedside", operation: "set_brightness", value: 30 },
      { target: "light", location: "corridor", operation: "set_brightness", value: 20 },
      { target: "light", location: "bathroom", operation: "turn_off" },
      { target: "speaker", operation: "turn_on" },
    ],
  },
  relax: {
    aliases: ["放松", "relax"],
    summaryZh: "房间灯25%、床头灯20%、空调24°C、打开音箱",
    effects: [
      { target: "light", location: "room", operation: "set_brightness", value: 25 },
      { target: "light", location: "bedside", operation: "set_brightness", value: 20 },
      { target: "light", location: "corridor", operation: "turn_off" },
      { target: "light", location: "bathroom", operation: "turn_off" },
      { target: "air_conditioner", operation: "set_temperature", value: 24 },
      { target: "speaker", operation: "turn_on" },
    ],
  },
  night: {
    aliases: ["起夜", "夜灯", "night"],
    summaryZh: "廊灯15%、卫生间灯20%，关闭房间灯和床头灯",
    effects: [
      { target: "light", location: "room", operation: "turn_off" },
      { target: "light", location: "bedside", operation: "turn_off" },
      { target: "light", location: "corridor", operation: "set_brightness", value: 15 },
      { target: "light", location: "bathroom", operation: "set_brightness", value: 20 },
    ],
  },
  bright: {
    aliases: ["明亮", "bright"],
    summaryZh: "所有灯100%、打开窗帘",
    effects: [
      { target: "light", location: "all", operation: "set_brightness", value: 100 },
      { target: "curtain", operation: "set_position", value: 100 },
    ],
  },
  arrive: {
    aliases: ["入住", "回家", "回来", "回来了", "arrive"],
    summaryZh: "房间灯80%、廊灯60%、床头灯40%、打开窗帘、空调24°C",
    effects: [
      { target: "light", location: "room", operation: "set_brightness", value: 80 },
      { target: "light", location: "corridor", operation: "set_brightness", value: 60 },
      { target: "light", location: "bedside", operation: "set_brightness", value: 40 },
      { target: "light", location: "bathroom", operation: "turn_off" },
      { target: "curtain", operation: "set_position", value: 100 },
      { target: "air_conditioner", operation: "set_temperature", value: 24 },
    ],
  },
  leave: {
    aliases: ["离开", "外出", "出门", "leave"],
    summaryZh: "关闭所有灯、空调、屏幕和音箱",
    effects: [
      { target: "light", location: "all", operation: "turn_off" },
      { target: "air_conditioner", operation: "turn_off" },
      { target: "screen", operation: "turn_off" },
      { target: "speaker", operation: "turn_off" },
    ],
  },
  winter: {
    aliases: ["冬日", "winter"],
    summaryZh: "空调制热26°C、房间灯50%、床头灯30%",
    effects: [
      { target: "air_conditioner", operation: "set_mode", mode: "heat" },
      { target: "air_conditioner", operation: "set_temperature", value: 26 },
      { target: "light", location: "room", operation: "set_brightness", value: 50 },
      { target: "light", location: "bedside", operation: "set_brightness", value: 30 },
      { target: "light", location: "corridor", operation: "turn_off" },
      { target: "light", location: "bathroom", operation: "turn_off" },
    ],
  },
  summer: {
    aliases: ["夏日", "summer"],
    summaryZh: "空调制冷22°C、房间灯70%、廊灯40%",
    effects: [
      { target: "air_conditioner", operation: "set_mode", mode: "cool" },
      { target: "air_conditioner", operation: "set_temperature", value: 22 },
      { target: "light", location: "room", operation: "set_brightness", value: 70 },
      { target: "light", location: "corridor", operation: "set_brightness", value: 40 },
      { target: "light", location: "bedside", operation: "turn_off" },
      { target: "light", location: "bathroom", operation: "turn_off" },
    ],
  },
};

export const REMOVED_DEVICE_PATTERN =
  /电视|tv|television|烟雾报警器|烟感|smoke detector|迷你吧|minibar/i;

export function resolveScene(input: string): string | undefined {
  const normalized = input.trim().toLowerCase();
  return Object.entries(SCENES).find(
    ([key, scene]) =>
      key === normalized ||
      scene.aliases.some((alias) => normalized.includes(alias.toLowerCase())),
  )?.[0];
}

export function displayTarget(target: DeviceTarget, language = "zh"): string {
  return language === "en" ? TARGET_DISPLAY[target].en : TARGET_DISPLAY[target].zh;
}

export function displayActionTarget(
  action: Pick<ParsedAction, "target" | "location" | "excludeLocations">,
  language = "zh",
): string {
  if (
    action.target === "light" &&
    action.location === "all" &&
    action.excludeLocations?.length
  ) {
    const excluded = action.excludeLocations.map((location) =>
      displayLightLocation(location, language),
    );
    if (language === "en") {
      return `all lights except ${excluded.join(", ")}`;
    }
    return `除${excluded.join("、")}外的所有灯`;
  }
  if (action.target === "light" && action.location) {
    return displayLightLocation(action.location, language);
  }
  return displayTarget(action.target, language);
}

export function operationLabel(operation: Operation): string {
  const labels: Record<Operation, string> = {
    turn_on: "POWER_ON",
    turn_off: "POWER_OFF",
    set_brightness: "BRIGHTNESS_SET",
    adjust_brightness: "BRIGHTNESS_ADJUST",
    set_position: "POSITION_SET",
    set_temperature: "TEMP_SET",
    adjust_temperature: "TEMP_ADJUST",
    set_fan_speed: "FAN_SPEED_SET",
    adjust_fan_speed: "FAN_SPEED_ADJUST",
    set_mode: "MODE_SET",
    set_volume: "VOLUME_SET",
    adjust_volume: "VOLUME_ADJUST",
    execute_scene: "SCENE_ON",
    exit_scene: "SCENE_OFF",
    flash: "FLASH",
    set_color: "SET_COLOR",
    set_light_effect: "SET_LIGHT_EFFECT",
    schedule: "SCHEDULE",
    unknown: "UNKNOWN",
  };
  return labels[operation];
}

export function intentFor(action: Pick<ParsedAction, "target" | "operation">) {
  const intentMap: Record<Operation, [string, string, string]> = {
    turn_on: ["POWER", "SWITCH", "ON"],
    turn_off: ["POWER", "SWITCH", "OFF"],
    set_brightness: ["LIGHTING_BRIGHTNESS", "ABSOLUTE", "SET"],
    adjust_brightness: ["LIGHTING_BRIGHTNESS", "RELATIVE", "ADJUST"],
    set_position: ["CURTAIN_CONTROL", "POSITION", "SET"],
    set_temperature: ["AC_TEMPERATURE", "ABSOLUTE", "SET"],
    adjust_temperature: ["AC_TEMPERATURE", "RELATIVE", "ADJUST"],
    set_fan_speed: ["AC_FAN_SPEED", "ABSOLUTE", "SET"],
    adjust_fan_speed: ["AC_FAN_SPEED", "RELATIVE", "ADJUST"],
    set_mode: ["AC_MODE", "MODE", "SET"],
    set_volume: ["SPEAKER_VOLUME", "ABSOLUTE", "SET"],
    adjust_volume: ["SPEAKER_VOLUME", "RELATIVE", "ADJUST"],
    execute_scene: ["SCENE_CONTROL", "SCENE", "ON"],
    exit_scene: ["SCENE_CONTROL", "SCENE", "OFF"],
    flash: ["SAFETY", "UNSUPPORTED", "FLASH"],
    set_color: ["LIGHTING_COLOR", "UNSUPPORTED", "SET"],
    set_light_effect: ["LIGHTING_EFFECT", "UNSUPPORTED", "SET"],
    schedule: ["SCHEDULE", "UNSUPPORTED", "SET"],
    unknown: ["UNKNOWN", "UNKNOWN", "UNKNOWN"],
  };
  const [intent_L1, intent_L2, intent_L3] = intentMap[action.operation];
  return {
    id: `${action.target.toUpperCase().replaceAll("_", "").slice(0, 4)}_${operationLabel(action.operation)}`,
    intent_L1,
    intent_L2,
    intent_L3,
  };
}

export function boundsForOperation(
  operation: Operation,
): { min: number; max: number; label: string } | undefined {
  if (operation === "set_brightness") {
    return { min: 0, max: 100, label: "brightness" };
  }
  if (operation === "set_position") return { min: 0, max: 100, label: "position" };
  if (operation === "set_temperature") {
    return {
      min: CONFIG.airConditioner.minTemperatureC,
      max: CONFIG.airConditioner.maxTemperatureC,
      label: "temperatureC",
    };
  }
  if (operation === "set_fan_speed") {
    return { min: 0, max: 100, label: "fanSpeed" };
  }
  if (operation === "set_volume") {
    return { min: 0, max: 100, label: "volume" };
  }
  return undefined;
}
