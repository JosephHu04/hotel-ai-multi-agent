import { TARGET_DISPLAY, displayActionTarget } from "./domain.js";
import type {
  ExecutionResult,
  Language,
  ValidationEvaluation,
} from "./types.js";

const SCENE_NAME_ZH: Record<string, string> = {
  sleep: "睡眠", wake: "起床", reading: "阅读", movie: "观影",
  soft: "柔和", warm: "温馨", ambience: "氛围", relax: "放松",
  night: "夜灯", bright: "明亮", arrive: "入住", leave: "离开",
  winter: "冬日", summer: "夏日",
};

const AC_MODE_ZH: Record<string, string> = {
  cool: "制冷", heat: "制热", dry: "除湿", fan: "送风", auto: "自动",
};

function nonBlank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function understandingUnavailableReply(language: Language): string {
  return language === "zh"
    ? "抱歉，智能管家的理解服务暂时不可用，请稍后再试。"
    : "Sorry, the assistant's understanding service is temporarily unavailable. Please try again later.";
}

function deviceFailureReply(language: Language): string {
  return language === "zh"
    ? "抱歉，设备暂时没有响应，请稍后再试。"
    : "Sorry, the device is not responding right now. Please try again later.";
}

function targetDisplay(target: string, language: Language): string {
  const key = target as keyof typeof TARGET_DISPLAY;
  return language === "en" ? TARGET_DISPLAY[key]?.en ?? target : TARGET_DISPLAY[key]?.zh ?? target;
}

function lightBrightness(result: ExecutionResult): number {
  const action = result.action;
  const attrs = result.state?.attributes ?? {};
  if (
    action.target === "light" &&
    action.location &&
    action.location !== "all" &&
    attrs.locations &&
    typeof attrs.locations === "object"
  ) {
    const locations = attrs.locations as Record<string, { brightness?: unknown }>;
    const brightness = locations[action.location]?.brightness;
    if (brightness !== undefined) return Number(brightness);
  }
  return Number(attrs.brightness ?? action.value ?? 0);
}

function alreadyInStateReply(
  result: ExecutionResult,
  language: Language,
): string {
  const action = result.action;
  const target = displayActionTarget(action, language);
  const zh = language === "zh";

  switch (action.operation) {
    case "turn_on":
      return zh
        ? `${target}已经打开，无需重复操作。`
        : `The ${target} is already on.`;
    case "turn_off":
      return zh
        ? `${target}已经关闭，无需重复操作。`
        : `The ${target} is already off.`;
    default:
      return zh
        ? `${target}已处于目标状态，无需重复操作。`
        : `The ${target} is already in the desired state.`;
  }
}

