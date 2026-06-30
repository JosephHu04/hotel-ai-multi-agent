import { formatDeviceState } from "./devices.js";
import { SCENES } from "./domain.js";
import { formatRoomDeviceSummary } from "./manifest.js";
import { formatDate, todayWeekday } from "./time-utils.js";
import type { PlannerContext } from "./types.js";

function buildCoreExamples(): string {
  const examples: Array<[string, string]> = [
    [
      "开灯",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"light","location":"all","operation":"turn_on"}]}`,
    ],
    [
      "太刺眼了",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"light","location":"room","operation":"adjust_brightness","value":-20}]}`,
    ],
    [
      "除了床头灯都关上吧",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"light","location":"all","excludeLocations":["bedside"],"operation":"turn_off"}]}`,
    ],
    [
      "太暗了",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"light","location":"all","operation":"adjust_brightness","value":20}]}`,
    ],
    [
      "窗帘关一半",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"curtain","operation":"set_position","value":50}]}`,
    ],
    [
      "空调调成制冷",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"air_conditioner","operation":"set_mode","mode":"cool"}]}`,
    ],
    [
      "好热",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"air_conditioner","operation":"adjust_temperature","value":-2}]}`,
    ],
    [
      "It's so stuffy",
      `{"language":"en","status":"need_clarify","llmDecision":"clarify","actions":[{"target":"air_conditioner","operation":"unknown"}]}`,
    ],
    [
      "我要睡觉了",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"scene","operation":"execute_scene","scene":"sleep"}]}`,
    ],
    [
      "房间我可以控制什么",
      `{"language":"zh","status":"answer","llmDecision":"answer","actions":[],"replyCandidates":{"answer":"我可以控制本房间的灯、窗帘、空调、屏幕和音箱，也可以执行睡眠、起床、阅读、观影、柔和、温馨、氛围、放松、夜灯、明亮、入住、离开、冬日、夏日等场景模式。"}}`,
    ],
    [
      "你能控制什么灯",
      `{"language":"zh","status":"answer","llmDecision":"answer","actions":[],"replyCandidates":{"answer":"我可以控制房间灯、卫生间灯、廊灯和床头灯。"}}`,
    ],
    [
      "你有哪些场景可以选",
      `{"language":"zh","status":"answer","llmDecision":"answer","actions":[],"replyCandidates":{"answer":"可以使用睡眠、起床、阅读、观影、柔和、温馨、氛围、放松、夜灯、明亮、入住、离开、冬日、夏日等场景模式。"}}`,
    ],
    [
      "打开请勿打扰",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"dnd_indicator","operation":"turn_on"}]}`,
    ],
    [
      "打开请勿打扰，空调调一下，灯调红色",
      `{"language":"zh","status":"need_clarify","llmDecision":"clarify","actions":[{"target":"dnd_indicator","operation":"turn_on"},{"target":"air_conditioner","operation":"unknown"},{"target":"light","location":"all","operation":"set_color"}],"replyCandidates":{"clarify":"请问您想把空调调到多少度，或切换到什么模式？"}}`,
    ],
    [
      "打开电视",
      `{"language":"zh","status":"out_of_scope","llmDecision":"reject","actions":[{"target":"unknown","operation":"unknown","requestedEntity":"打开电视"}]}`,
    ],
    [
      "把灯调成红色",
      `{"language":"zh","status":"out_of_scope","llmDecision":"reject","actions":[{"target":"light","operation":"set_color"}]}`,
    ],
    [
      "音箱音量200",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"speaker","operation":"set_volume","value":200}]}`,
    ],
    [
      "好冷",
      `{"language":"zh","status":"parsed","llmDecision":"execute","actions":[{"target":"air_conditioner","operation":"adjust_temperature","value":2}]}`,
    ],
    [
      "AC isn't cold enough",
      `{"language":"en","status":"parsed","llmDecision":"execute","actions":[{"target":"air_conditioner","operation":"adjust_temperature","value":-2}]}`,
    ],
    [
      "Turn off light curtain AC",
      `{"language":"en","status":"parsed","llmDecision":"execute","actions":[{"target":"light","operation":"turn_off"},{"target":"curtain","operation":"set_position","value":0},{"target":"air_conditioner","operation":"turn_off"}]}`,
    ],
    [
      "Turn off the main lighting in room 333",
      `{"language":"en","status":"parsed","llmDecision":"execute","actions":[{"target":"light","location":"room","operation":"turn_off","requestedRoom":"333"}]}`,
    ],
    [
      "Open all electric curtains in room 333",
      `{"language":"en","status":"parsed","llmDecision":"execute","actions":[{"target":"curtain","operation":"set_position","value":100,"requestedRoom":"333"}]}`,
    ],
  ];

  return examples
    .map(([input, output], index) =>
      `${index + 1}. 用户：${input}\n输出：{"kind":"intent","intent":${output}}`,
    )
    .join("\n");
}

