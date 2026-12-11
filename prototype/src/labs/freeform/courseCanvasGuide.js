import { DATAPATH_ANSWER_KEY, MICRO_FIELDS } from "../datapathLab.js";
import { blueprintOf } from "./devices.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES } from "./presets.js";

const enter = {
  title: "准备电路",
  actions: [
    "看画布左上方的总电源。按钮显示「合上电源」，就表示现在还没通电。",
    "想自己接线，点画布上方的「接线向导」。按画布标出的蓝色起点、橙色终点，一根一根接。点「示例接线（扣十分）」可以先看完整接法，但这 10 分接线分就不要了。",
    "要换颜色，先点那根线，再用工具栏的「所选导线颜色」。要拆线就按 Delete。",
  ],
  check: "看右上角的「引脚连通」。斜杠两边的数字相同，就可以点「下一步」。",
};
const powerOn = "点击画布左上方的「合上电源」，确认按钮变成「电源已合」。接下来，上拨是 1，下拨是 0。";
const report = {
  title: "核对并导出",
  actions: [
    "点击「前往实验记录」。对照画布上的读数，检查表里还有没有漏填的格子。",
    "在「原理说明」写下数据经过了哪些元件。在「实验总结」写下你看到了什么、遇到了什么问题。",
    "点击「提交并导出 PDF」。系统会把报告归到你所属的班级。",
  ],
  check: "如果提交按钮还是灰色，先看「实测进度」是否做满，再检查表格和报告必填项。",
  jump: "report",
};

const memoryWriteActions = switches => [
  `把 WE 拨到 1。只把 ${switches} 拨到 1，其余数据开关拨到 0。`,
  "先把 SW-BUS 拨到 0，再把 CE 拨到 0。点 P1 一次，把数据写进去。",
  "写完先把 CE 拨回 1，再把 SW-BUS 拨回 1。",
];

function memoryWriteStep(address, value, addressSwitches, dataSwitches) {
  return {
    title: `把 ${value}H 写到 ${address}H`,
    task: address === "02"
      ? "先用 P2 选址，再用 P1 写入。每次点脉冲前，想想总线上放的是地址还是数据。"
      : "自己决定开关和脉冲的顺序。怎样只改变 03H 单元，又保留前两个单元的内容？",
    actions: [
      `先确认 CE 显示 1。把 ${addressSwitches} 拨到 1，其余数据开关拨到 0。`,
      `把 SW-BUS 拨到 0，点 P2 一次。看到 AR 显示 Q=${address}H 后，把 SW-BUS 拨回 1。`,
      ...memoryWriteActions(dataSwitches),
    ],
    check: `点击画布上方的「查看存储器」。找到标着 ${address} 的格子，确认里面是 ${value}，然后关闭窗口。`,
    targets: ["P1", "P2", "RAM1", "AR", "SWCE", "SWOE", "SWE"],
  };
}

