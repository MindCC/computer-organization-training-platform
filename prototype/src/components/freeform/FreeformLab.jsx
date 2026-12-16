import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  ConnectionMode,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { FreeformDeviceNode } from "./DeviceNode.jsx";
import { MemoryDialog } from "./MemoryDialog.jsx";
import { MemoryWire } from "./MemoryWire.jsx";
import { PhysicalWire } from "./PhysicalWire.jsx";
import { DeviceTourOverlay } from "./DeviceTourOverlay.jsx";
import { DrawerToggle, LabCompactBar, LabDrawer } from "../lab/LabChrome.jsx";
import "../lab/labChrome.css";
import { addressLabel } from "../../labs/cpuLab.js";
import { hex8 } from "../../labs/chips.js";
import { memoryLane, memorySignal, MEMORY_WIRE_GROUPS } from "../../labs/freeform/memoryWiring.js";
import { connectionOf, levelLabel } from "../../labs/freeform/engine.js";
import { planPhysicalRoutes } from "../../labs/freeform/physicalLayout.js";
import {
  addComponent,
  addWire,
  advanceTimer,
  blueprintOf,
  clockStep,
  createCircuit,
  deserializeCircuit,
  firePulse,
  memoryComponents,
  moveComponent,
  removeComponent,
  removeWire,
  serializeCircuit,
  setWireColor,
  simulate,
  toggleClock,
  toggleSwitch,
  writeCell,
  WIRE_COLORS,
} from "../../labs/freeform/engine.js";

const nodeTypes = { device: FreeformDeviceNode };
const edgeTypes = { memory: MemoryWire, physical: PhysicalWire };
const PHYSICAL_LAB_IDS = new Set(["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"]);

const PALETTE = [
  {
    group: "运算与寄存器",
    items: [
      ["74LS181", "74LS181 运算器"],
      ["74LS273", "74LS273 寄存器"],
      ["74LS245", "74LS245 总线收发"],
      ["74LS374", "74LS374 寄存器"],
      ["74LS175", "74LS175 四触发器"],
      ["74LS174", "74LS174 六触发器"],
      ["74LS163", "74LS163 计数器"],
      ["74LS139", "74LS139 译码器"],
    ],
  },
  {
    group: "存储与控存",
    items: [
      ["RAM6116", "RAM 6116（2K×8）"],
      ["EPROM2716C3", "控存 2716（24 位）"],
    ],
  },
  {
    group: "基本元件",
    items: [
      ["Switch", "开关"],
      ["Led", "指示灯"],
      ["SinglePulse", "单脉冲"],
      ["ContinuousPulse", "连续脉冲"],
      ["SequeTimer", "节拍发生器"],
      ["BUS", "数据总线（16 段）"],
    ],
  },
  {
    group: "逻辑门",
    items: [
      ["ANDgate", "与门"],
      ["ORgate", "或门"],
      ["NOTgate", "非门"],
      ["NANDgate", "与非门"],
      ["XORgate", "异或门"],
      ["Triplegate", "三态门"],
    ],
  },
];

const PALETTE_TITLE = Object.fromEntries(PALETTE.flatMap((group) => group.items));

function levelText(level) {
  if (level === 1) return "1 高";
  if (level === 0) return "0 低";
  if (level === "X") return "X 冲突";
  return "悬空";
}

