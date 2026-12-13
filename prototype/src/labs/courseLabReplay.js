import { courseLabOf } from "./labCatalog.js";
import { MICRO_FIELDS } from "./datapathLab.js";

export const MAX_COURSE_LAB_ACTIONS = 600;
export const CPU_REPORT_ROWS = Object.freeze(["04", "05", "06", "07", "14", "15", "16"]);
export const CPU_REPORT_EXPLANATIONS = Object.freeze({
  microprogram: "微程序与微指令的概念",
  controllerParts: "微程序控制器的电路组成",
  controllerProcess: "微程序控制器的工作原理",
});
const controls = {
  "dsvlab-alu": ["swBus", "aluBus", "mr", "m", "cn", "sIndex"],
  "dsvlab-memory": ["swBus", "ce", "we", "ldar", "mr"],
};
const microKeys = new Set(MICRO_FIELDS.map(field => field.key));
const inRange = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

function normalAction(lab, action) {
  if (!action || typeof action !== "object" || Array.isArray(action)) return null;
  const { type, key, value, id, bit, name } = action;
  if (type === "power") return { type };
  if (type === "wire" && lab.wires.some(wire => wire.id === id)) return { type, id };
  if (type === "switch" && inRange(bit, 7)) return { type, bit };
  if (type === "switches" && inRange(value, 255)) return { type, value };
  if (controls[lab.id]) {
    if (type === "control" && controls[lab.id].includes(key) && inRange(value, key === "sIndex" ? 15 : 1)) {
      return { type, key, value };
    }
    if (type === "pulse" && (name === "P1" || name === "P2")) return { type, name };
  }
  if (lab.id === "dsvlab-datapath" && type === "micro" && microKeys.has(key) && inRange(value, 1)) return { type, key, value };
  if (lab.id === "dsvlab-cpu" && type === "ir" && inRange(value, 3)) return { type, value };
  if (lab.id === "dsvlab-cpu" && type === "clr" && inRange(value, 1)) return { type, value };
  if ((lab.id === "dsvlab-datapath" || lab.id === "dsvlab-cpu") && type === "start") return { type };
  return null;
}

export function replayCourseLab(labId, input) {
  const lab = courseLabOf(labId);
  if (!lab || !Array.isArray(input) || input.length > MAX_COURSE_LAB_ACTIONS) {
    throw Object.assign(new Error("实验编号或操作记录无效。"), { status: 400 });
  }
  let state = lab.createInitial();
  const history = [];
  const actions = input.map((item, index) => {
    const action = normalAction(lab, item);
    if (!action) throw Object.assign(new Error(`第 ${index + 1} 步操作无效。`), { status: 400 });
    const wasConnected = action.type === "wire" && state.wired.includes(action.id);
    const step = lab.applyAction(state, action);
    state = step.state;
    if (action.type === "wire") {
      const wire = lab.wires.find(item => item.id === action.id);
      history.push(`${wasConnected ? "拆除" : "连接"} ${wire.from} → ${wire.to}`);
    } else {
      history.push(step.feedback?.message ?? action.type);
    }
    return action;
  });
  return { lab, actions, state, history };
}