export const COURSE_CANVAS_GUIDES = {
  "dsvlab-alu": [
    { ...enter, targets: ["P1", "DR1", "U245S"], example: "点文字里的 P1，画布会高亮这个按钮。沿它的导线往另一端看，可以找到 DR1 的 CP 引脚。" },
    {
      title: "把 65H 放进 DR1",
      actions: [powerOn, "确认 MR 和 ALU-BUS 都显示 1，再把 SW-BUS 拨到 0。", "对照 SW7 到 SW0 的开关标签，依次拨成 01100101。", "点 DR1 旁的 P1 一次，把这组数存进 DR1。"],
      check: "看到 DR1 元件上显示 Q=65H，再点「下一步」。",
      targets: ["P1", "DR1", "SWSW", "SWD0", "SWD7"],
    },
    {
      title: "把 A7H 放进 DR2", probe: "latch",
      actions: ["保持 SW-BUS=0。把 SW7 到 SW0 依次拨成 10100111。先看 DR1。", "先选下方预测，再点 DR2 旁的 P2 一次。"],
      check: "比较两片寄存器的 Q。完成后把 SW-BUS 拨回 1。",
      targets: ["P2", "DR2", "SWSW", "SWD0", "SWD7"],
    },
    {
      title: "读回 A，试一次进位", probe: "carry",
      actions: ["确认 SW-BUS=1，设 ALU-BUS=0、M=0、Cn=1，S3～S0 全为 0。", "从 F7 到 F0 读灯，亮记 1，灭记 0。预测后只把 Cn 拨到 0。"],
      check: "比较最低两位。再把 Cn 拨回 1，核对八盏灯是否恢复。",
      targets: ["SWALU", "SWM", "SWC", "SWS0", "SWS3", "LED0", "LED7"],
    },
    {
      title: "读回 B，再比较两种模式", probe: "mode",
      task: "先用 M=1、S3～S0=1010 读回 B。再设 M=0、S3～S0=1001、Cn=1，手算最低位，预测后只拨 M。",
      actions: ["设 M=1、S3～S0=1010。比较 F7～F0 和 DR2。", "设 Cn=1、M=0、S3～S0=1001。手算 65H+A7H，读出低 8 位。", "先预测，再把 M 拨到 1，比较最低位。"],
      check: "两次读数分别记在 1001 行的算术列和逻辑列。",
      targets: ["SWM", "SWS0", "SWS3", "LED0", "LED1", "LEDC"],
    },
    {
      title: "采集两组运算结果",
      actions: ["确认 DR1 仍为 65H、DR2 仍为 A7H，Cn 显示 1。点击「前往实验记录」找到实测表。", "先看表格行首：每组 S3～S0 后面标着这组码的算式（0000 是 A，1001 是 A+B，0110 是 A−B−1）。拨开关前先确认这一行要做哪种运算。", "把 M 拨到 0。先把 S3～S0 拨成表格第一行的 0000，从 F7 到 F0 读灯，把看到的 8 个 0 或 1 填进这一行的「算术输出」。", "按照表格从上往下换 S3～S0，每换一组就读灯、填对应行。", "把 M 拨到 1，照表再做一遍。这次把结果填进同一行的「逻辑输出」。"],
      check: "两列共 32 格灯态填好后，先别急着提交——最后一格「减法结果」也要填，凑满 33/33 才会亮「提交并导出 PDF」；填完点「回到『跟着做』」继续第 7 步验证减法。",
      jump: "report",
      targets: ["SWM", "SWS0", "SWS1", "SWS2", "SWS3"],
    },
    {
      title: "验证 65H−A7H", probe: "subtract",
      task: "先用补码手算 65H−A7H，再设 M=0、S3～S0=0110、Cn=1。怎样让电路算出手算的差？",
      actions: ["把 M 拨到 0，Cn 拨到 1，S3～S0 依次拨成 0110。读一次灯。", "预测后把 Cn 拨到 0，再从 F7 到 F0 读灯。把本次灯态填入减法结果格。", "把补码或借位的计算过程写进「原理说明与减法手算」。"],
      check: "比较手算的低 8 位和减法结果格。若相差 1，复查进位输入。",
      jump: "report",
      targets: ["SWM", "SWC", "SWS0", "SWS1", "SWS2", "SWS3", "LED0", "LED7"],
    },
    report,
  ],
  "dsvlab-memory": [
    {
      ...enter,
      targets: ["RAM1", "AR", "P1", "P2"],
      example: "同一排开关要送两次数。先沿 74LS245 找到 AR，再从 AR 沿地址线找到 6116。左边 A 灯看地址，上方 D 灯看总线上的数。",
    },
    {
      title: "用 P2 选中 01H",
      actions: ["合上电源。让 DIR / AR 常态、LDAR 和 CE 都为 1。此时 6116 暂停读写。", "在 SW7～SW0 中只拨起 SW0。把 SW-BUS 拨到 0，让 74LS245 把 01H 送上总线。", "点 P2 一次，保持 SW-BUS=0。"],
      check: "AR 显示 Q=01H，地址灯只有 A0 亮。先预测，再拨起 SW4。",
      experiment: "address",
      targets: ["P2", "AR", "SWCE", "SWE", "SWLDAR", "SWD0", "SWD4"],
    },
    {
      title: "用 P1 把 11H 写到 01H",
      actions: ["确认 AR 显示 Q=01H、CE=1。只拨起 SW4、SW0，把 SW-BUS 拨到 0。", "WE 拨到 1，再把 CE 拨到 0。先比较总线和 01H 单元的值。", "点 P1 一次，再比较这两个值。把 CE 拨回 1，再把 SW-BUS 拨回 1。"],
      check: "点「查看存储器」，核对 01H 单元。WE 选择写模式，P1 经门电路给 6116 一个低有效写脉冲，数据才存进去。",
      experiment: "write",
      targets: ["P1", "RAM1", "SWOE", "SWCE", "SWE", "SWD4"],
    },
    memoryWriteStep("02", "12", "SW1", "SW4、SW1"),
    memoryWriteStep("03", "13", "SW1、SW0", "SW4、SW1、SW0"),
    {
      title: "重新选址，独立读回",
      actions: [
        "先读 01H。设 CE=1，数据开关只拨起 SW0。设 SW-BUS=0，点一次 P2。",
        "先让 SW-BUS=1，再设 WE=0、CE=0。从 D7 到 D0 读灯。预测后拨下 SW0，观察 D0。",
        "依次读 02H、03H。每次先设 CE=1，再选址、释放总线、读出。",
      ],
      check: "读回值应与写入值相同，实测进度应为 3/3。",
      experiment: "read",
      targets: ["AR", "P2", "RAM1", "SWE", "SWCE", "SWOE", "LED0", "LED7"],
    },
    report,
  ],
  "dsvlab-datapath": [
    {
      ...enter,
      title: "补接 13 个控制开关",
      actions: ["确认总电源按钮显示「合上电源」。数据线已经预接（进入时 110/129），还差 19 个引脚，集中在 13 个控制开关：S0～S3、M、Cn、LDAR、LDDR1、LDDR2、WE、T3、T4 及对应与门、或门。补满 129/129 才有接线分。", "点画布上方的「接线向导」。照右侧当前步骤，先点画布上标蓝的起点，再点标橙的终点。也可以直接从起点拖到终点。", "想看全部控制线时，点「查看控制引脚表」。想先看完整电路时，可点「示例接线（扣十分）」，接线分直接扣 10 分。"],
      check: "看到「引脚连通 129/129」再通电（进入时显示 110/129 是正常的）。",
      jump: "connections",
      targets: ["SWS0", "SWS3", "SWDR1", "SWDR2", "SWAR"],
    },
    {
      title: "找到 Start 和两排开关",
      actions: [powerOn, "确认 DIR 正向开关显示 1。点这里的 Start 链接，找到画布上的节拍发生器。", "如果表里给了数据或地址，就拨 SW7～SW0。其余开关照同一行的 0 和 1 来拨。", "下一步从表 4-2 的第一行开始。把第一行所有开关拨好后，再点画布上的 Start。"],
      check: "每实际点一次画布上的 Start，右侧实测记录里的周期数就会加 1。",
      targets: ["T1", "DIR", "SWD0", "SWD7", "SWEN_S", "SWEN_A"],
    },
    {
      title: "表 4-2 第 1、2 拍 · 同一条总线", probe: "address",
      actions: ["点「查看逐拍设置」。第 1 拍按表设 13 个控制开关，SW7～SW0 拨成 00000011。点一次 Start，确认 DR1=03H。", "先预测。第 2 拍改成 00000010，按表改变锁存开关，再点一次 Start。"],
      check: "比较 DR1 和 AR 的 Q，圈出两拍之间发生变化的两根控制线。",
      jump: "cycles", targets: ["DR1", "AR", "SWDR1", "SWAR", "T1"],
    },
    {
      title: "表 4-2 第 3 拍 · 找到第二个操作数", probe: "operand",
      task: "让 DR2 收到 02H 单元里的数据。哪些器件应释放总线？先预测，再按自己的方案拨开关。",
      actions: ["确认 AR=02H。点「查看存储器」记下 02H 的内容，关闭窗口。", "按表 4-2 第 3 拍设开关。保持 SW7～SW0 不动，让两片三态门关闭，CE=0、WE=0、LDDR2=1。点一次 Start。"],
      check: "核对 DR2 和 6116 的 02H 单元。若读数不符，检查 AR 和总线来源。",
      jump: "cycles", targets: ["AR", "RAM1", "DR2", "SWDR2", "T1"],
    },
    {
      title: "表 4-2 第 4 拍 · 写回后再看灯", probe: "sum",
      task: "把 DR1 和 DR2 相加，写回 DR1。动手前先算一次，再假设新值参与下一次加法，算第二次。",
      actions: ["保持 SW7～SW0 不动，按表 4-2 第 4 拍设置。确认 CE=1，只有运算器送数，只有 LDDR1 允许锁存。", "记录数据灯。先预测，再点一次 Start，保持开关原位。"],
      check: "把本拍总线采样、DR1 和此刻的数据灯分别与两次手算对照。",
      jump: "cycles", targets: ["DR1", "DR2", "T1", "LED0", "LED7", "SWEN_A"],
    },
    {
      title: "表 4-3 · 设计四拍减法与写回", probe: "writeback",
      task: "用四拍计算 17H−08H 并存入 00H。先写出每拍的来源、去向和 13 位微命令。最后一拍在点 Start 前后各看一次 00H。",
      actions: ["按表 4-3 每行设好开关后点一次 Start。第 1 拍 SW7～SW0 设 00010111，第 2 拍设 00001000，第 3 拍全拨 0。", "第 4 拍按表设置，确认 CE=0、WE=1。先预测，再点一次 Start。"],
      check: "点「查看存储器」，把 00H 的内容与手算的差对照，再检查 DR1、DR2 是否变化。",
      jump: "cycles", targets: ["DR1", "DR2", "AR", "RAM1", "SWCE", "SWOE", "T1"],
    },
    report,
  ],
  "dsvlab-cpu": [
    { ...enter, targets: ["U_CTRL", "U_uAR", "T1"], example: "点文字里的 74LS175 找到微地址显示位置，再点节拍发生器找到画布上的 Start。" },
    {
      title: "清零并预测取指顺序",
      actions: [powerOn, "确认 CE/OE 和 CLR 都显示 0。把 IR7、IR6、IR5 也都拨到 0。", "点「填写取指顺序预测」。在输入框里写下你预计会依次看到哪些微地址。"],
      check: "先确认 74LS175 显示 µA=00。写好预测后，回到「跟着做」点「下一步」。",
      jump: "prediction",
      targets: ["SWCE", "SWMR", "U_uAR", "IR2", "IR1", "IR0"],
    },
    {
      title: "验证取指与第一次分支", probe: "fetch",
      actions: ["设 CLR=1，IR7～IR5 保持 000。每点一次 Start，记下 74LS175 的微地址。走到 03 暂停。", "看控制字第 4 位 P(1)。先预测，再逐次点 Start，直到回到 02。"],
      check: "微地址按八进制读。把实测路径和取指预测逐项对照。",
      targets: ["SWMR", "T1", "U_uAR", "U_CTRL", "LED4"],
    },
    {
      title: "ADD · 找到分支入口", probe: "add",
      task: "从 02 到 03，设 IR7～IR5=001。先推算下一地址，沿 ADD 分支走回 02。",
      actions: ["在 02 点一次 Start 到 03。把 IR7、IR6、IR5 依次拨成 0、0、1。", "预测后点 Start，一次记一个微地址。第一次回到 02 就停。"],
      check: "从 03 起数这条路径用了几拍，留给 JMP 作比较。",
      targets: ["IR2", "IR1", "IR0", "U_uAR", "T1", "LED4"],
    },
    {
      title: "STA · 找出真正写数据的一拍", probe: "store",
      task: "在 03 设 IR7～IR5=010。先预测写入时机，再追踪每条微指令的第 17、16 位。",
      actions: ["从 02 点一次 Start 到 03。把 IR7、IR6、IR5 依次拨成 0、1、0。", "每次点 Start 前，先记下当前微地址和 CE、WE 两位。回到 02 就停。"],
      check: "CE=0 选中存储器，WE=1 表示写。找出同时满足这两个条件的微地址。",
      targets: ["IR2", "IR1", "IR0", "U_uAR", "T1", "LED17", "LED16", "LED15"],
    },
    {
      title: "JMP · 比较微程序长度", probe: "jump",
      task: "在 03 设 IR7～IR5=011。先预测，再走到 02。比较 JMP 和 ADD 用到的微周期数。",
      actions: ["从 02 点一次 Start 到 03，把 IR7、IR6、IR5 依次拨成 0、1、1。", "从 03 开始计数，点一次 Start 记一拍。回到 02 后再点一次，让记录包含 02 这一行。"],
      check: "回到 02 就结束计数。再点一次 Start 后检查实测进度是否达到 4/4。",
      targets: ["IR2", "IR1", "IR0", "U_uAR", "T1"],
    },
    {
      title: "根据实测补表 7-2",
      actions: ["点「前往实验记录」，找到表 7-2。", "看每行最左边的微地址，把实测记录里同一地址的 24 个 0 或 1 填进去。你也可以点「填入实测」，再逐行对照。"],
      check: "每个控制字应有 24 位。用 03 和一条普通微指令说明，P(1) 怎样影响后继地址。",
      jump: "report",
      targets: ["U_CTRL", "LED0", "LED23"],
    },
    report,
  ],
};

