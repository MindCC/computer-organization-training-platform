import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  ConnectionMode,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { FreeformDeviceNode } from "./DeviceNode.jsx";
import { DatasheetDrawer } from "./DatasheetDrawer.jsx";
import { GuideWire } from "./GuideWire.jsx";
import { MemoryDialog } from "./MemoryDialog.jsx";
import { MemoryWire } from "./MemoryWire.jsx";
import { TimeScope } from "./TimeScope.jsx";
import { WiringGuide } from "./WiringGuide.jsx";
import { buildWiringGuide, guideProgress, stepSignals } from "../../labs/freeform/wiringGuide.js";
import { addressLabel } from "../../labs/cpuLab.js";
import { hex8 } from "../../labs/chips.js";
import { memoryLane, memorySignal, MEMORY_WIRE_GROUPS } from "../../labs/freeform/memoryWiring.js";
import { componentProbe, CONNECTION_TEXT, probeSummary } from "../../labs/freeform/pinProbe.js";
import { courseCanvasPreset } from "../../labs/freeform/presets.js";
import {
  circuitFileName, loadGuard, packCircuitText, unpackCircuitText,
} from "../../labs/freeform/serializeLabCircuit.js";
import { cycleSummary, timersOf } from "../../labs/freeform/timeScope.js";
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
  simulate,
  toggleClock,
  toggleSwitch,
  writeCell,
} from "../../labs/freeform/engine.js";

const nodeTypes = { device: FreeformDeviceNode };
const edgeTypes = { memory: MemoryWire, guide: GuideWire };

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