function FreeformLabInner({ initialCircuit, presetCircuit, height = 620, onCircuitChange, storageKey = "freeform-lab", canvasRun, onCanvasAction, onCanvasReset, guideFocus, timerFeedback,
  wiringHelp, onWiringHelp, wiringPair, wiringFocus, wrongWires, boardNotice, onSelectDevice, layoutSignal, showTitleBar = true, onOpenDatasheet }) {
  const [practiceCircuit, setCircuit] = useState(() => initialCircuit ?? createCircuit());
  const [practiceResult, setResult] = useState(() => simulate(practiceCircuit));
  const circuit = canvasRun?.circuit ?? practiceCircuit;
  const result = canvasRun?.result ?? practiceResult;
  const formal = Boolean(canvasRun);
  const memoryBoard = canvasRun?.labId === "dsvlab-memory";
  const [positions, setPositions] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const tourCanvasRef = useRef(null);
  const tourLabId = canvasRun?.run?.labId ?? canvasRun?.labId ?? circuit.labId ?? null;
  const [selectedWires, setSelectedWires] = useState(() => new Set());
  const [nextWireColor, setNextWireColor] = useState("");
  const [wireGroup, setWireGroup] = useState("all");
  const [hoveredPin, setHoveredPin] = useState(null);
  const [log, setLog] = useState([]);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [showFloating, setShowFloating] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [probeOn, setProbeOn] = useState(true);
  /**
   * 引脚探针数据：逐脚给出「哪个器件哪根脚、现在什么电平、连到哪」。
   * 三档沿用 engine 的 connectionOf 口径：live 有电平 / dead 接了线但没电平 / off 悬空。
   */
  const probeData = useMemo(() => {
    const rows = [];
    const byDevice = new Map();
    for (const component of circuit.components) {
      const blueprint = blueprintOf(component.type);
      if (!blueprint) continue;
      const connections = [];
      const peers = [];
      blueprint.pins.forEach((pin, index) => {
        const key = `${component.id}#${index}`;
        const net = result.netOf?.get(key);
        const members = net == null ? [] : (result.members?.get(net) ?? []);
        const wired = members.length > 1;
        const value = result.pinValue(component.id, index);
        const connection = connectionOf(value, wired);
        const pinPeers = members.filter(member => member !== key).map(member => member.replace("#", "."));
        connections.push(connection);
        peers.push(pinPeers);
        rows.push({
          key,
          pin: `${component.label ?? component.id}.${pin.name || index}`,
          level: levelLabel(value),
          connection,
          peers: pinPeers,
        });
      });
      byDevice.set(component.id, { connections, peers });
    }
    return {
      rows,
      byDevice,
      counts: {
        live: rows.filter(row => row.connection === "live").length,
        dead: rows.filter(row => row.connection === "dead").length,
        off: rows.filter(row => row.connection === "off").length,
      },
    };
  }, [circuit, result]);
  const probeRows = probeData.rows;
  const probeCounts = probeData.counts;
  const [armedWire, setArmedWire] = useState(null);
  const flow = useReactFlow();
  const wrapperRef = useRef(null);
  useEffect(() => {
    const node = wrapperRef.current;
    if (!node) return undefined;
    let frame = 0;
    const syncSize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const viewport = flow.getViewport();
        flow.setViewport(viewport, { duration: 0 });
        window.dispatchEvent(new Event("resize"));
      });
    };
    syncSize();
    if (typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(frame);
    const observer = new ResizeObserver(syncSize);
    observer.observe(node);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [flow, layoutSignal, showInspector]);
  const selectedWire = circuit.wires.find(wire => selectedWires.has(wire.id));
  const focusedPin = hoveredPin ?? selectedWire?.a;
  const activeNet = memoryBoard && focusedPin ? result.netOf.get(`${focusedPin.comp}#${focusedPin.pin}`) : undefined;
  const devices = useMemo(() => new Map(circuit.components.map(device => [device.id, device])), [circuit.components]);
  const focusedDevice = focusedPin ? devices.get(focusedPin.comp) : undefined;
  const focusedName = focusedDevice ? blueprintOf(focusedDevice.type).pins[focusedPin.pin]?.name : undefined;
  /** 观测量化成数：学生读灯时可以直接对二进制和十六进制，不用自己数 8 盏灯。 */
  const lampIds = ["LED7", "LED6", "LED5", "LED4", "LED3", "LED2", "LED1", "LED0"];
  const lampVisible = lampIds.every(id => devices.has(id));
  const lampBinary = lampVisible ? lampIds.map(id => String(result.pinValue(id, 0))).join("") : "";
  const lampValue = /^[01]{8}$/.test(lampBinary) ? parseInt(lampBinary, 2) : null;
  const registerReadout = formal ? [["DR1", "DR1"], ["DR2", "DR2"], ["AR", "AR"]]
    .filter(([label, id]) => devices.has(id))
    .map(([label, id]) => [label, result.byteValue(id, "Q")]) : [];
  const microAddress = formal && devices.has("U_uAR") ? result.byteValue("U_uAR", "Q", 4) : null;
  /** 操作证据：判分要确认“电路真跑过”，光摆器件不算。 */
  const activityRef = useRef({ clockSteps: 0, edges: 0, switches: 0, pulses: 0, timerSteps: 0, memoryWrites: 0 });
  const activity = useCallback(() => ({ ...activityRef.current }), []);

  useEffect(() => {
    if (!guideFocus) return;
    const nodes = guideFocus.ids.map(id => ({ id }));
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
    void flow.fitView({ nodes: nodes.length ? nodes : undefined, padding: nodes.length ? 0.28 : 0.13, duration, maxZoom: 1.5 });
  }, [flow, guideFocus]);

  const startDevice = wiringPair?.a.comp;
  const endDevice = wiringPair?.b.comp;
  useEffect(() => setArmedWire(null), [wiringPair?.id]);
  useEffect(() => {
    if (!startDevice || !endDevice) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180;
    void flow.fitView({ nodes: [{ id: startDevice }, { id: endDevice }], padding: 0.36, duration, maxZoom: 1.25 });
  }, [flow, startDevice, endDevice, wiringPair?.id, wiringFocus]);

  const wiringArmed = Boolean(wiringPair && armedWire === wiringPair.id);
  const onWiringPin = useCallback(end => {
    if (!wiringPair) return;
    if (end === "start") {
      setArmedWire(wiringPair.id);
    } else if (wiringArmed) {
      onCanvasAction({ type: "connect", a: wiringPair.a, b: wiringPair.b, color: nextWireColor });
      setArmedWire(null);
    }
  }, [wiringPair, wiringArmed, onCanvasAction, nextWireColor]);

  const pushLog = useCallback((text) => {
    setLog((current) => [{ id: `${Date.now()}-${Math.random()}`, text }, ...current].slice(0, 60));
  }, []);

  const bump = useCallback((key, amount = 1) => {
    activityRef.current[key] = (activityRef.current[key] ?? 0) + amount;
  }, []);

  /** 所有电气改动都从这里走：求值 → 写回状态 → 通知外部。 */
  const commit = useCallback((next, { electrical = true, note, evidence } = {}) => {
    if (evidence) bump(evidence);
    const settled = electrical ? clockStep(next) : { circuit: next, result: simulate(next) };
    if (settled.edges?.length) bump("edges", settled.edges.length);
    if (settled.edges?.some(edge => edge.type === "RAM6116" && edge.edge === "fall" &&
      settled.circuit.components.find(item => item.id === edge.id)?.state.cells !== next.components.find(item => item.id === edge.id)?.state.cells)) {
      bump("memoryWrites");
    }
    setCircuit(settled.circuit);
    setResult(settled.result);
    if (note) pushLog(note);
    return settled.circuit;
  }, [bump, pushLog]);

  useEffect(() => {
    onCircuitChange?.(circuit, result, activity(), log.map(item => item.text));
  }, [activity, circuit, log, onCircuitChange, result]);

  const nodes = useMemo(() => circuit.components.map((component) => {
    const blueprint = blueprintOf(component.type);
    const levels = blueprint.pins.map((pin, index) => result.pinValue(component.id, index));
    let readout;
    if (formal && component.type === "74LS273") {
      const value = result.byteValue(component.id, "Q");
      readout = value === null ? "Q：高阻" : `Q=${hex8(value)}H`;
    }
    if (formal && component.id === "U_uAR") {
      const value = result.byteValue(component.id, "Q", 4);
      readout = value === null ? "µA：高阻" : `µA=${addressLabel(value)}`;
    }
    return {
      id: component.id,
      type: "device",
      position: { x: component.x, y: component.y },
      selected: selectedId === component.id,
      deletable: !formal,
      data: {
        id: component.id,
        blueprint,
        levels,
        /** 探针数据按器件切好再传下去，节点里不必再算一遍 netOf。 */
        pinConnections: probeData.byDevice.get(component.id)?.connections ?? [],
        pinPeers: probeData.byDevice.get(component.id)?.peers ?? [],
        focusedPins: memoryBoard && activeNet !== undefined ? new Set(blueprint.pins.flatMap((pin, index) =>
          result.netOf.get(`${component.id}#${index}`) === activeNet ? [index] : [])) : undefined,
        label: component.label,
        readout,
        guided: guideFocus?.ids.includes(component.id) ? guideFocus : null,
        wiringStart: wiringPair?.a.comp === component.id ? wiringPair.a.pin : null,
        wiringEnd: wiringPair?.b.comp === component.id ? wiringPair.b.pin : null,
        wiringArmed,
        onWiringPin,
        powered: circuit.powered,
        switchOn: Boolean(component.state.on),
        onToggle: () => formal ? onCanvasAction({ type: "switch", id: component.id })
          : commit(toggleSwitch(circuit, component.id), { note: `开关 ${component.id} 切换`, evidence: "switches" }),
        onPulse: (on) => commit(firePulse(circuit, component.id, on), { note: `${component.id} ${on ? "按下" : "释放"}`, evidence: on ? "pulses" : undefined }),
        onFire: formal ? () => onCanvasAction({ type: "pulse", id: component.id }) : undefined,
        onStart: formal && blueprint.behavior === "sequeTimer" ? () => onCanvasAction({ type: "start", id: component.id }) : undefined,
        timerFeedback,
      },
    };
  }), [circuit, result, selectedId, commit, formal, onCanvasAction, memoryBoard, activeNet, guideFocus, timerFeedback, probeData,
    wiringPair, wiringArmed, onWiringPin, probeData]);
  const positionedNodes = useMemo(() => nodes.map(node => positions[node.id]
    ? { ...node, position: positions[node.id] }
    : node), [nodes, positions]);

  // 讲义版式走线：器件未移动时走固定通道，移动后自动退回 smoothstep
  const physicalRoutes = useMemo(() => PHYSICAL_LAB_IDS.has(circuit.labId) ? planPhysicalRoutes(circuit.labId,
    circuit.wires, new Map(circuit.components.map(component => [component.id, component])), result.netOf) : null,
    [circuit.labId, circuit.wires, circuit.components, result.netOf]);

  const edges = useMemo(() => circuit.wires.map((wire) => {
    const start = result.pinValue(wire.a.comp, wire.a.pin);
    const stroke = start === 1 ? "#e2564f" : start === 0 ? "#2f9e5f" : start === "X" ? "#ef9c1e" : "#b9c4cf";
    const selected = selectedWires.has(wire.id);
    const customStroke = Object.hasOwn(WIRE_COLORS, wire.color) ? WIRE_COLORS[wire.color] : undefined;
    const physical = physicalRoutes?.[circuit.wires.indexOf(wire)];
    const edgeStyle = { stroke: start === "X" ? stroke : customStroke ?? (selected ? "#a25501" : stroke), strokeWidth: selected ? 4 : start === "Z" ? 1.5 : 2.4, strokeDasharray: start === "Z" ? "5 4" : undefined };
    const points = physical?.points?.length >= 2 ? physical.points : null;
    let next = points
      ? { type: "physical", data: { points }, style: edgeStyle }
      : { type: "smoothstep", style: edgeStyle };
    if (memoryBoard) {
      const [from, to] = [wire.a, wire.b].map(end => {
        const device = devices.get(end.comp);
        return { device: { ...device, ...positions[device.id] }, name: blueprintOf(device.type).pins[end.pin].name };
      });
      const signals = [memorySignal(from.device.id, from.name), memorySignal(to.device.id, to.name)];
      const signal = signals.find(item => item.group !== "control") ?? signals[0];
      const net = result.netOf.get(`${wire.a.comp}#${wire.a.pin}`);
      const highlighted = activeNet !== undefined && activeNet === net;
      const muted = activeNet !== undefined ? !highlighted : wireGroup !== "all" && signal.group !== wireGroup;
      next = {
        type: "memory",
        data: { ...signal, lane: memoryLane(from, to) },
        ariaLabel: `${MEMORY_WIRE_GROUPS[signal.group].label} ${from.device.label} ${from.name} 至 ${to.device.label} ${to.name}，${levelText(start)}`,
        domAttributes: { "data-wire-group": signal.group, "data-wire-highlighted": String(highlighted), "data-wire-muted": String(muted) },
        style: {
          stroke: start === "X" ? "#be2c38" : customStroke ?? MEMORY_WIRE_GROUPS[signal.group].color,
          strokeWidth: highlighted || selected ? 3 : 1.55,
          opacity: muted ? 0.16 : start === "Z" && !highlighted ? 0.68 : 1,
          strokeDasharray: start === "Z" ? "5 3" : undefined,
        },
      };
    }
    if (wrongWires?.includes(wire.id)) {
      next.domAttributes = { ...next.domAttributes, "data-wiring-mistake": "true" };
      next.style = { ...next.style, stroke: "#be2c38", strokeWidth: selected ? 5 : 3.5, opacity: 1, strokeDasharray: "5 3" };
    }
    return {
      id: wire.id,
      source: wire.a.comp,
      sourceHandle: String(wire.a.pin),
      target: wire.b.comp,
      targetHandle: String(wire.b.pin),
      selected,
      ...next,
    };
  }), [circuit.wires, result, selectedWires, memoryBoard, devices, positions, activeNet, wireGroup, wrongWires]);

  const preview = wiringPair ? {
    id: "wiring-guide-preview", source: wiringPair.a.comp, sourceHandle: String(wiringPair.a.pin),
    target: wiringPair.b.comp, targetHandle: String(wiringPair.b.pin), type: "smoothstep",
    selectable: false, deletable: false, focusable: false, interactionWidth: 0, ariaLabel: "接线示意",
    className: "ff-wiring-preview", zIndex: 2,
    style: { stroke: "#1561a6", strokeWidth: 2.25, strokeDasharray: "8 5" },
  } : null;

  const onEdgesChange = useCallback(changes => {
    const selection = changes.filter(change => change.type === "select" || change.type === "remove");
    if (!selection.length) return;
    setSelectedWires(current => {
      const next = new Set(current);
      for (const change of selection) {
        if (change.selected) next.add(change.id);
        else next.delete(change.id);
      }
      return next;
    });
  }, []);

  function tracePointedPin(event) {
    const handle = event.buttons === 0 ? event.target.closest?.(".ff-handle") : null;
    const comp = handle?.dataset.nodeid;
    const pin = Number(handle?.dataset.handleid);
    setHoveredPin(current => {
      if (!comp || !Number.isInteger(pin)) return null;
      return current?.comp === comp && current.pin === pin ? current : { comp, pin };
    });
  }

  const onNodesChange = useCallback((changes) => {
    const moved = {};
    for (const change of changes) {
      if (change.type === "position" && change.position) moved[change.id] = change.position;
    }
    if (Object.keys(moved).length) setPositions((current) => ({ ...current, ...moved }));
  }, []);

  const onNodeDragStop = useCallback((event, node) => {
    if (formal) onCanvasAction({ type: "move", id: node.id, ...node.position });
    else setCircuit((current) => moveComponent(current, node.id, node.position.x, node.position.y));
    setPositions((current) => {
      const next = { ...current };
      delete next[node.id];
      return next;
    });
  }, [formal, onCanvasAction]);

  const onConnect = useCallback((connection) => {
    if (connection.source === null || connection.target === null) return;
    const a = { comp: connection.source, pin: Number(connection.sourceHandle) };
    const b = { comp: connection.target, pin: Number(connection.targetHandle) };
    if (formal) { setArmedWire(null); onCanvasAction({ type: "connect", a, b, color: nextWireColor }); return; }
    const nameOf = (compId, pin) => {
      const component = circuit.components.find((item) => item.id === compId);
      return blueprintOf(component.type).pins[pin]?.name || "引脚";
    };
    commit(addWire(circuit, a, b, nextWireColor), { note: `${a.comp}.${nameOf(a.comp, a.pin)} ↔ ${b.comp}.${nameOf(b.comp, b.pin)}` });
  }, [circuit, commit, formal, nextWireColor, onCanvasAction]);

  function chooseWireColor(color) {
    if (!selectedWire) setNextWireColor(color);
    else if (formal) onCanvasAction({ type: 'wire-color', id: selectedWire.id, color });
    else commit(setWireColor(circuit, selectedWire.id, color), { note: '调整导线颜色' });
  }

  const onNodesDelete = useCallback((deleted) => {
    if (formal) return;
    let next = circuit;
    for (const node of deleted) next = removeComponent(next, node.id);
    commit(next, { note: `删除 ${deleted.length} 个器件` });
  }, [circuit, commit, formal]);

  const onEdgesDelete = useCallback((deleted) => {
    if (formal) {
      for (const edge of deleted) {
        const wire = circuit.wires.find(item => item.id === edge.id);
        if (wire) onCanvasAction({ type: "disconnect", a: wire.a, b: wire.b });
      }
      return;
    }
    let next = circuit;
    for (const edge of deleted) next = removeWire(next, edge.id);
    commit(next, { note: `断开 ${deleted.length} 根线` });
  }, [circuit, commit, formal, onCanvasAction]);

  function addDevice(type, position) {
    if (formal) return;
    const blueprint = blueprintOf(type);
    let point = position;
    if (!point) {
      const box = wrapperRef.current?.getBoundingClientRect();
      point = flow.screenToFlowPosition({
        x: (box?.left ?? 0) + (box?.width ?? 800) / 2,
        y: (box?.top ?? 0) + (box?.height ?? 400) / 2,
      });
      point = { x: point.x - blueprint.w / 2, y: point.y - blueprint.h / 2 };
      // 连续点击不要叠在一起：按器件数错开一点
      const spread = (circuit.components.length % 6) * 46;
      point = { x: point.x + spread, y: point.y + spread };
    }
    commit(addComponent(circuit, type, point.x, point.y), { note: `放置 ${PALETTE_TITLE[type] ?? type}` });
  }

  function handleDrop(event) {
    event.preventDefault();
    if (formal) return;
    const type = event.dataTransfer.getData("text/freeform-device");
    if (!type) return;
    const blueprint = blueprintOf(type);
    const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    commit(addComponent(circuit, type, point.x - blueprint.w / 2, point.y - blueprint.h / 2), { note: `放置 ${PALETTE_TITLE[type] ?? type}` });
  }

  const timers = circuit.components.filter((component) => blueprintOf(component.type).behavior === "sequeTimer");
  const clocks = circuit.components.filter((component) => blueprintOf(component.type).behavior === "clock");
  const memories = memoryComponents(circuit);
  const selected = circuit.components.find((component) => component.id === selectedId) ?? null;
  const powered = circuit.powered;

  function setPower(on) {
    if (formal) { onCanvasAction({ type: "power" }); return; }
    commit({ ...circuit, powered: on }, { note: on ? "合上电源" : "断开电源" });
  }

  function stepClock() {
    const stepped = clockStep(circuit);
    setCircuit(stepped.circuit);
    setResult(stepped.result);
    bump("clockSteps");
    bump("edges", stepped.edges.length);
    if (stepped.edges.length) pushLog(`时钟步：${stepped.edges.map((edge) => `${edge.id}.${edge.pin} ${edge.edge === "rise" ? "上升沿" : "下降沿"}`).join("，")}`);
    else pushLog("时钟步：没有时钟脚发生跳变");
  }

  function stepTimer() {
    if (!timers.length) { pushLog("画布上还没有节拍发生器"); return; }
    commit(advanceTimer(circuit, timers[0].id), { note: "节拍 +1", evidence: "timerSteps" });
  }

  function toggleAllClocks() {
    if (!clocks.length) { pushLog("画布上还没有连续脉冲源"); return; }
    let next = circuit;
    for (const clock of clocks) next = toggleClock(next, clock.id);
    commit(next, { note: "连续脉冲翻转" });
  }

  function clearAll() {
    commit({ ...circuit, components: [], wires: [], seq: circuit.seq + 1 }, { note: "清空画布" });
  }

  function saveCircuit() {
    try {
      localStorage.setItem(`ff-circuit:${storageKey}`, JSON.stringify(serializeCircuit(circuit)));
      pushLog("已保存到本机浏览器");
    } catch (error) {
      pushLog(`保存失败：${error.message}`);
    }
  }

  function loadCircuit() {
    try {
      const raw = localStorage.getItem(`ff-circuit:${storageKey}`);
      if (!raw) { pushLog("本机还没有这个实验的存档"); return; }
      const restored = deserializeCircuit(JSON.parse(raw));
      if (!restored) { pushLog("存档格式不对，无法载入"); return; }
      commit(restored, { note: `载入存档（${restored.components.length} 个器件）` });
    } catch (error) {
      pushLog(`载入失败：${error.message}`);
    }
  }

  /** 载入讲义参考电路：教师发下来的“标准接法”，学生接着操作即可。 */
  function loadPreset() {
    if (!presetCircuit) return;
    let built = null;
    try {
      built = presetCircuit();
    } catch (error) {
      pushLog(`参考电路生成失败：${error.message}`);
      return;
    }
    if (!built) { pushLog("这个实验还没有参考电路"); return; }
    commit(built, { note: `载入讲义参考电路（${built.components.length} 个器件 / ${built.wires.length} 根线）` });
    setTimeout(() => flow.fitView({ padding: 0.12, duration: 260 }), 80);
  }

  /** 导出电路文件：教师可以把它发给学生，学生用「载入电路文件」直接打开。 */
  function exportCircuit() {
    try {
      // 讲义实验的电路对象不一定带 labId；存档里必须写上，否则载入时无法核对是哪个实验
      const labTag = circuit.labId || canvasRun?.labId || tourLabId || storageKey;
      const data = JSON.stringify(serializeCircuit({ ...circuit, labId: labTag }), null, 2);
      const blob = new Blob([data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${labTag}-电路-${new Date().toISOString().slice(0, 10)}.json`;
      // 必须先挂到文档再点：游离节点在部分浏览器里点不出下载；
      // revokeObjectURL 也不能紧跟 click 同步释放，否则下载还没取到 blob 就被回收（导出静默失败）。
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      pushLog("已导出电路文件");
    } catch (error) {
      pushLog(`导出失败：${error.message}`);
    }
  }

  /** 从文件载入电路（教师发的 .json）。 */
  function importCircuit(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const restored = deserializeCircuit(JSON.parse(String(reader.result)));
        if (!restored) { pushLog("文件格式不对，无法载入"); return; }
        // 讲义实验的电路由父级 run 持有，必须走 onCanvasAction 才能进快照与报告；
        // 直接 commit 只改本地 state，父级看到的还是旧电路（存档看起来“载入了”其实没生效）。
        if (formal && onCanvasAction) { onCanvasAction({ type: "import-circuit", circuit: restored }); pushLog(`载入电路文件（${restored.components.length} 个器件）`); return; }
        commit(restored, { note: `载入电路文件（${restored.components.length} 个器件）` });
        setTimeout(() => flow.fitView({ padding: 0.12, duration: 260 }), 80);
      } catch (error) {
        pushLog(`载入失败：${error.message}`);
      }
    };
    reader.readAsText(file);
  }

  function autoWire() {
    pushLog("提示：从器件栏拖入器件，按住引脚拖到另一个引脚即可连线；Delete 删除选中项。");
  }

  return (
    <div className={`ff-lab${showInspector ? " ff-observing" : ""}${formal ? " ff-formal" : ""}`} ref={wrapperRef}>
      {!formal && <aside className="ff-palette" aria-label="实验器件">
        <div className="ff-palette-head">
          <strong>实验设备</strong>
          <small>拖到画布，或点一下放中间</small>
        </div>
        {PALETTE.map((group) => (
          <section className="ff-palette-group" key={group.group}>
            <h4>{group.group}</h4>
            <div className="ff-palette-items">
              {group.items.map(([type, title]) => (
                <button
                  className="ff-palette-item"
                  draggable
                  key={type}
                  onClick={() => addDevice(type)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/freeform-device", type);
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  title={title}
                  type="button"
                >
                  {title}
                </button>
              ))}
            </div>
          </section>
        ))}
      </aside>}

      <div className="ff-main">
        {!formal && showTitleBar ? (
          <LabCompactBar className="ff-compact-bar ff-title-bar" label="自由搭建标题栏">
            <strong>自由搭建实验台</strong>
            <small>从左侧拖入器件，连线后查看引脚电平</small>
          </LabCompactBar>
        ) : null}
        <div className="ff-toolbar">
          <div className="ff-power-control" title="总电源控制整块电路的供电，画布上的开关保持各自的位置。">
            <span>总电源</span>
            <button className={powered ? "ff-power on" : "ff-power"} aria-pressed={powered} onClick={() => setPower(!powered)} type="button">
              ⏻ {powered ? "电源已合" : "合上电源"}
            </button>
          </div>
          <label className="ff-wire-color">
            {selectedWire ? "所选导线颜色" : "新导线颜色"}
            <select value={selectedWire ? selectedWire.color ?? "" : nextWireColor} onChange={event => chooseWireColor(event.target.value)}>
              <option value="">自动</option>
              {Object.keys(WIRE_COLORS).map(color => <option key={color}>{color}</option>)}
            </select>
          </label>
          <span className="ff-switch-help">单击开关切换 0 / 1，按住拖动可移位</span>
          {!formal && <><button onClick={stepTimer} type="button">节拍 +1</button>
          <button onClick={stepClock} type="button">时钟步</button>
          <button onClick={toggleAllClocks} type="button">脉冲翻转</button></>}
          {(!formal || memories.length > 0) && <button onClick={() => setMemoryOpen(true)} type="button">{formal ? "查看存储器" : "存储器读写"}{memories.length ? `（${memories.length}）` : ""}</button>}
          {formal ? <button className="ff-preset" onClick={() => { setSelectedWires(new Set()); onCanvasAction({ type: "reference" }); }} type="button">
            示例接线（扣十分）
          </button>
            : <><button onClick={saveCircuit} type="button">保存电路</button>
          <button onClick={loadCircuit} type="button">载入电路</button>
          {presetCircuit ? <button className="ff-preset" onClick={loadPreset} type="button">载入讲义参考电路</button> : null}
          </>}
          {/* 讲义实验同样要能导出/载入电路存档（A24 归档覆盖），不应只在自由搭建里提供。 */}
          <button onClick={exportCircuit} type="button">导出电路文件</button>
          <label className="ff-import">
            载入电路文件
            <input accept="application/json,.json" onChange={importCircuit} type="file" />
          </label>
          {!formal && <button onClick={autoWire} type="button">怎么用？</button>}
          <span className="ff-toolbar-gap" />
          {formal && <button className="ff-wiring-toggle" aria-pressed={wiringHelp} onClick={() => {
            setArmedWire(null);
            onWiringHelp();
          }} type="button">接线向导</button>}
          <DrawerToggle open={showInspector} controls="ff-inspector" onClick={() => setShowInspector(value => !value)}>观测面板</DrawerToggle>
          {/* A15/A24：引脚探针是真实能力——开时可以逐脚看“接没接、什么电平、连到哪”，关掉只留计数。 */}
          <button type="button" className="ff-probe-toggle" aria-pressed={probeOn} aria-controls="ff-inspector"
            onClick={() => setProbeOn(value => !value)}>引脚探针{probeOn ? "" : "（已关）"}</button>
          {formal && onOpenDatasheet ? <button type="button" onClick={onOpenDatasheet}>器件手册</button> : null}
          {formal && <button type="button" disabled={!circuit.wires.length} onClick={() => {
            setSelectedWires(new Set());
            onCanvasAction({ type: "clear-wires" });
          }}>清空导线，自己接线</button>}
          <button className="danger" onClick={formal ? onCanvasReset : clearAll} type="button">{formal ? "重置实验" : "清空"}</button>
        </div>
        {boardNotice && <p className="ff-board-notice" role="status">{boardNotice}</p>}
        {memoryBoard && <div className="ff-wire-tools">
          <div className="ff-wire-groups" role="group" aria-label="按用途查看导线">
            <button aria-pressed={wireGroup === "all"} onClick={() => setWireGroup("all")} type="button">全部</button>
            {Object.entries(MEMORY_WIRE_GROUPS).map(([id, { label, color }]) => (
              <button key={id} aria-pressed={wireGroup === id} onClick={() => setWireGroup(id)} type="button">
                <span className="ff-wire-key" style={{ background: color }} aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          <span className="ff-wire-help">
            {focusedDevice ? `${focusedDevice.label || focusedDevice.id}${focusedName ? `.${focusedName}` : ""} · ${levelText(result.pinValue(focusedPin.comp, focusedPin.pin))}`
              : "指向引脚或选中导线，可追踪它连到哪。虚线为高阻。"}
          </span>
        </div>}

        <div
          className={`ff-canvas${memoryBoard ? " ff-canvas-memory" : ""}`}
          ref={tourCanvasRef}
          onPointerMove={memoryBoard ? tracePointedPin : undefined}
          onPointerLeave={memoryBoard ? () => setHoveredPin(null) : undefined}
          onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
          onDrop={handleDrop}
          style={{ "--ff-canvas-height": typeof height === "number" ? `${height}px` : height }}
        >
          {circuit.components.length === 0 ? (
            <div className="ff-canvas-empty">
              <strong>画布是空的</strong>
              <span>从左边「实验设备」拖一个器件进来，或点一下器件名放在画布中央</span>
            </div>
          ) : null}
          <ReactFlow
            autoPanOnNodeDrag={!formal}
            nodeClickDistance={4}
            nodeDragThreshold={4}
            connectionMode={ConnectionMode.Loose}
            connectOnClick={!wiringHelp}
            deleteKeyCode={["Delete", "Backspace"]}
            edges={preview ? [...edges, preview] : edges}
            fitView
            fitViewOptions={{ padding: 0.13, minZoom: formal ? 0.15 : 1, maxZoom: 1.25 }}
            minZoom={0.15}
            nodes={positionedNodes}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onConnect={onConnect}
            connectionLineStyle={nextWireColor ? { stroke: WIRE_COLORS[nextWireColor], strokeWidth: 2.5 } : undefined}
            onEdgesChange={onEdgesChange}
            onEdgesDelete={onEdgesDelete}
            onNodeClick={(event, node) => { setSelectedId(node.id); onSelectDevice?.(node.id); }}
            onNodeDragStart={memoryBoard ? () => setHoveredPin(null) : undefined}
            onNodeDragStop={onNodeDragStop}
            onNodesChange={onNodesChange}
            onNodesDelete={onNodesDelete}
            onPaneClick={() => { setSelectedId(null); onSelectDevice?.(null); }}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#d6e0e9" gap={16} />
            <Controls showInteractive={false} />
          </ReactFlow>
          {tourLabId ? <DeviceTourOverlay labId={tourLabId} containerRef={tourCanvasRef} onFinish={() => {}} /> : null}
        </div>
      </div>

      <LabDrawer id="ff-inspector" className="ff-inspector" label="观测面板" open={showInspector} onClose={() => setShowInspector(false)} closeLabel="收起观测面板">
        <section>
          <h4>状态</h4>
          <div className={`ff-status ${powered ? "ok" : "off"}`}>{powered ? "电源已合，可以操作" : "电源未合，导线全为高阻"}</div>
          {result.conflicts.length ? (
            <div className="ff-status bad">有 {result.conflicts.length} 处短路冲突（多个器件同时驱动同一根线）</div>
          ) : null}
          {result.floating.length ? (
            <button className="ff-link" onClick={() => setShowFloating((value) => !value)} type="button">
              有 {result.floating.length} 个引脚悬空（按 0 参与运算）{showFloating ? " ▾" : " ▸"}
            </button>
          ) : null}
          {showFloating && result.floating.length ? (
            <p className="ff-floating-list">{result.floating.join("、")}</p>
          ) : null}
          {/* 引脚探针：三档数量常显（接通 / 已接但无电平 / 悬空），逐脚明细随开关显示。 */}
          <section className="ff-probe" aria-label="引脚探针">
            <h4>引脚探针</h4>
            <div className="ff-probe-counts">
              <span data-probe="live">接通 {probeCounts.live}</span>
              <span data-probe="dead">已接未通 {probeCounts.dead}</span>
              <span data-probe="off">悬空 {probeCounts.off}</span>
            </div>
            {probeOn ? <ul className="ff-probe-list">
              {probeRows.length === 0 ? <li>画布上还没有器件引脚。</li> : probeRows.map(row => (
                <li key={row.key} data-connection={row.connection} title={row.peers.length ? `连到 ${row.peers.join("、")}` : "没接进网络"}>
                  <strong>{row.pin}</strong><span>{row.level}</span><em>{row.connection === "live" ? "已接通" : row.connection === "dead" ? "已接未通电" : "悬空"}</em>
                </li>
              ))}
            </ul> : <p className="ff-probe-off">探针已关：只统计三档数量，逐脚明细暂不显示。</p>}
          </section>
          {formal && (lampVisible || registerReadout.length > 0 || microAddress !== null) ? (
            <div className="ff-readout">
              {lampVisible ? <div className="ff-lamp-readout">
                <span>{canvasRun.labId === "dsvlab-alu" ? "F7～F0" : "D7～D0"}</span>
                <code>{lampBinary.replace(/[^01]/g, "–")}</code>
                <em>{lampValue === null ? "含高阻" : `${hex8(lampValue)}H`}</em>
              </div> : null}
              {registerReadout.length && canvasRun.labId !== "dsvlab-alu" ? <p className="ff-register-readout">
                {registerReadout.map(([label, value]) => `${label} ${value == null ? "高阻" : `${hex8(value)}H`}`).join(" · ")}
              </p> : null}
              {microAddress !== null ? <p className="ff-register-readout">µA {addressLabel(microAddress)}</p> : null}
            </div>
          ) : null}
        </section>

        <section>
          <h4>选中器件</h4>
          {selected ? (
            <div className="ff-detail">
              <strong>{PALETTE_TITLE[selected.type] ?? selected.type}</strong>
              <small>{selected.id}</small>
              <div className="ff-pin-grid">
                {blueprintOf(selected.type).pins.map((pin, index) => (
                  <span className={`ff-pin-cell lv-${String(result.pinValue(selected.id, index)).replace("Z", "z")}`} key={`${pin.name}-${index}`}>
                    <em>{String(pin.name).replace(/^-/, "") || "·"}</em>
                    <b>{result.pinValue(selected.id, index) === "Z" ? "–" : result.pinValue(selected.id, index)}</b>
                  </span>
                ))}
              </div>
            </div>
          ) : <p className="ff-empty">点画布上的器件查看每个引脚的电平</p>}
        </section>

        <section>
          <h4>操作记录</h4>
          <ol className="ff-log">
            {formal ? canvasRun.history.slice(-14).reverse().map((entry, index) => <li key={index}>{entry}</li>)
              : log.slice(0, 14).map((entry) => <li key={entry.id}>{entry.text}</li>)}
            {log.length === 0 ? <li className="ff-empty">还没有操作</li> : null}
          </ol>
        </section>
      </LabDrawer>

      <MemoryDialog
        circuit={circuit}
        memories={memories}
        onClose={() => setMemoryOpen(false)}
        onWrite={formal ? undefined : (id, address, value) => commit(writeCell(circuit, id, address, value), { note: `存储单元 ${address.toString(16).toUpperCase().padStart(2, "0")}H ← ${value.toString(16).toUpperCase().padStart(2, "0")}H`, evidence: "memoryWrites" })}
        open={memoryOpen}
      />
    </div>
  );
}

export function FreeformLab(props) {
  return (
    <ReactFlowProvider>
      <FreeformLabInner {...props} />
    </ReactFlowProvider>
  );
}

export default FreeformLab;