const deviceBank = (prefix, count, start = 0) => Array.from({ length: count }, (_, index) => prefix + (start + index));
const dataSwitches = deviceBank("SWD", 8);
const numberedDataSwitches = Object.fromEntries(dataSwitches.map((id, index) => [`SW${index}`, id]));
const controlBits = deviceBank("SWS", 4);
const dataLamps = deviceBank("LED", 8);
const addressLamps = deviceBank("ALED", 8);
const instructionBits = deviceBank("IR", 3);
const deviceTerms = {
  "dsvlab-alu": {
    P1: "P1", P2: "P2", DR1: "DR1", DR2: "DR2", MR: "SWMR", M: "SWM", Cn: "SWC",
    "ALU-BUS": "SWALU", "SW-BUS": "SWSW", "数据开关三态门": "U245S",
    "SW7～SW0": dataSwitches, "SW7 到 SW0": dataSwitches, SW7: "SWD7", SW0: "SWD0",
    "S3～S0": controlBits, "F7～F0": dataLamps, "F7 到 F0": dataLamps, "数据灯": dataLamps,
  },
  "dsvlab-memory": {
    P1: "P1", P2: "P2", AR: "AR", "DIR / AR 常态": "DIR", LDAR: "SWLDAR", CE: "SWCE", WE: "SWOE", "SW-BUS": "SWE",
    "6116": "RAM1", "74LS245": "U245", "SW7～SW0": dataSwitches, ...numberedDataSwitches, "A0～A7": addressLamps, "地址灯": addressLamps, A0: "ALED0",
    "D7～D0": dataLamps, "D7 到 D0": dataLamps, D0: "LED0", "数据灯": dataLamps,
  },
  "dsvlab-datapath": {
    Start: "T1", "DIR 正向开关": "DIR", "SW7～SW0": dataSwitches, "S0～S3": controlBits,
    "74LS181": ["ALU_LO", "ALU_HI"], DR1: "DR1", DR2: "DR2", AR: "AR", "6116": "RAM1", CE: "SWCE", WE: "SWOE", "数据灯": dataLamps,
  },
  "dsvlab-cpu": {
    "控存 2716": "U_CTRL", "微地址寄存器 74LS175": "U_uAR", "74LS175": "U_uAR", "节拍发生器": "T1", Start: "T1",
    "CE/OE": "SWCE", CLR: "SWMR", "IR7～IR5": instructionBits, IR7: "IR2", IR6: "IR1", IR5: "IR0",
  },
};