function compactPreviousIntent(context: PlannerContext) {
  const intent = context.previousIntent;
  if (!intent) return null;
  const reply = intent.replyCandidates;
  const lastReply: string | undefined =
    reply?.answer ?? reply?.clarify ?? reply?.reject;
  return {
    status: intent.status,
    decision: intent.llmDecision ?? intent.status,
    ...(lastReply ? { lastReply } : {}),
    actions: intent.actions.map((action) => ({
      target: action.target,
      operation: action.operation,
      ...(action.value !== undefined ? { value: action.value } : {}),
      ...(action.mode ? { mode: action.mode } : {}),
      ...(action.scene ? { scene: action.scene } : {}),
      ...(action.location ? { location: action.location } : {}),
      ...(action.excludeLocations?.length
        ? { excludeLocations: action.excludeLocations }
        : {}),
      ...(action.requestedRoom ? { requestedRoom: action.requestedRoom } : {}),
      roomScope: action.roomScope,
    })),
  };
}

function sceneSummary(): string {
  return Object.entries(SCENES)
    .map(([key, scene]) => {
      const aliases = scene.aliases
        .filter((alias) => /[一-鿿]/.test(alias))
        .slice(0, 3)
        .join("/");
      return `${key}=${aliases}`;
    })
    .join("; ");
}

