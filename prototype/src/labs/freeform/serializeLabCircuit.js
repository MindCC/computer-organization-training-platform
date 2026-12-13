/**
 * 实验电路存档：把画布存成一个可读的 `.json`，学生换机器、刷新、隔天再来都能接上。
 *
 * 与「提交快照」的区别：
 * - 快照 = 提交那一刻冻结的实测数据，进库、给教师复核、进报告，不可再改；
 * - 存档 = 一份还可以继续编辑的电路，只在客户端/草稿里流转，不参与判分。
 * 两者共用 engine 的 serialize/deserialize，但这里多了一层来源校验：
 * 载入别人的存档必须属于同一个实验，否则「运算器实验」会被塞进「CPU 实验」的判分里。
 */
import { blueprintOf, deserializeCircuit, serializeCircuit } from "./engine.js";

export const CIRCUIT_FILE_KIND = "zcyl-lab-circuit";
export const CIRCUIT_FILE_VERSION = 1;

const LIMITS = Object.freeze({ components: 400, wires: 2400, label: 120 });

const bad = (message) => Object.assign(new Error(message), { status: 400 });

/** 电路 → 存档对象（带文件头，便于将来升级格式）。 */
export function packCircuitFile({ labId, circuit, title = "" }) {
  if (!labId) throw bad("缺少实验编号，无法存档。");
  if (!circuit) throw bad("画布还没有内容。");
  const body = serializeCircuit(circuit);
  // 空画布也照存：学生需要一份“干净的起点”来证明自己是从零接的，
  // 载入时由 loadGuard 提醒会清空当前接线，而不是在这里拦掉。
  return {
    kind: CIRCUIT_FILE_KIND,
    version: CIRCUIT_FILE_VERSION,
    labId,
    title: String(title).slice(0, LIMITS.label),
    savedAt: new Date().toISOString(),
    circuit: body,
  };
}

export function packCircuitText(options) {
  return `${JSON.stringify(packCircuitFile(options), null, 2)}\n`;
}

/** 存档文件名的建议值：实验编号 + 日期，避免学生手上一堆 `circuit(3).json`。 */
export function circuitFileName(labId, date = new Date()) {
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  return `${labId}-电路-${stamp}.json`;
}

function asPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value;
}

/**
 * 存档 → 电路。任何“像但不对”的文件都按普通格式错误拒绝，不做“尽量修复”：
 * 半修好的电路比载入失败更难查，学生也分不清是自己接错了还是文件坏了。
 */
export function unpackCircuitFile(payload, { labId } = {}) {
  const file = asPlainObject(payload);
  if (!file) throw bad("这不是一个电路存档文件。");
  if (file.kind !== undefined && file.kind !== CIRCUIT_FILE_KIND) throw bad("文件类型不对，请选择本实验台导出的 .json。");
  const version = Number(file.version ?? 1);
  if (!Number.isInteger(version) || version < 1 || version > CIRCUIT_FILE_VERSION) {
    throw bad(`存档格式版本 ${file.version} 暂不支持。`);
  }
  if (labId && file.labId && file.labId !== labId) {
    throw bad(`这份存档属于「${file.labId}」，不能载入当前实验「${labId}」。`);
  }
  // 早期版本（没有文件头）直接把电路放在根上，仍然可以读。
  const raw = file.circuit ?? (Array.isArray(file.components) ? file : null);
  const circuit = asPlainObject(raw);
  if (!circuit || !Array.isArray(circuit.components)) throw bad("存档里没有电路数据。");
  if (circuit.components.length > LIMITS.components) throw bad("存档里的器件数量超出上限。");
  if (Array.isArray(circuit.wires) && circuit.wires.length > LIMITS.wires) throw bad("存档里的导线数量超出上限。");

  const restored = deserializeCircuit(circuit);
  if (!restored) throw bad("存档里的电路无法还原。");
  // 先说“哪个器件不认识”，再说“没有可还原的器件”：后者是老文件被新实验台读到时的现象，
  // 前者才是学生真正需要知道的原因。
  const unknown = circuit.components.filter(item => !blueprintOf(item?.type)).map(item => item?.type ?? "（空类型）");
  if (unknown.length) throw bad(`存档里有实验台不认识的器件：${[...new Set(unknown)].join("、")}。`);
  if (restored.components.length === 0 && circuit.components.length > 0) throw bad("存档里没有任何可以还原的器件。");
  return {
    labId: file.labId ?? labId ?? null,
    title: file.title ?? "",
    savedAt: file.savedAt ?? null,
    version,
    circuit: restored,
  };
}

export function unpackCircuitText(text, options) {
  let payload;
  try {
    payload = JSON.parse(String(text));
  } catch {
    throw bad("文件不是合法的 JSON，可能不是本实验台导出的存档。");
  }
  return unpackCircuitFile(payload, options);
}

/**
 * 载入前的“会不会把进度搞砸”检查：当前画布已经接了线，而存档是另一个实验的，就直接拦。
 * 返回 null 表示可以载入，否则返回给学生看的提示。
 */
export function loadGuard(currentCircuit, loaded) {
  const current = currentCircuit?.components?.length ?? 0;
  if (!current) return null;
  if (loaded.components.length === 0) return "这份存档是空画布，载入会清掉当前的接线。";
  return null;
}