export function guideDeviceMentions(labId, text) {
  const terms = deviceTerms[labId];
  if (!terms) return [text];
  const phrases = Object.keys(terms).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(?<![a-zA-Z0-9_])(${phrases.join("|")})(?![a-zA-Z0-9_])`, "g");
  return text.split(pattern).filter(Boolean).map(part => {
    const target = Object.hasOwn(terms, part) ? terms[part] : null;
    return target ? { text: part, ids: [target].flat() } : part;
  });
}

export function datapathGuideTables() {
  const { wires, components } = courseCanvasPreset("dsvlab-datapath");
  const devices = new Map(components.map(device => [device.id, device]));
  const connections = MICRO_FIELDS.map(field => {
    const id = DATAPATH_CONTROL_SWITCHES[field.key];
    const targets = wires.filter(wire => wire.a.comp === id || wire.b.comp === id).map(wire => {
      const end = wire.a.comp === id ? wire.b : wire.a;
      const device = devices.get(end.comp);
      const pin = blueprintOf(device.type).pins[end.pin];
      return { id: end.comp, label: `${device.label}的 ${pin.name || `第 ${end.pin + 1} 脚`}` };
    });
    return { key: field.key, signal: field.label, switchId: id, switchName: devices.get(id).label, targets };
  });
  const buses = ["03H", "02H", "08H", "0BH", "17H", "08H", "00H", "0FH"];
  const data = ["03H", "02H", "", "", "17H", "08H", "00H", ""];
  const cycles = Object.values(DATAPATH_ANSWER_KEY).flatMap((rows, index) => rows.map(({ action, micro }, offset) => ({
    table: index === 0 ? "4-2" : "4-3",
    step: offset + 1,
    switches: MICRO_FIELDS.map(field => micro[field.key]).join(""),
    action,
    data: data[index * 4 + offset],
    bus: buses[index * 4 + offset],
  })));
  return { connections, cycles };
}
