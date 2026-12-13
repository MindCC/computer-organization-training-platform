/**
 * 从旧版 DS-VLAB 实验台重新生成自由接线实验台的器件引脚表。
 *
 * 用法：
 *   node scripts/extract-dsvlab-devices.mjs "D:/path/to/dsvlab1.2/dsvlab1.2"
 *
 * 只抽取“接口事实”（器件名、外形尺寸、引脚名、引脚位置、引脚电气角色），
 * 电气行为在 src/labs/freeform/engine.js 里重新实现，不搬运旧代码。
 * 旧平台为 GPL v3（作者：湘南学院 张雯雰），此处仅沿用其引脚布局以便与讲义一致。
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.argv[2] ?? "D:/workspace/zcyl_training/计算机组成原理实验(1)/dsvlab1.2/dsvlab1.2";
const componentDir = path.join(root, "js", "component");
const target = "src/labs/freeform/devices.js";

const BEHAVIOR = {
  Compo74LS181: "alu181", Compo74LS273: "register273", Compo74LS245: "transceiver245",
  Compo74LS374: "register374", Compo74LS175: "ff175", Compo74LS174: "ff174",
  Compo74LS163: "counter163", Compo74LS139: "decoder139",
  CompoRAM6116: "ram6116", CompoEPROM2716C3: "eprom2716", CompoEPROM2716C4: "eprom2716",
  CompoSequeTimer: "sequeTimer", CompoBUS: "bus16",
  CompoSwitch: "switch", CompoLed: "led", CompoSinglePulse: "pulse", CompoContinuousPulse: "clock",
  CompoANDgate: "and", CompoORgate: "or", CompoNOTgate: "not", CompoNANDgate: "nand",
  CompoXORgate: "xor", CompoTriplegate: "tri",
};
const ROLE = { 0: "in", 10: "in", 1: "out", 2: "gnd", 3: "vcc", 4: "nc", 11: "io" };
/** 基本元件放大一点，鼠标点得准。 */
const ENLARGE = { CompoSwitch: [26, 46], CompoLed: [26, 36], CompoSinglePulse: [26, 46], CompoContinuousPulse: [26, 46] };

const raw = {};
for (const file of fs.readdirSync(componentDir).filter((name) => name.endsWith(".js"))) {
  const source = fs.readFileSync(path.join(componentDir, file), "utf8");
  const sandbox = { window: {}, $: () => ({ append() {} }), jQuery: () => ({}), console };
  sandbox.globalThis = sandbox;
  try {
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { timeout: 3000 });
  } catch (error) {
    console.warn("跳过", file, error.message.slice(0, 60));
    continue;
  }
  for (const key of new Set([...Object.keys(sandbox), ...Object.keys(sandbox.window)])) {
    if (!key.startsWith("Compo")) continue;
    const Ctor = sandbox[key] ?? sandbox.window[key];
    if (typeof Ctor !== "function") continue;
    try {
      const instance = new Ctor();
      raw[key] = {
        name: instance.name,
        w: instance.width,
        h: instance.height,
        pad: instance.paddingLR,
        pinName: instance.pinName,
        pinPos: instance.pinPosition,
        pinFn: instance.pinFunction,
      };
    } catch (error) {
      console.warn("实例化失败", key, error.message.slice(0, 50));
    }
  }
}

const flat = (list) => list.map((value) => (Array.isArray(value) ? value[0] : value));
const lines = [
  "// 器件引脚表：外形尺寸、引脚名、引脚位置与电气角色，与讲义/DS-VLAB 的芯片引脚图一致。",
  "// side=bottom 表示画在芯片下沿，top 表示上沿；at 为 0~1 的相对水平位置；role 为电气角色。",
  "// 本文件由 scripts/extract-dsvlab-devices.mjs 生成，不要手改。",
  "export const DEVICE_BLUEPRINTS = {",
];
let count = 0;
for (const [className, device] of Object.entries(raw)) {
  const behavior = BEHAVIOR[className];
  if (!behavior) continue;
  const [w, h] = ENLARGE[className] ?? [device.w, device.h];
  const functions = flat(device.pinFn);
  const pins = device.pinName.map((name, index) => {
    const position = device.pinPos[index] ?? [0, 0];
    return {
      name,
      side: position[1] === 1 ? "bottom" : "top",
      at: Math.round(position[0] * 10000) / 10000,
      role: ROLE[functions[index]] ?? "nc",
    };
  });
  lines.push(`  ${JSON.stringify(className.replace(/^Compo/, ""))}: {`);
  lines.push(`    name: ${JSON.stringify(device.name)}, w: ${w}, h: ${h}, pad: ${device.pad}, behavior: ${JSON.stringify(behavior)},`);
  lines.push("    pins: [");
  lines.push(pins.map((pin) => `      ${JSON.stringify(pin)}`).join(",\n"));
  lines.push("    ],");
  lines.push("  },");
  count += 1;
}
lines.push("};");
lines.push("export function blueprintOf(key) { return DEVICE_BLUEPRINTS[key] ?? null; }");
lines.push("");

fs.writeFileSync(target, lines.join("\n"));
console.log(`已生成 ${target}：${count} 种器件`);