function singleExecuteReply(
  result: ExecutionResult,
  reasonCode: string | undefined,
  language: Language,
): string {
  const action = result.action;
  const attrs = result.state?.attributes ?? {};
  const zh = language === "zh";

  switch (action.operation) {
    case "turn_on": {
      if (action.target === "dnd_indicator") return zh ? "好的，已开启请勿打扰。" : "Done. Do not disturb is on.";
      if (action.target === "mur_indicator") return zh ? "好的，已开启请即打扫。" : "Done. Make up room is on.";
      return zh ? `好的，已为您打开${displayActionTarget(action, language)}。` : `Done. The ${displayActionTarget(action, language)} is on.`;
    }
    case "turn_off": {
      if (action.target === "dnd_indicator") return zh ? "好的，已关闭请勿打扰。" : "Done. Do not disturb is off.";
      if (action.target === "mur_indicator") return zh ? "好的，已关闭请即打扫。" : "Done. Make up room is off.";
      return zh ? `好的，已为您关闭${displayActionTarget(action, language)}。` : `Done. The ${displayActionTarget(action, language)} is off.`;
    }
    case "set_brightness":
    case "adjust_brightness": {
      const v = lightBrightness(result);
      const target = displayActionTarget(action, language);
      return zh ? `好的，已将${target}调到${v}%。` : `Done. The ${target} is set to ${v}%.`;
    }
    case "set_position": {
      const p = Number(attrs.position ?? action.value ?? 0);
      if (zh) {
        if (p === 0) return "好的，窗帘已关闭。";
        if (p === 50) return "好的，窗帘已拉到一半。";
        if (p === 100) return "好的，窗帘已打开。";
        return `好的，窗帘已拉到${p}%。`;
      }
      if (p === 0) return "Done. The curtain is closed.";
      if (p === 50) return "Done. The curtain is half-open.";
      if (p === 100) return "Done. The curtain is open.";
      return `Done. The curtain is set to ${p}%.`;
    }
    case "set_temperature":
    case "adjust_temperature": {
      const temp = Number(attrs.temperatureC ?? action.value ?? 24);
      let reply = zh ? `好的，空调已调到${temp}°C。` : `Done. The air conditioner is set to ${temp}°C.`;
      if (reasonCode === "out_of_range_clamped") {
        reply += zh ? "已按可设置范围处理。" : " The value has been adjusted to the available range.";
      }
      return reply;
    }
    case "set_fan_speed":
    case "adjust_fan_speed": {
      const speed = Number(attrs.fanSpeed ?? action.value ?? 0);
      return zh ? `好的，空调风速已调到${speed}%。` : `Done. The fan speed is set to ${speed}%.`;
    }
    case "set_mode": {
      const mode = String(attrs.mode ?? action.mode ?? "auto");
      const modeName = zh ? AC_MODE_ZH[mode] ?? mode : mode;
      return zh ? `好的，空调已切换到${modeName}模式。` : `Done. The air conditioner is now in ${modeName} mode.`;
    }
    case "set_volume":
    case "adjust_volume": {
      const vol = Number(attrs.volume ?? action.value ?? 0);
      return zh ? `好的，音箱音量已调到${vol}。` : `Done. The speaker volume is set to ${vol}.`;
    }
    case "execute_scene": {
      const sceneKey = action.scene ?? "";
      const sceneName = zh ? SCENE_NAME_ZH[sceneKey] ?? sceneKey : sceneKey;
      return zh ? `好的，已为您开启${sceneName}模式。` : `Done. The ${sceneName} scene is on.`;
    }
    case "exit_scene": {
      return zh ? "好的，已退出场景模式。" : "Done. The scene mode is off.";
    }
    default:
      return zh ? "好的，已完成。" : "Done.";
  }
}