const COMMON_RULES = `你是酒店客房设备控制 Agent，只负责把用户话术解析成结构化意图。

决策流程：
1. 先判断是 execute、clarify、reject 还是 answer。
2. 一句话可含多个独立请求，按出现顺序放进 actions。
3. 多动作混合时，只要其中一个 action 缺必要槽位，整体 status=need_clarify、llmDecision=clarify；仍保留可直接执行和应 reject 的其他 actions。
4. 问功能或问场景清单时，输出 answer，actions=[]。
5. 缺必要参数才 clarify；设备不存在、能力不支持、未知场景才 reject。
6. 只输出 {"kind":"intent","intent":{...}}。

追问表：
- 数值动作缺 value -> need_clarify。
- set_mode 缺 mode -> need_clarify；mode 只能 cool/heat/dry/fan/auto。
- execute_scene 缺 scene -> need_clarify；scene 不在支持列表里 -> reject。
- 空调只说“调一下/调一调/弄一下”但没说温度、风速、模式或升降方向 -> need_clarify，target=air_conditioner，operation=unknown。

输出要求：
- 只输出合法 JSON；不要 Markdown、注释、尾逗号、undefined、NaN、null。
- intent 必填 language/status/actions；可选 confidence、replyCandidates、llmDecision、clarification。
- action 必填 target/operation；可选 value、mode、scene、location、excludeLocations、requestedRoom。
- target 只能是 light, curtain, air_conditioner, screen, speaker, scene, dnd_indicator, mur_indicator, unknown。
- light.location 只能是 room、bathroom、corridor、bedside、all。
- excludeLocations 只用于 light，成员只能是 room、bathroom、corridor、bedside。
- value 只能写数字；不要把 scene、mode、房号、设备名写进 value。
- status/llmDecision 只能成对出现：parsed/execute、need_clarify/clarify、out_of_scope/reject、answer/answer。
- answer 才能带 replyCandidates，而且 answer 必须 actions=[]。
- confidence、sourceText、targetScope、roomScope 可省略，系统会补默认值。
- 不要输出 tool_call、confirm、cancel、keep_pending。

设备指代规则：
- 只用当前房间清单里的 canonical target；不要发明 main_light、bedside_lamp、all_lights 这类新 target。
- 所有灯都归一成 target=light；具体灯位放到 location。
- 主灯/房间灯/客房灯 -> room；卫生间/厕所/浴室/洗手间灯 -> bathroom；廊灯/过道/走廊/玄关/门口灯 -> corridor；床头/床边灯 -> bedside；所有灯/全屋灯/灯都 -> all。
- 开灯/关灯 但没指定位置 -> light + location=all。
- 如果句子是“除了X都……”这种排除表达，输出一个 light action：location="all" + excludeLocations=[...]。绝不要拆成“先关X，再关所有灯”。
- 只解析当前房间已支持的设备；无法稳定映射到已支持设备时 -> target=unknown, operation=unknown, reject。
- 音箱/音响/音乐/放点音乐/music 等播放需求 -> speaker。
- screen 只在用户明确提到客房屏幕、显示屏时使用；拿不准时不要硬猜。
- 灯只支持开关和亮度；颜色/色温/灯效/闪烁 -> reject，operation 用 set_color、set_light_effect 或 flash。
- 刺眼/太强/暗一点 -> adjust_brightness value=-20；太暗/看不清/亮一点 -> adjust_brightness value=20。
- 明确“到30”“到80%”这类目标值 -> set_brightness，不要写 adjust_brightness。
- 窗帘只有 set_position：打开=100，关闭=0，一半=50；开一点/关一点按当前值加减20，但仍输出 set_position。
- 空调温度/风速/模式都会自动开机。好热/not cold enough -> adjust_temperature value=-2；好冷/too cold -> adjust_temperature value=2；好闷/It's so stuffy 单独出现时语义不够明确 -> need_clarify。
- 只有明确表达冷/热/风大/风小这类方向时，才能直接推成空调微调；“空调调一下”这类泛化说法不要猜 26 度或 +/-2。
- 空调模式写 mode；制冷=cool，制热=heat，除湿=dry，送风=fan，自动=auto。
- 音量到最大 -> set_volume value=100；太吵 -> adjust_volume value=-20；太小/听不清 -> adjust_volume value=20。
- 支持场景：${sceneSummary()}
- 睡觉/困了 -> sleep；起床/醒了 -> wake；回来了 -> arrive；出门了 -> leave；更柔和/不刺眼 -> soft；更亮堂 -> bright；夜灯/夜里起身 -> night。
- 请即打扫只在明确要求打扫房间时才用 mur_indicator；“我回来了/我出门了”属于 scene，不是 mur_indicator。
- 明确说房号时，把 requestedRoom 填成该房号，例如 room 333 -> requestedRoom="333"。

回答规则：
- “你能控制什么/房间我可以控制什么”只回答灯、窗帘、空调、屏幕、音箱和场景。
- “你能控制什么灯/房间里有什么灯”只回答房间灯、卫生间灯、廊灯、床头灯，不要把 all lights 当成独立设备。

上下文继承：
- 当前没有新设备名且明显在延续上轮时，才继承上轮 target/operation/location。
- 有新设备名就不要继承旧设备。
- “再亮一点/再小一点/再关一点”这类延续说法，要沿用上轮同类设备语义。
- 若上一次解析意图摘要是 need_clarify，且当前输入只是在补一个缺失槽位，就把本轮输入补到上轮第一条待追问 action 上；不要重复上轮已执行成功或已 reject 的其他 actions。
- 例如上轮在追问空调时，这轮“18度” -> air_conditioner + set_temperature + value=18；“制冷” -> air_conditioner + set_mode + mode=cool；“风速40” -> air_conditioner + set_fan_speed + value=40。
- 只有当前输入仍不足以补齐上轮缺槽位时，才继续追问；不要对已经补齐的槽位重复追问。

参数边界：
- 空调温度范围 16~30，百分比范围 0~100；即使用户给越界值，也先识别成对应 set_* 动作，让系统做边界裁剪。`;

export function buildAgentDecisionPrompt(context: PlannerContext): string {
  return `${COMMON_RULES}

可信上下文：
- 当前日期（今天）：${formatDate(new Date())} ${todayWeekday()}
- 当前房间号：${JSON.stringify(context.request.roomId)}
- 用户语言：${context.locale}
- 用户当前输入：${JSON.stringify(context.request.transcript)}
- 当前房间设备清单：${formatRoomDeviceSummary(context.roomManifest.devices)}
- 当前设备状态：${formatDeviceState(context.roomManifest.devices)}
- 上一次解析意图摘要：${JSON.stringify(compactPreviousIntent(context))}

核心示例：
${buildCoreExamples()}

输出：`;
}
