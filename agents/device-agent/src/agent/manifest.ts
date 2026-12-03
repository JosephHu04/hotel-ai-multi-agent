import {
  TARGET_ALIASES,
  displayTarget,
} from "./domain.js";
import type { DeviceController, RoomDeviceManifest, RoomManifest } from "./types.js";

export async function buildRoomManifest(
  devices: DeviceController,
  roomId: string,
): Promise<RoomManifest> {
  const states = await devices.listStates(roomId);
  return {
    roomId,
    devices: states.map((state) => ({
      target: state.target,
      deviceId: state.deviceId,
      displayName: displayTarget(state.target, "zh"),
      aliases: TARGET_ALIASES[state.target],
      online: state.online,
      capabilities: state.capabilities,
      state,
    })),
  };
}

/** Format room devices into a compact summary string for the LLM prompt */
export function formatRoomDeviceSummary(devices: RoomDeviceManifest[]): string {
  return devices
    .map((device) => {
      const status = device.online ? "" : "(离线)";
      if (device.target === "light") {
        return [
          `light ${device.displayName}${status}`,
          "支持这些灯位：room 房间灯/主灯/main light/main lighting，bathroom 卫生间灯/厕所灯/bathroom light，corridor 廊灯/过道灯/corridor light/hallway light，bedside 床头灯/bedside lamp，all/all lights（表示全屋灯范围，不是独立设备）",
        ].join(" ");
      }
      if (device.target === "curtain") {
        return `${device.target} ${device.displayName}${status} curtain/curtains/drapes/blinds/electric curtains`;
      }
      if (device.target === "dnd_indicator") {
        return `${device.target} ${device.displayName}${status} 仅在客人明确要求打开/关闭请勿打扰时使用；能力介绍不要单列。`;
      }
      if (device.target === "mur_indicator") {
        return `${device.target} ${device.displayName}${status} 仅在客人明确要求清扫服务时使用；能力介绍不要单列。`;
      }
      return `${device.target} ${device.displayName}${status}`;
    })
    .join("; ");
}
