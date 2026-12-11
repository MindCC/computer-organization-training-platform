import { blueprintOf } from "./devices.js";

/**
 * 讲义（多思）版式的器件坐标。
 * 目标：学生把讲义截图放在旁边，能按“哪个器件在哪一层”对上画布。
 * 坐标只需要行/列关系一致，不要求像素级相同；渲染时 fitView 会自动缩放。
 */
export const PHYSICAL_LAYOUT = Object.freeze({
  "dsvlab-alu": Object.freeze({
    // 行 1：数据灯 + ALU 输出三态门（讲义顶排）
    // 行 2：两片 181（左低右高，同层并排）
    // 行 3：DR1 / DR2
    // 行 4：数据开关三态门 + P1/P2 脉冲
    // 行 5：数据开关 SW7..SW0 + 控制开关 S3..S0/M/Cn
    LED7: [300, 40], LED6: [340, 40], LED5: [380, 40], LED4: [420, 40],
    LED3: [460, 40], LED2: [500, 40], LED1: [540, 40], LED0: [580, 40],
    LEDC: [660, 40],
    U245A: [300, 150],
    ALU1: [250, 280], ALU2: [560, 280],
    DR1: [250, 400], DR2: [560, 400],
    U245S: [300, 520],
    P1: [250, 480], P2: [560, 480],
    SWALU: [820, 220], SWSW: [820, 540], DIR: [900, 540], SWMR: [150, 540],
    SWS3: [740, 360], SWS2: [780, 360], SWS1: [820, 360], SWS0: [860, 360],
    SWM: [900, 360], SWC: [940, 360],
    SWD7: [300, 640], SWD6: [340, 640], SWD5: [380, 640], SWD4: [420, 640],
    SWD3: [460, 640], SWD2: [500, 640], SWD1: [540, 640], SWD0: [580, 640],
  }),
  "dsvlab-memory": Object.freeze({
    // 行 1：RAM6116（讲义上方）+ 数据灯
    // 行 2：AR（74LS273）
    // 行 3：74LS245 + 控制开关 + 地址灯
    RAM1: [430, 70],
    LED7: [300, 12], LED6: [340, 12], LED5: [380, 12], LED4: [420, 12],
    LED3: [460, 12], LED2: [500, 12], LED1: [540, 12], LED0: [580, 12],
    AR: [450, 170],
    U245: [430, 330],
    ALED7: [150, 120], ALED6: [150, 160], ALED5: [150, 200], ALED4: [150, 240],
    ALED3: [150, 280], ALED2: [150, 320], ALED1: [150, 360], ALED0: [150, 400],
    SWD7: [430, 440], SWD6: [464, 440], SWD5: [498, 440], SWD4: [532, 440],
    SWD3: [566, 440], SWD2: [600, 440], SWD1: [634, 440], SWD0: [668, 440],
    P1: [820, 310], P2: [820, 195],
    NWE: [700, 560], GWE: [780, 560], GAR: [1040, 250],
    SWLDAR: [1120, 250], SWCE: [780, 105], SWOE: [1120, 105], SWE: [860, 560], DIR: [1120, 430],
  }),
  "dsvlab-datapath": Object.freeze({
    // 行 1：数据灯 + ALU
    // 行 2：DR1 / DR2 / AR / RAM
    // 行 3：三态门与总线
    // 行 4：数据开关与节拍
    LED0: [300, 10], LED1: [342, 10], LED2: [384, 10], LED3: [426, 10],
    LED4: [468, 10], LED5: [510, 10], LED6: [552, 10], LED7: [594, 10],
    ALU_LO: [270, 80], ALU_HI: [270, 160],
    DR1: [40, 240], DR2: [40, 320], AR: [500, 240],
    U245A: [270, 280], U245B: [40, 410],
    RAM1: [500, 340],
    BUS1: [40, 470],
    T1: [520, 400],
    SWEN_S: [760, 230], SWEN_A: [760, 285], DIR: [760, 340],
    SWCE: [760, 400], SWOE: [830, 400],
    SWM: [900, 400], SWC: [960, 400],
    SWD7: [40, 540], SWD6: [88, 540], SWD5: [136, 540], SWD4: [184, 540],
    SWD3: [232, 540], SWD2: [280, 540], SWD1: [328, 540], SWD0: [376, 540],
    SWS3: [500, 540], SWS2: [548, 540], SWS1: [596, 540], SWS0: [644, 540],
    SWAR: [820, 560], GAR: [820, 530],
    SWDR1: [900, 560], GDR1: [900, 530],
    SWDR2: [980, 560], GDR2: [980, 530],
    GWE: [700, 560],
  }),
  "dsvlab-cpu": Object.freeze({
    // 行 1：24 位控制字灯
    // 行 2：控存 2716 + 微地址寄存器 175
    // 行 3：三个与门 / 三个或门（判别电路）
    // 行 4：IR7～IR5 开关 + Start / CLR
    U_CTRL: [330, 100],
    U_uAR: [380, 230],
    T1: [560, 420], SWCE: [250, 420], SWMR: [320, 420],
    IR2: [280, 400], IR1: [380, 400], IR0: [480, 400],
    AND2: [280, 330], AND1: [380, 330], AND0: [480, 330],
    OR2: [280, 305], OR1: [380, 305], OR0: [480, 305],
    ...Object.fromEntries(Array.from({ length: 24 }, (_, index) => [
      `LED${index}`, [90 + index * 44, 20],
    ])),
  }),
});