export function buildResponseText(
  evaluation: ValidationEvaluation,
  executionResults: ExecutionResult[],
  language: Language,
): string {
  const candidates = evaluation.standardOutput.reply_candidates;

  if (evaluation.resultType === "answer") {
    return nonBlank(candidates?.answer) ?? understandingUnavailableReply(language);
  }

  if (evaluation.resultType === "need_clarify") {
    const clarify = nonBlank(candidates?.clarify);
    if (clarify) return clarify;

    const slot = evaluation.standardOutput.clarify_slot;
    if (language === "en") {
      if (slot === "curtain_position") return "Would you like the curtain open, closed, or halfway?";
      if (slot === "temperature_or_mode") return "What temperature or mode would you like?";
      return "Which device would you like to control and what would you like to do?";
    }
    if (slot === "curtain_position") return "请问您想打开窗帘、关闭窗帘，还是调到一半？";
    if (slot === "temperature_or_mode") return "请问您想调到多少度，或切换到什么模式？";
    return "请问您想控制哪个设备，做什么操作？";
  }

  if (evaluation.resultType === "partial") {
    // Build three-segment response: success + clarify + reject
    const segments: string[] = [];
    const zh = language === "zh";

    // 1) Success confirmations (singleExecuteReply already includes "好的，")
    if (executionResults.length > 0) {
      const confirmations = executionResults
        .filter((r) => r.success)
        .map((r) => singleExecuteReply(r, undefined, language));
      if (confirmations.length > 0) {
        segments.push(confirmations.join("，"));
      }
      const failed = executionResults.filter((r) => !r.success);
      if (failed.length > 0) {
        segments.push(deviceFailureReply(language));
      }
    }

    // 2) Clarify questions from clarifyActions
    const clarifyText = nonBlank(candidates?.clarify);
    if (clarifyText) {
      segments.push(clarifyText);
    } else if (evaluation.clarifyActions.length > 0) {
      const slot = evaluation.standardOutput.clarify_slot;
      const ask = zh
        ? "请问您想怎么设置？"
        : "What would you like to do?";
      segments.push(ask);
    }

    // 3) Rejection reasons
    for (const rejected of evaluation.rejectedActions) {
      const target = rejected.action.target;
      if (rejected.reasonCode === "capability_unsupported") {
        segments.push(zh ? "当前房间不支持该操作。" : "This operation is not supported in this room.");
      } else if (rejected.reasonCode === "out_of_scope") {
        segments.push(zh ? "抱歉，该操作超出当前支持范围。" : "Sorry, this operation is out of scope.");
      } else {
        segments.push(zh ? "抱歉，无法完成该操作。" : "Sorry, I cannot complete this operation.");
      }
    }

    return segments.join("") || (zh ? "好的，已完成。" : "Done.");
  }

  if (evaluation.resultType === "reject") {
    const reasonCode = evaluation.standardOutput.reason_code ?? evaluation.reasonCode;
    const action = evaluation.standardOutput.actions[0];

    if (reasonCode === "low_confidence") {
      return language === "zh"
        ? "我没理解清楚，请再说一遍要控制的设备和操作。"
        : "I didn't quite understand. Please tell me which device to control and what to do.";
    }
    if (reasonCode === "out_of_scope") {
      const target = action?.target;
      if (target === "unknown" || !target) {
        return language === "zh"
          ? "抱歉，当前房间不支持这个设备。"
          : "Sorry, this device is not supported in this room.";
      }
      return language === "zh"
        ? "抱歉，当前房间不支持这个操作。"
        : "Sorry, this operation is not supported in this room.";
    }
    if (reasonCode === "invalid_enum") {
      if (action?.target === "scene" || action?.operation === "execute_scene") {
        const sceneKey = action?.params?.scene as string ?? "";
        if (language === "zh") {
          return sceneKey
            ? `抱歉，当前不支持"${SCENE_NAME_ZH[sceneKey as string] ?? sceneKey}"场景模式。`
            : "抱歉，当前不支持这个场景模式。";
        }
        return sceneKey
          ? `Sorry, the "${sceneKey}" scene is not supported.`
          : "Sorry, this scene is not supported.";
      }
      return language === "zh"
        ? "抱歉，当前无法执行这个操作。"
        : "Sorry, I cannot perform this operation.";
    }
    if (reasonCode === "intent_conflict") {
      return language === "zh"
        ? "抱歉，这个指令里包含互相冲突的设置，请换一种说法试试。"
        : "Sorry, this request contains conflicting settings. Please try phrasing it differently.";
    }
    if (reasonCode === "capability_unsupported") {
      const target = action?.target;
      const operation = action?.operation;
      if (target === "light" && (operation === "set_color" || operation === "set_light_effect")) {
        return language === "zh"
          ? "抱歉，当前灯不支持调节颜色或灯效。"
          : "Sorry, this light does not support color or effect adjustment.";
      }
      if (target === "scene" || operation === "execute_scene") {
        if (language === "zh") return "抱歉，当前不支持这个场景模式。可以使用观影、睡眠、起床等场景。";
        return "Sorry, this scene is not supported. You can use scenes like movie, sleep, or wake.";
      }
      return language === "zh"
        ? "抱歉，当前房间不支持这个操作。"
        : "Sorry, this operation is not supported in this room.";
    }
    if (reasonCode === "entity_not_found") {
      return language === "zh"
        ? "抱歉，没有找到这个设备。"
        : "Sorry, device not found.";
    }
    if (reasonCode === "device_unavailable") {
      return language === "zh"
        ? "抱歉，该设备暂时没有响应，请稍后再试。"
        : "Sorry, the device is not responding. Please try again later.";
    }

    return language === "zh"
      ? "抱歉，当前无法完成这个操作。"
      : "Sorry, I cannot complete this operation.";
  }

  const failed = executionResults.filter((r) => !r.success);
  if (failed.length > 0) {
    if (failed.length === executionResults.length) {
      return deviceFailureReply(language);
    }
    const failedNames = failed.map((r) => displayActionTarget(r.action, language)).join("、");
    return language === "zh"
      ? `部分操作完成，但${failedNames}暂时没有响应。`
      : `Some operations completed, but ${failedNames} ${failed.length > 1 ? "are" : "is"} not responding.`;
  }

  if (executionResults.length === 1) {
    const result = executionResults[0]!;
    if (result.code === "ALREADY_IN_STATE" || result.code === "DUPLICATE_IGNORED") {
      return alreadyInStateReply(result, language);
    }
    const reasonCode = evaluation.standardOutput.reason_code ?? evaluation.reasonCode;
    return singleExecuteReply(result, reasonCode, language);
  }

  if (executionResults.length > 1) {
    return language === "zh"
      ? `好的，已完成${executionResults.length}项客房设置。`
      : `Done. ${executionResults.length} room settings completed.`;
  }

  return language === "zh" ? "好的，已完成。" : "Done.";
}
