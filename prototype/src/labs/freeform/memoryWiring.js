import { blueprintOf } from "./devices.js";

// Positions shared by the predefined 6116 circuit and its orthogonal routing.
export const MEMORY_BOARD_LAYOUT = Object.freeze({
  RAM1: [465, 163], AR: [485, 292], U245: [485, 453],
  SWCE: [961, 137], SWOE: [1030, 220], P1: [973, 239], NWE: [865, 233],
  GWE: [913, 259], P2: [964, 351], SWLDAR: [1030, 351], GAR: [891, 365],
  SWE: [966, 442], DIR: [966, 511],
  ...Object.fromEntries(Array.from({ length: 8 }, (_, bit) => [
    [`LED${bit}`, [340 + (7 - bit) * 44, 12]],
    [`ALED${bit}`, [113, 132 + (7 - bit) * 40]],
    [`SWD${bit}`, [499 + (7 - bit) * 34, 588]],
  ]).flat()),
});

export const MEMORY_WIRE_GROUPS = Object.freeze({
  address: { label: "地址线", color: "#2e5fb7" },
  data: { label: "数据线", color: "#097a70" },
  control: { label: "控制线", color: "#96531d" },
});

export function memorySignal(id, name = "") {
  let match;
  if ((match = /^ALED([0-7])$/.exec(id))) return { group: "address", bit: Number(match[1]), label: `A${match[1]}` };
  if ((match = /^(?:SWD|LED)([0-7])$/.exec(id))) return { group: "data", bit: Number(match[1]), label: `D${match[1]}` };
  if ((id === "RAM1" && (match = /^A([0-7])$/.exec(name))) || (id === "AR" && (match = /^Q([0-7])$/.exec(name)))) {
    return { group: "address", bit: Number(match[1]), label: `A${match[1]}` };
  }
  if ((id === "RAM1" && (match = /^IO([0-7])$/.exec(name))) || (id === "AR" && (match = /^D([0-7])$/.exec(name))) ||
    (id === "U245" && (match = /^[AB]([0-7])$/.exec(name)))) {
    return { group: "data", bit: Number(match[1]), label: `D${match[1]}` };
  }
  return { group: "control", label: name.replace(/^-/, "") };
}

function inReferencePosition(device) {
  const point = MEMORY_BOARD_LAYOUT[device.id];
  return point?.[0] === device.x && point?.[1] === device.y;
}

/** Describes the dedicated channels of matching reference pins. A moved device uses free routing. */
export function memoryLane(from, to) {
  if (![from, to].every(end => inReferencePosition(end.device))) return null;
  const ends = [from, to];
  const pick = (id, pin) => ends.find(end => end.device.id === id && pin.test(end.name));
  const ar = pick("AR", /^Q[0-7]$/);
  const ramAddress = pick("RAM1", /^A[0-7]$/);
  const addressLamp = ends.find(end => /^ALED[0-7]$/.test(end.device.id));
  const input = pick("U245", /^A[0-7]$/);
  const bus = pick("U245", /^B[0-7]$/);
  const ramData = pick("RAM1", /^IO[0-7]$/);
  const arInput = pick("AR", /^D[0-7]$/);
  const inputSwitch = ends.find(end => /^SWD[0-7]$/.test(end.device.id));
  const dataLamp = ends.find(end => /^LED[0-7]$/.test(end.device.id));
  if (ar && (ramAddress || addressLamp)) {
    const bit = Number(ar.name.at(-1));
    const other = ramAddress ? memorySignal("RAM1", ramAddress.name) : memorySignal(addressLamp.device.id);
    if (other.bit !== bit) return null;
    return { direction: ar === from, channel: ramAddress ? "ram-address" : "address-lamp", bit };
  }
  if (input && inputSwitch && memorySignal(inputSwitch.device.id).bit === Number(input.name.at(-1))) {
    return { direction: input === from, channel: "data-input", bit: Number(input.name.at(-1)) };
  }
  if (bus && (ramData || arInput || dataLamp)) {
    const peer = ramData ?? arInput ?? dataLamp;
    const bit = Number(bus.name.at(-1));
    if (memorySignal(peer.device.id, peer.name).bit !== bit) return null;
    return { direction: bus === from, channel: ramData ? "ram-data" : arInput ? "register-data" : "data-lamp", bit };
  }
  return null;
}

export function memoryRoute(lane, source, target) {
  if (!lane) return null;
  const [origin, end] = lane.direction ? [source, target] : [target, source];
  const [x, y] = origin;
  const [tx, ty] = end;
  const { channel, bit } = lane;
  let points;
  let junction;
  if (channel === "ram-address" || channel === "address-lamp") {
    const row = 237 + bit * 6;
    junction = [x, row];
    if (channel === "ram-address") points = [[x, row], [tx, row]];
    else {
      const column = 176 + bit * 17;
      points = [[x, row], [column, row], [column, ty + 12], [tx, ty + 12]];
    }
  } else if (channel === "data-input") {
    const row = 520 + bit * 7;
    points = [[x, row], [tx, row]];
  } else {
    const row = 377 + bit * 8;
    junction = [x, row];
    if (channel === "register-data") points = [[x, row], [tx, row]];
    else {
      const rail = 726 + bit * 11;
      const topRow = 142 - bit * 9;
      const ram = blueprintOf("RAM6116");
      const pin = ram.pins.find(pin => pin.name === `IO${bit}`);
      const ioX = MEMORY_BOARD_LAYOUT.RAM1[0] + ram.pad + (ram.w - ram.pad * 2) * pin.at;
      points = [[x, row], [rail, row], [rail, topRow]];
      if (channel === "data-lamp") points.push([ioX, topRow], [ioX, 58 + bit * 2], [tx, 58 + bit * 2]);
      else points.push([tx, topRow]);
    }
  }
  const polyline = [origin, ...points, end];
  return { points: lane.direction ? polyline : polyline.reverse(), junction };
}