/**
 * 多思图里的线是“总线式”的：同一组信号沿同一条水平通道走，再竖直进入引脚。
 * 这里给每组线分配一条固定通道，避免每根线各自绕出一条折线。
 */
const EPSILON = 0.5;
const near = (a, b) => Math.abs(a - b) < EPSILON;

export const PHYSICAL_CHANNELS = Object.freeze({
  "dsvlab-alu": Object.freeze({ bus: 480, control: 250 }),
  "dsvlab-memory": Object.freeze({ bus: 430, control: 160 }),
  "dsvlab-datapath": Object.freeze({ bus: 490, control: 240 }),
  "dsvlab-cpu": Object.freeze({ bus: 60, control: 380 }),
});

/** 某个器件当前是否仍在讲义版式的原位。移动过的器件退回自动走线。 */
export function inPhysicalPosition(labId, device) {
  const layout = PHYSICAL_LAYOUT[labId];
  if (!layout) return false;
  const point = layout[device.id];
  return Boolean(point) && near(point[0], device.x) && near(point[1], device.y);
}

/** 引脚在画布上的坐标（与 FreeformLab 的 Handles 计算保持一致）。 */
export function pinPoint(device, pinIndexValue) {
  const blueprint = blueprintOf(device.type);
  const pin = blueprint.pins[pinIndexValue];
  if (!pin) return null;
  const left = device.x, top = device.y;
  const width = blueprint.w, height = blueprint.h, pad = blueprint.pad;
  const span = pin.side === "top" || pin.side === "bottom" ? width - pad * 2 : height - pad * 2;
  const offset = pad + span * pin.at;
  if (pin.side === "top") return [left + offset, top];
  if (pin.side === "bottom") return [left + offset, top + height];
  if (pin.side === "left") return [left, top + offset];
  return [left + width, top + offset];
}

/**
 * 生成正交折线：起点 → 通道行 → 目标列 → 终点。
 * 同一通道的线共用同一条水平行，只按位次做 6px 的微小错位，避免完全重叠。
 */
export function planOrthogonalRoute([sx, sy], [tx, ty], channel, slot = 0) {
  const lane = channel + slot * 6;
  if (near(sx, tx)) return [[sx, sy], [tx, ty]];
  if (near(sy, lane) || near(ty, lane)) return [[sx, sy], [tx, ty]];
  return [[sx, sy], [sx, lane], [tx, lane], [tx, ty]];
}

/** 线段与器件主体的交点采样数。 */
function crossings(points, boxes) {
  let count = 0;
  for (let index = 1; index < points.length; index += 1) {
    const [ax, ay] = points[index - 1], [bx, by] = points[index];
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay)));
    for (let step = 0; step <= steps; step += 1) {
      const x = ax + ((bx - ax) * step) / steps;
      const y = ay + ((by - ay) * step) / steps;
      for (const box of boxes) {
        if (x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h) { count += 1; break; }
      }
    }
  }
  return count;
}

/** 采样线段是否落在任一器件框内（总线本体除外，线本来就从总线引出）。 */
function boxed(points, boxes) {
  const hits = new Set();
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay)));
    for (let s = 0; s <= steps; s += 1) {
      const x = ax + ((bx - ax) * s) / steps;
      const y = ay + ((by - ay) * s) / steps;
      for (const box of boxes) if (x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h) hits.add(box.id);
    }
  }
  return hits;
}

