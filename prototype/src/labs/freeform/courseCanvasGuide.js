import { EXPECTED_BRANCHES } from "../cpuLab.js";
import { DATAPATH_ANSWER_KEY, MICRO_FIELDS } from "../datapathLab.js";
import { blueprintOf } from "./devices.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES } from "./presets.js";

const enter = {
  title: "准备电路",
  do: "先断电。第一次练习可以点「载入讲义参考电路」对照器件位置；自行接线时，从一个方形引脚拖到另一个引脚。需要拆线时，选中导线，按 Delete。",
  check: "看右上角的「引脚连通」，分子与分母相同后再通电。",
};
const report = {
  title: "核对并导出",
  do: "在画布旁核对实测表，用自己的话写下信号如何经过器件，以及实测与预期是否一致。选择班级后，点击「提交并导出 Word」。",
  check: "「实测进度」完成后，还要填完报告栏位，提交按钮才可用。",
  jump: "report",
};

export const COURSE_CANVAS_GUIDES = {
  "dsvlab-alu": [
    { ...enter, targets: ["P1", "DR1", "U245S"], example: "试着沿 P1 的引脚找出它接到 DR1 的 CP。脉冲沿着这根线触发锁存。" },
    {
      title: "把 65H 放进 DR1",
      do: "合上电源。MR 保持 1，ALU-BUS 保持 1，SW-BUS 拨到 0。把 SW7～SW0 拨成 01100101，再点 P1。",
      check: "DR1 显示 Q=65H。SW7 是最高位，SW0 是最低位。",
      targets: ["P1", "DR1", "SWSW", "SWD0", "SWD7"],
    },
    {
      title: "把 A7H 放进 DR2",
      do: "将 SW7～SW0 拨成 10100111，再点 P2。DR2 锁存后，把 SW-BUS 拨回 1，释放开关侧总线。",
      check: "DR1 保持 65H，DR2 显示 Q=A7H。",
      targets: ["P2", "DR2", "SWSW", "SWD0", "SWD7"],
    },
    {
      title: "用数据灯读回",
      do: "ALU-BUS 拨到 0，Cn 保持 1。M=0、S3～S0=0000 时读 DR1；M=1、S3～S0=1010 时读 DR2。",
      check: "两次数据灯应分别读到 65H、A7H。若提示冲突，先检查 SW-BUS 是否已经拨回 1。",
      targets: ["SWALU", "SWM", "SWC", "SWS0", "SWS3", "LED0", "LED7"],
    },
    {
      title: "采集两组运算结果",
      do: "保持 DR1=65H、DR2=A7H、Cn=1。M=0 测算术，M=1 测逻辑。每拨一组 S3～S0，从 F7 到 F0 读灯，将 8 位 0 或 1 填到对应格子。",
      check: "确认 32 个格子都已填写，再做下一步减法。后台会在提交后核对。",
      targets: ["SWM", "SWS0", "SWS1", "SWS2", "SWS3"],
    },
    {
      title: "验证 65H−A7H",
      do: "拨 M=0，S3～S0=0110，Cn=0。74LS181 会在 A−B−1 的基础上加 1。从数据灯读出低 8 位，用手算核对。",
      check: "把看到的 8 位灯态填在减法一行。用补码或借位手算核对，并在报告中说明计算过程。",
      targets: ["SWM", "SWC", "SWS0", "SWS1", "SWS2", "SWS3", "LED0", "LED7"],
    },
    report,
  ],
  "dsvlab-memory": [
    { ...enter, targets: ["RAM1", "AR", "P1", "P2"], example: "认清左侧 A0～A7 地址灯和上方 D7～D0 数据灯。P2 锁存地址，P1 写存储器。" },
    {
      title: "用 P2 选中 01H",
      do: "合上电源，DIR / AR 常态与 LDAR 保持 1。CE=1，SW-BUS=0，拨 SW7～SW0 为 00000001，点 P2，再把 SW-BUS 拨回 1。",
      check: "AR 显示 Q=01H，地址灯只有 A0 亮。此后改开关，AR 要等下一次 P2 才会变。",
      targets: ["P2", "AR", "SWCE", "SWE", "SWLDAR", "SWD0"],
    },
    {
      title: "用 P1 把 11H 写到 01H",
      do: "先拨 WE=1，再拨 CE=0。WE=1 时平台关闭 RAM 输出，避免与数据开关争用。把 SW7～SW0 拨成 00010001，打开 SW-BUS（0），点 P1。写完恢复 CE=1、SW-BUS=1。",
      check: "点工具栏「查看存储器」，01H 单元应显示 11。若写不进去，依次检查地址、CE、WE 和 SW-BUS。",
      targets: ["P1", "RAM1", "SWOE", "SWCE", "SWE", "SWD4"],
    },
    {
      title: "写完 02H、03H",
      do: "重复刚才的两步。先用 P2 锁存地址，再换数据、打开 SW-BUS、用 P1 写入。02H 写 12H，03H 写 13H。",
      check: "存储器窗口的 01H、02H、03H 应依次显示 11、12、13。",
      targets: ["P1", "P2", "RAM1", "AR", "SWD0", "SWD4"],
    },
    {
      title: "重新选址，独立读回",
      do: "每次先 CE=1、SW-BUS=0，拨地址并点 P2。随后关 SW-BUS（1），拨 WE=0、CE=0，从 D7～D0 读数据。对 01H～03H 各做一次。",
      check: "数据灯依次显示 11H、12H、13H，进度为 3/3。若出现冲突，检查 SW-BUS 是否已关。",
      targets: ["AR", "P2", "RAM1", "SWE", "SWCE", "SWOE", "LED0", "LED7"],
    },
    report,
  ],
  "dsvlab-datapath": [
    {
      ...enter,
      title: "补接 13 个控制开关",
      do: "电路已预接数据线。点「查看控制引脚表」，对照报告区把 13 个开关接到对应器件及逻辑门。S0～S3 各连到两片 74LS181。",
      check: "右上角的引脚连通数应补齐。一个控制开关可能需要接两根线。",
      jump: "connections",
      targets: ["SWS0", "SWS3", "SWDR1", "SWDR2", "SWAR"],
    },
    {
      title: "找到 Start 和两排开关",
      do: "合上电源，DIR 正向开关保持 1。SW7～SW0 用来给出数据或地址；其余 13 个开关设置微命令。每配好一行，点时序发生器的 Start 走一个周期。",
      check: "每点一次 Start，报告区的周期数应增加 1。",
      targets: ["T1", "DIR", "SWD0", "SWD7", "SWEN_S", "SWEN_A"],
    },
    {
      title: "表 4-2：读存储器并做加法",
      do: "照微命令表逐行拨码并点 Start。先送 03H 给 DR1，然后送地址 02H 给 AR，第三拍把 6116 的数据 08H 送给 DR2，第四拍让运算器经总线把结果写回 DR1。",
      check: "第四拍采样为 0BH，DR1 也应锁存 0BH。写回后运算器会按新操作数更新数据灯，以 DR1 和本拍采样核对。",
      jump: "cycles",
      targets: ["DR1", "AR", "RAM1", "DR2", "T1", "LED0", "LED7"],
    },
    {
      title: "表 4-3：做减法并写回",
      do: "先后送 17H 给 DR1、08H 给 DR2、00H 给 AR。第四拍按表设置减法和写使能，确认 CE=0、WE=1 后点 Start。",
      check: "打开「查看存储器」，00H 单元为 0F。数据灯亮出 0FH 后，还要核对存储器写入结果。",
      jump: "cycles",
      targets: ["DR1", "DR2", "AR", "RAM1", "SWCE", "SWOE", "T1"],
    },
    report,
  ],
  "dsvlab-cpu": [
    { ...enter, targets: ["U_CTRL", "U_uAR", "T1"], example: "找到控存 2716、微地址寄存器 74LS175 和节拍发生器。画布的 Start 已按讲义进入单步模式。" },
    {
      title: "清零并预测取指顺序",
      do: "把 CE/OE 开关保持 0，确保 CLR=0，合上电源。将 IR7、IR6、IR5 全拨到 0，先在实验记录中写下你预测的微地址顺序。",
      check: "74LS175 显示 µA=00。填好预测后才可点击 Start。",
      jump: "prediction",
      targets: ["SWCE", "SWMR", "U_uAR", "IR2", "IR1", "IR0"],
    },
    {
      title: "用 Start 验证取指",
      do: "CLR 拨到 1。逐次点节拍发生器的 Start，每拍观察当前微地址的变化，并对照报告区的实测轨迹。",
      check: "从 00 开始会经过 01，并看到 02→03→10→02。到了 02 再点一下可进入 03，准备观察下一次分支。",
      targets: ["SWMR", "T1", "U_uAR", "U_CTRL"],
    },
    {
      title: "逐拍检查三个分支",
      do: "在 03 的判别拍之前，把 IR7～IR5 依次设为 001、010、011。每换一组，从 03 起逐拍点 Start，看分支走完回到 02，再准备下一组。",
      check: Object.entries(EXPECTED_BRANCHES).map(([label, addresses]) => `${label} ${addresses.join("→")}`).join("。") + "。",
      targets: ["IR2", "IR1", "IR0", "U_uAR", "T1"],
    },
    {
      title: "根据实测补表 7-2",
      do: "在报告区的实测轨迹里找到待填微地址，把 24 位控制字抄入表 7-2，也可以点击「填入实测」。",
      check: "每格正好 24 个 0 或 1。原表把 STA 的 12 后继印成了 15，按同一讲义的流程图和画布实测，应先到 14，再到 15。",
      jump: "report",
      targets: ["U_CTRL", "LED0", "LED23"],
    },
    report,
  ],
};

export function datapathGuideTables() {
  const { wires, components } = courseCanvasPreset("dsvlab-datapath");
  const devices = new Map(components.map(device => [device.id, device]));
  const connections = MICRO_FIELDS.map(field => {
    const id = DATAPATH_CONTROL_SWITCHES[field.key];
    const targets = wires.filter(wire => wire.a.comp === id || wire.b.comp === id).map(wire => {
      const end = wire.a.comp === id ? wire.b : wire.a;
      const device = devices.get(end.comp);
      const pin = blueprintOf(device.type).pins[end.pin];
      return `${device.label}的 ${pin.name || `第 ${end.pin + 1} 脚`}`;
    });
    return { key: field.key, signal: field.label, switchName: devices.get(id).label, targets: targets.join("、") };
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
