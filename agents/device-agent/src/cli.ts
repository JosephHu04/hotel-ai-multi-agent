import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import {
  createConfiguredPlanner,
  createHotelControlAgent,
  InMemoryDeviceController,
} from "./agent/index.js";

const roomId = process.env.DEFAULT_ROOM_ID ?? "1208";
const sessionId = `cli-${Date.now()}`;
const quiet = process.argv.includes("--quiet");
const devices = new InMemoryDeviceController(roomId);
const selection = createConfiguredPlanner();
const agent = createHotelControlAgent(devices, {
  planner: selection.planner,
  description: selection.description,
});
const readline = createInterface({ input, output });

console.log(`Hotel Device Control Agent (${selection.description})`);
console.log(`Room ${roomId}. Commands: states, reset, exit`);

try {
  while (true) {
    let transcript: string;
    try {
      transcript = (await readline.question("> ")).trim();
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ERR_USE_AFTER_CLOSE") {
        break;
      }
      throw error;
    }
    if (!transcript) continue;
    if (transcript.toLowerCase() === "exit") break;
    if (transcript.toLowerCase() === "states") {
      console.dir(await devices.listStates(roomId), { depth: null });
      continue;
    }
    if (transcript.toLowerCase() === "reset") {
      await devices.reset(roomId);
      console.log("Device state reset.");
      continue;
    }

    const result = await agent.invoke({
      sessionId,
      roomId,
      transcript,
      utteranceId: `cli-${Date.now()}`,
    });
    console.log(result.responseText);
    if (!quiet) {
      console.log("standardOutput:");
      console.dir(result.standardOutput, { depth: null });
      console.log("decision_trace:");
      console.dir(result.standardOutput.decision_trace, { depth: null });
    }
  }
} finally {
  readline.close();
}