/** 整条折线是否只用水平/垂直段。 */
function orthogonal(points) {
  for (let index = 1; index < points.length; index += 1) {
    const [ax, ay] = points[index - 1], [bx, by] = points[index];
    if (Math.abs(ax - bx) > 0.5 && Math.abs(ay - by) > 0.5) return false;
  }
  return true;
}

/** 合并共线点。 */
function simplify(points) {
  const out = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - point[0]) < 0.5 && Math.abs(last[1] - point[1]) < 0.5) continue;
    out.push(point);
  }
  for (let index = 1; index < out.length - 1;) {
    const [ax, ay] = out[index - 1], [bx, by] = out[index], [cx, cy] = out[index + 1];
    if ((Math.abs(ax - bx) < 0.5 && Math.abs(bx - cx) < 0.5) || (Math.abs(ay - by) < 0.5 && Math.abs(by - cy) < 0.5)) out.splice(index, 1);
    else index += 1;
  }
  return out;
}

const STEP = 12;
const MARGIN = 20;

/**
 * 在“通道 + 绕行”候选里找干净折线：
 * 1) 共享通道直线；2) 通道上下错位；3) 沿所有器件框的空隙行/列绕行。
 * 候选全部按穿越器件数排序，取第一条完全不穿器件的线。
 */
function cleanRoute(source, target, boxes, lane) {
  const [sx, sy] = source, [tx, ty] = target;
  const candidates = [];
  const rows = new Set([lane, lane + STEP, lane - STEP]);
  // 关键控制线（如 6116 的 WE）从器件右侧的专用走廊回绕
  const rightEdge = Math.max(...boxes.map(box => box.x + box.w)) + MARGIN;
  candidates.push([source, [sx, sy], [rightEdge, sy], [rightEdge, ty], target]);
  candidates.push([source, [sx, sy], [sx - MARGIN, sy], [sx - MARGIN, ty], target]);
  for (const box of boxes) { rows.add(box.y - MARGIN); rows.add(box.y + box.h + MARGIN); }
  for (const row of rows) candidates.push([source, [sx, row], [tx, row], target]);
  const cols = new Set();
  for (const box of boxes) { cols.add(box.x - MARGIN); cols.add(box.x + box.w + MARGIN); }
  for (const col of cols) {
    candidates.push([source, [sx, sy], [col, sy], [col, ty], target]);
    const detour = sy < ty ? sy + STEP : sy - STEP;
    candidates.push([source, [sx, detour], [col, detour], [col, ty], target]);
  }
  candidates.push([source, [sx, ty], target], [source, [tx, sy], target]);
  const beyond = sy < ty ? Math.min(...boxes.map(box => box.y)) - MARGIN : Math.max(...boxes.map(box => box.y + box.h)) + MARGIN;
  candidates.push([source, [sx, beyond], [tx, beyond], target]);
  const scored = candidates
    .filter(orthogonal)
    .map(points => ({ points: simplify(points), hits: boxed(points, boxes).size }))
    .sort((a, b) => a.hits - b.hits || a.points.length - b.points.length);
  return scored[0]?.points ?? [source, target];
}

/**
 * 对一组线统一规划：优先共享水平通道，遇到器件就走器件外沿的空行/空列。
 */
export function planPhysicalRoutes(labId, wires, devicesById, netOf) {
  const layout = PHYSICAL_LAYOUT[labId];
  if (!layout) return null;
  const boxes = [...devicesById.values()].map(device => {
    const [x, y] = layout[device.id] ?? [device.x, device.y];
    const blueprint = blueprintOf(device.type);
    const isBus = device.type === "BUS";
    if (isBus) return null;
    return { id: device.id, x: x + 2, y: y + 2, w: Math.max(0, blueprint.w - 4), h: Math.max(0, blueprint.h - 4) };
  }).filter(box => box && box.w > 0 && box.h > 0);
  const slots = new Map();
  return wires.map(wire => {
    const a = devicesById.get(wire.a.comp), b = devicesById.get(wire.b.comp);
    if (!a || !b || !inPhysicalPosition(labId, a) || !inPhysicalPosition(labId, b)) return null;
    const source = pinPoint(a, wire.a.pin), target = pinPoint(b, wire.b.pin);
    if (!source || !target) return null;
    const net = netOf?.get(`${wire.a.comp}#${wire.a.pin}`) ?? wire.id;
    if (!slots.has(net)) slots.set(net, slots.size);
    const lane = PHYSICAL_CHANNELS[labId].bus + (slots.get(net) % 8) * STEP;
    return { id: wire.id, points: cleanRoute(source, target, boxes, lane) };
  });
}