function FreeformLabInner({ initialCircuit, presetCircuit, height = 620, onCircuitChange, storageKey = "freeform-lab", labId, canvasRun, onCanvasAction, onCanvasReset, onImportLayout, guide, guideTargets }) {
  const [practiceCircuit, setCircuit] = useState(() => initialCircuit ?? createCircuit());
  const [practiceResult, setResult] = useState(() => simulate(practiceCircuit));
  const circuit = canvasRun?.circuit ?? practiceCircuit;
  const result = canvasRun?.result ?? practiceResult;
  const formal = Boolean(canvasRun);
  const memoryBoard = canvasRun?.labId === "dsvlab-memory";
  const [selectedId, setSelectedId] = useState(null);
  const [selectedWires, setSelectedWires] = useState(() => new Set());
  const [wireGroup, setWireGroup] = useState("all");
  const [hoveredPin, setHoveredPin] = useState(null);
  const [log, setLog] = useState([]);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [showFloating, setShowFloating] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [showProbe, setShowProbe] = useState(true);
  // 接线指引：默认在空白画布时打开，学生已经有线时先给器件栏
  const [guideStepId, setGuideStepId] = useState(null);
  const [showGhost, setShowGhost] = useState(true);
  const [pane, setPane] = useState(null);
  const flow = useReactFlow();
  const wrapperRef = useRef(null);
  const selectedWire = circuit.wires.find(wire => selectedWires.has(wire.id));
  const focusedPin = hoveredPin ?? selectedWire?.a;
  const selectedNet = selectedWire ? result.netOf.get(`${selectedWire.a.comp}#${selectedWire.a.pin}`) : undefined;
  const hoverNet = memoryBoard && hoveredPin ? result.netOf.get(`${hoveredPin.comp}#${hoveredPin.pin}`) : undefined;
  // 悬停只临时高亮该网络；只有明确选中导线时才淡化其他线，避免鼠标划过引脚时导线成片变淡
  const activeNet = hoverNet ?? selectedNet;
  const muteNet = selectedNet;
  const devices = useMemo(() => new Map(circuit.components.map(device => [device.id, device])), [circuit.components]);
  const focusedDevice = focusedPin ? devices.get(focusedPin.comp) : undefined;
  const focusedName = focusedDevice ? blueprintOf(focusedDevice.type).pins[focusedPin.pin]?.name : undefined;
  /** 操作证据：判分要确认“电路真跑过”，光摆器件不算。 */
  const activityRef = useRef({ clockSteps: 0, edges: 0, switches: 0, pulses: 0, timerSteps: 0, memoryWrites: 0 });
  const activity = useCallback(() => ({ ...activityRef.current }), []);

  /* ---------------------------------------------------------- 接线指引 */
  // 指引直接从参考电路推导：参考电路的每一根线 = 一步
  const wiringGuide = useMemo(() => {
    if (!presetCircuit) return null;
    try {
      return buildWiringGuide(presetCircuit(), labId);
    } catch {
      return null;
    }
  }, [presetCircuit, labId]);
  const guideState = useMemo(() => guideProgress(wiringGuide, circuit), [wiringGuide, circuit]);
  // 每一根线是“接通有电平”还是“接了但没驱动”：引导学生先合电源、先接上游，而不是反复拆线
  const guideSignals = useMemo(() => stepSignals(wiringGuide, guideState, result), [wiringGuide, guideState, result]);
  // 讲义操作：接线还没做完就停在「接线指引」，接完了再看讲义步骤；空白画布也先给指引
  const wiringPending = Boolean(wiringGuide) && guideState.count < guideState.total;
  const activePane = pane ?? (wiringPending ? "guide" : guide || circuit.wires.length ? "devices" : "guide");
  const activeGuideStep = guideStepId
    ? wiringGuide?.steps.find(item => item.id === guideStepId) ?? guideState.next
    : guideState.next;
  // 参考器件编号 → 画布器件编号：学生自己拖器件也能对上
  const guideEndpoints = useMemo(() => {
    if (!activeGuideStep) return null;
    const map = guideState.mapping;
    return [
      { comp: map.get(activeGuideStep.from.comp) ?? activeGuideStep.from.comp, pin: activeGuideStep.from.pin },
      { comp: map.get(activeGuideStep.to.comp) ?? activeGuideStep.to.comp, pin: activeGuideStep.to.pin },
    ];
  }, [activeGuideStep, guideState.mapping]);
  const guidePinMap = useMemo(() => {
    const map = new Map();
    for (const end of guideEndpoints ?? []) {
      if (!map.has(end.comp)) map.set(end.comp, new Set());
      map.get(end.comp).add(end.pin);
    }
    return map;
  }, [guideEndpoints]);
  const focusGuideStep = useCallback((step) => {
    if (!step) return;
    setGuideStepId(step.id);
    const a = guideState.mapping.get(step.from.comp) ?? step.from.comp;
    const b = guideState.mapping.get(step.to.comp) ?? step.to.comp;
    setTimeout(() => {
      void flow.fitView({ nodes: [{ id: a }, { id: b }], padding: 0.55, duration: 320, maxZoom: 1.5 });
    }, 30);
  }, [flow, guideState.mapping]);
  /** 一键把参考电路的器件摆上画布（位置/标号/开关初始态都照讲义），但不接线。 */
  const guideSkeleton = useCallback(() => {
    if (!wiringGuide) return null;
    return { ...wiringGuide.reference, wires: [], powered: false };
  }, [wiringGuide]);


  useEffect(() => {
    if (!guideTargets) return;
    const nodes = guideTargets.map(id => ({ id }));
    void flow.fitView({ nodes: nodes.length ? nodes : undefined, padding: nodes.length ? 0.28 : 0.13, duration: 220, maxZoom: 1.25 });
  }, [flow, guideTargets]);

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

  const placeGuideDevices = useCallback(() => {
    const skeleton = guideSkeleton();
    if (!skeleton) return;
    commit(skeleton, { note: `按指引摆放 ${skeleton.components.length} 个器件，还没接线` });
    setPane("guide");
    setTimeout(() => { void flow.fitView({ padding: 0.12, duration: 260 }); }, 80);
  }, [commit, flow, guideSkeleton]);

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
        // 开关/脉冲/时钟的外观取器件自身状态，断电时也能看出拨动结果
        stateOn: component.state?.on === 1 || component.state?.level === 1,
        focusedPins: memoryBoard && activeNet !== undefined ? new Set(blueprint.pins.flatMap((pin, index) =>
          result.netOf.get(`${component.id}#${index}`) === activeNet ? [index] : [])) : undefined,
        guidePins: guidePinMap.get(component.id),
        // 引脚探针：每个脚的“悬空 / 已接线无电平 / 接通”与悬停文案
        pins: showProbe ? componentProbe(result, component) : undefined,
        label: component.label,
        readout,
        guided: guideTargets?.includes(component.id),
        onToggle: () => formal ? onCanvasAction({ type: "switch", id: component.id })
          : commit(toggleSwitch(circuit, component.id), { note: `开关 ${component.id} 切换`, evidence: "switches" }),
        onPulse: (on) => commit(firePulse(circuit, component.id, on), { note: `${component.id} ${on ? "按下" : "释放"}`, evidence: on ? "pulses" : undefined }),
        onFire: formal ? () => onCanvasAction({ type: "pulse", id: component.id }) : undefined,
        onStart: formal && blueprint.behavior === "sequeTimer" ? () => onCanvasAction({ type: "start", id: component.id }) : undefined,
      },
    };
  }), [circuit, result, selectedId, commit, formal, onCanvasAction, memoryBoard, activeNet, guideTargets, guidePinMap, showProbe]);

  // 节点位置由 React Flow 自己管理（拖动时只更新被拖的那个节点），
  // 避免每帧把位置写回 React state 导致整块画布全部重渲染。
  const [flowNodes, setFlowNodes] = useState(nodes);
  useEffect(() => {
    setFlowNodes(nodes);
  }, [nodes]);

  const onNodesChange = useCallback((changes) => {
    setFlowNodes((current) => applyNodeChanges(changes, current));
  }, []);

  const edges = useMemo(() => circuit.wires.map((wire) => {
    const start = result.pinValue(wire.a.comp, wire.a.pin);
    const stroke = start === 1 ? "#e2564f" : start === 0 ? "#2f9e5f" : start === "X" ? "#ef9c1e" : "#b9c4cf";
    const selected = selectedWires.has(wire.id);
    let next = {
      type: "smoothstep",
      style: { stroke: selected ? "#a25501" : stroke, strokeWidth: selected ? 4 : start === "Z" ? 1.5 : 2.4, strokeDasharray: start === "Z" ? "5 4" : undefined },
    };
    if (memoryBoard) {
      const [from, to] = [wire.a, wire.b].map(end => {
        const device = devices.get(end.comp);
        return { device, name: blueprintOf(device.type).pins[end.pin].name };
      });
      const signals = [memorySignal(from.device.id, from.name), memorySignal(to.device.id, to.name)];
      const signal = signals.find(item => item.group !== "control") ?? signals[0];
      const net = result.netOf.get(`${wire.a.comp}#${wire.a.pin}`);
      const highlighted = activeNet !== undefined && activeNet === net;
      const muted = muteNet !== undefined ? muteNet !== net : wireGroup !== "all" && signal.group !== wireGroup;
      next = {
        type: "memory",
        data: { ...signal, lane: memoryLane(from, to) },
        ariaLabel: `${MEMORY_WIRE_GROUPS[signal.group].label} ${from.device.label} ${from.name} 至 ${to.device.label} ${to.name}，${levelText(start)}`,
        domAttributes: { "data-wire-group": signal.group, "data-wire-highlighted": String(highlighted), "data-wire-muted": String(muted) },
        style: {
          stroke: start === "X" ? "#be2c38" : MEMORY_WIRE_GROUPS[signal.group].color,
          strokeWidth: highlighted || selected ? 3 : 1.55,
          opacity: muted ? 0.16 : start === "Z" && !highlighted ? 0.68 : 1,
          strokeDasharray: start === "Z" ? "5 3" : undefined,
        },
      };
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
  }), [circuit.wires, result, selectedWires, memoryBoard, devices, activeNet, muteNet, wireGroup]);

  // 指引虚影线：告诉学生“这根线该从哪个脚连到哪个脚”，不可选中、不参与电路
  const flowEdges = useMemo(() => {
    if (!showGhost || !guideEndpoints) return edges;
    const ids = new Set(circuit.components.map(item => item.id));
    const [a, b] = guideEndpoints;
    if (!ids.has(a.comp) || !ids.has(b.comp)) return edges;
    return [...edges, {
      id: "__guide-wire__",
      type: "guide",
      source: a.comp,
      sourceHandle: String(a.pin),
      target: b.comp,
      targetHandle: String(b.pin),
      selectable: false,
      deletable: false,
      focusable: false,
      data: {},
    }];
  }, [circuit.components, edges, guideEndpoints, showGhost]);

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
    // 选中导线时把器件选中态清掉，否则按 Delete 会把残留选中的器件一起删掉
    if (selection.some(change => change.selected)) setSelectedId(null);
  }, []);

  function tracePointedPin(event) {
    const handle = event.target.closest?.(".ff-handle");
    const comp = handle?.dataset.nodeid;
    const pin = Number(handle?.dataset.handleid);
    setHoveredPin(current => {
      if (!comp || !Number.isInteger(pin)) return null;
      return current?.comp === comp && current.pin === pin ? current : { comp, pin };
    });
  }

  const onNodeDragStop = useCallback((event, node) => {
    if (formal) onCanvasAction({ type: "move", id: node.id, ...node.position });
    else setCircuit((current) => moveComponent(current, node.id, node.position.x, node.position.y));
  }, [formal, onCanvasAction]);

  const onConnect = useCallback((connection) => {
    if (connection.source === null || connection.target === null) return;
    const a = { comp: connection.source, pin: Number(connection.sourceHandle) };
    const b = { comp: connection.target, pin: Number(connection.targetHandle) };
    setGuideStepId(null);
    if (formal) { onCanvasAction({ type: "connect", a, b }); return; }
    const nameOf = (compId, pin) => {
      const component = circuit.components.find((item) => item.id === compId);
      return blueprintOf(component.type).pins[pin]?.name || "引脚";
    };
    commit(addWire(circuit, a, b), { note: `${a.comp}.${nameOf(a.comp, a.pin)} ↔ ${b.comp}.${nameOf(b.comp, b.pin)}` });
    setGuideStepId(null);
  }, [circuit, commit, formal, onCanvasAction]);

  const onNodesDelete = useCallback((deleted) => {
    if (formal) return;
    let next = circuit;
    for (const node of deleted) next = removeComponent(next, node.id);
    commit(next, { note: `删除 ${deleted.length} 个器件` });
  }, [circuit, commit, formal]);

  /** 拆线的唯一出口：工具栏按钮、Delete 键、React Flow 自带删除都走这里。 */
  const dropWires = useCallback((ids) => {
    const targets = ids.filter(id => circuit.wires.some(wire => wire.id === id));
    setSelectedWires(new Set());
    setGuideStepId(null);
    if (!targets.length) return;
    if (formal) {
      for (const id of targets) {
        const wire = circuit.wires.find(item => item.id === id);
        if (wire) onCanvasAction({ type: "disconnect", a: wire.a, b: wire.b });
      }
      return;
    }
    let next = circuit;
    for (const id of targets) next = removeWire(next, id);
    commit(next, { note: `断开 ${targets.length} 根线` });
  }, [circuit, commit, formal, onCanvasAction]);

  const onEdgesDelete = useCallback((deleted) => {
    dropWires(deleted.map(edge => edge.id));
  }, [dropWires]);

  // 键盘删除兜底：焦点落在按钮/画布任意位置都能拆线（输入框里打字不拦）。
  useEffect(() => {
    function onKey(event) {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      if (!selectedWires.size) return;
      event.preventDefault();
      event.stopPropagation();
      dropWires([...selectedWires]);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dropWires, selectedWires]);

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
  /** 节拍观测：把 phase 变成 T1~T4 轨道，学生看得到自己走到第几拍。 */
  const timerList = useMemo(() => timersOf(circuit), [circuit]);
  const scope = useMemo(() => cycleSummary(canvasRun?.lastEdges ?? [], timerList), [canvasRun?.lastEdges, timerList]);
  /** 探针汇总：悬空/无驱动/接通三档数量，给工具栏与观测面板共用同一份口径。 */
  const probeRow = useMemo(() => probeSummary(result, circuit), [result, circuit]);
  /** 器件手册抽屉：手册跟着画布走，学生不用退出实验台去翻讲义 PDF。 */
  const [datasheetOpen, setDatasheetOpen] = useState(false);
  const presentTypes = useMemo(() => [...new Set(circuit.components.map(item => item.type))], [circuit.components]);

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
      const text = packCircuitText({ labId: labId ?? storageKey, circuit, title: storageKey });
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = circuitFileName(labId ?? storageKey);
      link.click();
      URL.revokeObjectURL(url);
      pushLog("已导出电路文件");
    } catch (error) {
      pushLog(`导出失败：${error.message}`);
    }
  }

  /** 从文件载入电路（教师发的 .json）。跨实验、坏文件都在这里被拦下，不会半途改画布。 */
  function importCircuit(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return window.alert("电路文件不能超过 2 MB。");
    const reader = new FileReader();
    reader.onerror = () => window.alert("无法读取电路文件。");
    reader.onload = () => {
      try {
        const loaded = unpackCircuitText(String(reader.result), { labId: labId ?? storageKey });
        if (formal) {
          onImportLayout(loaded.circuit);
          return;
        }
        const warning = loadGuard(circuit, loaded.circuit);
        if (warning) pushLog(`载入提示：${warning}`);
        commit(loaded.circuit, { note: `载入电路文件（${loaded.circuit.components.length} 个器件 / ${loaded.circuit.wires.length} 根线）` });
        setTimeout(() => flow.fitView({ padding: 0.12, duration: 260 }), 80);
      } catch (error) {
        if (formal) return window.alert(`无法载入接线：${error.message}`);
        pushLog(`载入失败：${error.message}`);
      }
    };
    reader.readAsText(file);
  }

  function autoWire() {
    pushLog("提示：从器件栏拖入器件，按住引脚拖到另一个引脚即可连线；点中导线后按 Delete 或点「断开选中导线」拆线。");
  }

  const guidePane = Boolean(wiringGuide) && activePane === "guide";
  const sidePaneLabel = guide ? "讲义步骤" : "器件";
  const palettePane = guide ?? (
    <>
      <div className="ff-palette-head">
        <strong>实验设备</strong>
        <small>{formal ? "在画布引脚之间拖线，点击元件操作" : "拖到画布，或点一下放中间"}</small>
      </div>
      {formal ? <>
        <p>开关、单脉冲和节拍发生器都在电路图上。</p>
        <p>点一下导线选中它，再按 Delete，或点上方「断开选中导线」拆线。</p>
      </> : PALETTE.map((group) => (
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
    </>
  );

  return (
    <div className={`ff-lab${showInspector ? " ff-observing" : ""}${guidePane ? " ff-guide-mode" : ""}`} ref={wrapperRef}>
      <aside aria-label={guidePane ? "接线指引" : guide ? "实验教程" : "实验器件"} className="ff-palette">
        {wiringGuide ? (
          <div className="ff-pane-tabs" role="tablist">
            <button
              aria-selected={guidePane}
              className={guidePane ? "is-active" : ""}
              onClick={() => setPane("guide")}
              role="tab"
              type="button"
            >
              接线指引 <em>{guideState.count}/{guideState.total}</em>
            </button>
            <button
              aria-selected={!guidePane}
              className={!guidePane ? "is-active" : ""}
              onClick={() => setPane("devices")}
              role="tab"
              type="button"
            >
              {sidePaneLabel}
            </button>
          </div>
        ) : null}
        {guidePane ? (
          <WiringGuide
            activeStepId={guideStepId}
            endpoints={guideEndpoints}
            guide={wiringGuide}
            signals={guideSignals}
            onLoadPreset={formal ? () => onCanvasAction({ type: "reference" }) : presetCircuit ? loadPreset : undefined}
            onPickStep={focusGuideStep}
            onPlaceDevices={formal ? undefined : placeGuideDevices}
            onToggleGhost={() => setShowGhost(value => !value)}
            progress={guideState}
            showGhost={showGhost}
          />
        ) : palettePane}
      </aside>

      <div className="ff-main">
        <div className="ff-toolbar">
          <button className={powered ? "ff-power on" : "ff-power"} onClick={() => setPower(!powered)} type="button">
            ⏻ {powered ? "电源已合" : "合上电源"}
          </button>
          {!formal && <><button onClick={stepTimer} type="button">节拍 +1</button>
          <button onClick={stepClock} type="button">时钟步</button>
          <button onClick={toggleAllClocks} type="button">脉冲翻转</button></>}
          {(!formal || memories.length > 0) && <button onClick={() => setMemoryOpen(true)} type="button">{formal ? "查看存储器" : "存储器读写"}{memories.length ? `（${memories.length}）` : ""}</button>}
          {formal ? <button className="ff-preset" onClick={() => { setSelectedWires(new Set()); onCanvasAction({ type: "reference" }); }} type="button">载入讲义参考电路</button>
            : <><button onClick={saveCircuit} type="button">保存电路</button>
          <button onClick={loadCircuit} type="button">载入电路</button>
          {presetCircuit ? <button className="ff-preset" onClick={loadPreset} type="button">载入讲义参考电路</button> : null}
          <button onClick={autoWire} type="button">怎么用？</button></>}
          <button onClick={exportCircuit} type="button">导出电路文件</button>
          <label className="ff-import">
            载入电路文件
            <input accept="application/json,.json" onChange={importCircuit} type="file" />
          </label>
          <button className="ff-datasheet-open" onClick={() => setDatasheetOpen(true)} type="button">器件手册</button>
          <span className="ff-toolbar-gap" />
          {selectedWires.size ? (
            <button className="danger" onClick={() => dropWires([...selectedWires])} type="button">
              断开选中导线（{selectedWires.size}）
            </button>
          ) : null}
          <button aria-expanded={showInspector} onClick={() => setShowInspector(value => !value)} type="button">观测面板</button>
          <button aria-pressed={showProbe} className={probeRow.counts.off && showProbe ? "ff-probe has-off" : "ff-probe"}
            onClick={() => setShowProbe(value => !value)} title="在引脚上标出悬空 / 已接线 / 接通"
            type="button">
            引脚探针{showProbe ? ` ${probeRow.counts.live}/${probeRow.total}` : " 已关"}
          </button>
          <button className="danger" onClick={formal ? onCanvasReset : clearAll} type="button">{formal ? "重置实验" : "清空"}</button>
        </div>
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

        {timerList.length ? (
          <TimeScope
            onStep={formal ? undefined : stepTimer}
            timer={timerList[0]}
            text={scope.text}
          />
        ) : null}

        <div
          className={`ff-canvas${memoryBoard ? " ff-canvas-memory" : ""}`}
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
            autoPanOnNodeDrag={false}
            autoPanOnConnect={false}
            connectionMode={ConnectionMode.Loose}
            deleteKeyCode={["Delete", "Backspace"]}
            edges={flowEdges}
            fitView
            fitViewOptions={{ padding: 0.13, minZoom: formal ? 0.15 : 1, maxZoom: 1.25 }}
            minZoom={0.15}
            nodes={flowNodes}
            nodesDraggable
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onConnect={onConnect}
            onEdgesChange={onEdgesChange}
            onEdgesDelete={onEdgesDelete}
            onNodeClick={(event, node) => setSelectedId(node.id)}
            onNodeDragStop={onNodeDragStop}
            onNodesChange={onNodesChange}
            onNodesDelete={onNodesDelete}
            onPaneClick={() => setSelectedId(null)}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#d6e0e9" gap={16} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>

      <aside className="ff-inspector" aria-label="观测面板" hidden={!showInspector}>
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
        </section>

        <section>
          <h4>引脚探针</h4>
          <div className="ff-probe-counts">
            <span className="ff-conn-live">接通 {probeRow.counts.live}</span>
            <span className="ff-conn-dead">已接线 · 无电平 {probeRow.counts.dead}</span>
            <span className="ff-conn-off">悬空 {probeRow.counts.off}</span>
          </div>
          {probeRow.off.length ? (
            <button className="ff-link" onClick={() => setShowProbe(value => !value)} type="button">
              {showProbe ? "在画布上收起探针标记" : "在画布上标出这些脚"}
            </button>
          ) : <p className="ff-empty">所有引脚都已接进网络</p>}
          {showProbe && probeRow.off.length ? (
            <p className="ff-floating-list">悬空：{probeRow.off.slice(0, 18).join("、")}{probeRow.off.length > 18 ? ` 等 ${probeRow.off.length} 个` : ""}</p>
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
            {(formal ? canvasRun.history : log).length === 0 ? <li className="ff-empty">还没有操作</li> : null}
          </ol>
        </section>
      </aside>

      <MemoryDialog
        circuit={circuit}
        memories={memories}
        onClose={() => setMemoryOpen(false)}
        onWrite={formal ? undefined : (id, address, value) => commit(writeCell(circuit, id, address, value), { note: `存储单元 ${address.toString(16).toUpperCase().padStart(2, "0")}H ← ${value.toString(16).toUpperCase().padStart(2, "0")}H`, evidence: "memoryWrites" })}
        open={memoryOpen}
      />

      <DatasheetDrawer
        onClose={() => setDatasheetOpen(false)}
        open={datasheetOpen}
        presentTypes={presentTypes}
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
