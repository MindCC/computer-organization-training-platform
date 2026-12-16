/** 讲义实验画布：把「接线向导」里待接的导线排成学生看得懂的顺序。
 *
 * 参考电路里导线的原始顺序是按位并排生成的（接完第 0 位，第 1 位又要跨半个画布），
 * 学生照单子接就会「东一根西一根」。这里改成按功能分段：
 *   数据开关 → 三态门 → 寄存器 → 运算器 → 灯，最后才接控制引脚；
 * 段内沿着引脚编号从 A0 扫到 A7，一片芯片接完再换下一片。
 */

const dataSwitch = id => /^SWD\d$/.test(id);
const has = (wire, id) => wire.a.comp === id || wire.b.comp === id;
const touches = (wire, ids) => ids.includes(wire.a.comp) || ids.includes(wire.b.comp);
const otherOf = (wire, ids) => (ids.includes(wire.a.comp) ? wire.b : wire.a);
const otherComp = (wire, ids) => otherOf(wire, ids).comp;

const ROUTES = {
  "dsvlab-alu": [
    {
      title: "数据开关 → 数据三态门（A0～A7）",
      goal: "把 8 位数据开关接到数据三态门输入端",
      why: "拨码开关给出 0/1 电平，三态门决定要不要送上总线。",
      side: "b", devices: ["U245S"],
      match: wire => touches(wire, ["U245S"]) && dataSwitch(otherComp(wire, ["U245S"])),
    },
    {
      title: "数据三态门 → DR1 的 D0～D7",
      goal: "让数据三态门的输出能写入 DR1",
      why: "DR1 要从 D 端接收总线数据；只有 P1 脉冲到来时它才锁存。",
      side: "b", devices: ["DR1"],
      match: wire => touches(wire, ["DR1"]) && otherComp(wire, ["DR1"]) === "U245S",
    },
    {
      title: "数据三态门 → DR2 的 D0～D7",
      goal: "让数据三态门的输出能写入 DR2",
      why: "DR2 同样从 D 端取数，由 P2 脉冲控制何时锁存。",
      side: "b", devices: ["DR2"],
      match: wire => touches(wire, ["DR2"]) && otherComp(wire, ["DR2"]) === "U245S",
    },
    {
      title: "DR1 → 181 的 A 端（低位 A0～A3，高位 A0～A3）",
      goal: "把 DR1 的 8 位值送到两片 181 的 A 端",
      why: "两片 181 各管 4 位：低位片接 DR1 的 Q0～Q3，高位片接 Q4～Q7。",
      side: "a", devices: ["DR1"],
      match: wire => touches(wire, ["DR1"]) && /^ALU\d$/.test(otherComp(wire, ["DR1"])),
    },
    {
      title: "DR2 → 181 的 B 端（低位 B0～B3，高位 B0～B3）",
      goal: "把 DR2 的 8 位值送到两片 181 的 B 端",
      why: "A、B 两个操作数都到位，181 才能做运算。",
      side: "a", devices: ["DR2"],
      match: wire => touches(wire, ["DR2"]) && /^ALU\d$/.test(otherComp(wire, ["DR2"])),
    },
    {
      title: "两片 181 级联与 Cn+4 进位灯",
      goal: "把低位片的进位接到高位片，并引出进位灯",
      why: "低位算出的 Cn+4 就是高位的进位输入，接上才算真正的 8 位运算；进位灯让人看清有没有进位。",
      side: "a", devices: ["ALU1", "ALU2"],
      match: wire => (has(wire, "ALU1") && has(wire, "ALU2"))
        || (touches(wire, ["ALU2"]) && otherComp(wire, ["ALU2"]) === "LEDC"),
    },
    {
      title: "181 的 F 端 → ALU 输出三态门",
      goal: "把 181 的运算结果接到输出三态门",
      why: "181 的 F 端一直有结果，但只有三态门被使能时才送到总线。",
      side: "b", devices: ["U245A"],
      match: wire => touches(wire, ["U245A"]) && /^ALU\d$/.test(otherComp(wire, ["U245A"])),
    },
    {
      title: "ALU 输出三态门 → F0～F7 灯",
      goal: "把运算结果送到 8 个指示灯",
      why: "灯接在三态门输出后，读到的是真正上总线的结果，而不是芯片内部的中间值。",
      side: "a", devices: ["U245A"],
      match: wire => touches(wire, ["U245A"]) && /^LED\d$/.test(otherComp(wire, ["U245A"])),
    },
    {
      title: "控制开关 S0～S3、M、Cn → 两片 181",
      goal: "把功能选择码送到两片 181",
      why: "S3～S0 决定做哪种运算，M 选算术还是逻辑，Cn 决定要不要额外进位。",
      side: "b", devices: ["ALU1", "ALU2"],
      pinOrder: ["S0", "S1", "S2", "S3", "M", "Cn"],
      match: wire => touches(wire, ["ALU1", "ALU2"])
        && ["SWS0", "SWS1", "SWS2", "SWS3", "SWM", "SWC"].includes(otherComp(wire, ["ALU1", "ALU2"])),
    },
    {
      title: "三态门方向与使能（DIR、SW-BUS、ALU-BUS）",
      goal: "接好两个三态门的方向与使能控制",
      why: "三态门只有使能时才驱动总线；方向错了会把数据挡在外面，使能同时打开还会打架。",
      side: "b", devices: ["U245S", "U245A"],
      match: wire => touches(wire, ["U245S", "U245A"])
        && ["DIR", "SWSW", "SWALU"].includes(otherComp(wire, ["U245S", "U245A"])),
      sequence: ["DIR>U245S", "SWSW>U245S", "DIR>U245A", "SWALU>U245A"],
    },
    {
      title: "寄存器清零（MR）与打入脉冲（P1、P2）",
      goal: "把清零开关和两个脉冲接到寄存器",
      why: "MR 把寄存器清零，P1/P2 的上升沿才真正把总线数据锁进 DR1/DR2。",
      side: "b", devices: ["DR1", "DR2"],
      match: wire => touches(wire, ["DR1", "DR2"])
        && ["SWMR", "P1", "P2"].includes(otherComp(wire, ["DR1", "DR2"])),
      sequence: ["SWMR>DR1", "P1>DR1", "SWMR>DR2", "P2>DR2"],
    },
  ],
  "dsvlab-memory": [
    {
      title: "数据开关 → 数据三态门（A0～A7）",
      goal: "把 8 位数据开关接到数据三态门输入端",
      why: "拨码开关给出 0/1 电平，三态门决定要不要送上总线。",
      side: "b", devices: ["U245"],
      match: wire => touches(wire, ["U245"]) && dataSwitch(otherComp(wire, ["U245"])),
    },
    {
      title: "数据三态门 → 地址寄存器 AR 的 D0～D7",
      goal: "让数据三态门的输出能写入地址寄存器 AR",
      why: "先送地址再送数据，靠同一个三态门分时完成。",
      side: "b", devices: ["AR"],
      match: wire => touches(wire, ["AR"]) && otherComp(wire, ["AR"]) === "U245",
    },
    {
      title: "数据三态门 → 6116 的数据口 IO0～IO7",
      goal: "让数据三态门的输出能送到 6116 的数据口",
      why: "6116 是双向数据口，写的时候由三态门驱动，读的时候由它自己驱动。",
      side: "b", devices: ["RAM1"],
      match: wire => touches(wire, ["RAM1"]) && otherComp(wire, ["RAM1"]) === "U245",
    },
    {
      title: "数据三态门 → D0～D7 灯",
      goal: "把总线上的数据显示在 8 个灯上",
      why: "灯显示的是总线电平，学生读到的是真值。",
      side: "a", devices: ["U245"],
      match: wire => touches(wire, ["U245"]) && /^LED\d$/.test(otherComp(wire, ["U245"])),
    },
    {
      title: "地址寄存器 → 6116 的地址口 A0～A7",
      goal: "把 AR 锁存的地址接到 6116 的地址端",
      why: "AR 记住地址，6116 按这个地址选中对应的存储单元。",
      side: "b", devices: ["RAM1"],
      match: wire => touches(wire, ["AR"]) && otherComp(wire, ["AR"]) === "RAM1",
    },
    {
      title: "地址寄存器 → A0～A7 灯",
      goal: "把地址显示在地址灯上",
      why: "地址灯让选址过程可见：锁存了什么地址，一看就知道。",
      side: "a", devices: ["AR"],
      match: wire => touches(wire, ["AR"]) && /^ALED\d$/.test(otherComp(wire, ["AR"])),
    },
    {
      title: "6116 的片选与读写选择（CE、WE）",
      goal: "接好片选与读写选择开关",
      why: "CE 决定芯片选不选中，WE 决定这次是读还是写。",
      side: "b", devices: ["RAM1"],
      match: wire => touches(wire, ["RAM1"]) && ["SWCE", "SWOE"].includes(otherComp(wire, ["RAM1"])),
      sequence: ["SWCE>RAM1", "SWOE>RAM1"],
    },
    {
      title: "写脉冲链：P1 → 写使能门 → 反相器 → 6116 的 -WE",
      goal: "搭出写脉冲通路：P1 经与门和反相器到 -WE",
      why: "6116 的 -WE 低有效：只有 P1 与 WE 同时满足，才产生一个真正的写脉冲。",
      side: "b", devices: ["GWE", "NWE"],
      match: wire => has(wire, "GWE") || has(wire, "NWE"),
      sequence: ["P1>GWE", "SWOE>GWE", "GWE>NWE", "NWE>RAM1"],
    },
    {
      title: "地址锁存链：P2 → 地址锁存使能门 → AR 的 CP",
      goal: "搭出地址锁存通路：P2 经与门到 AR 的 CP",
      why: "AR 只在 LDAR=1 且 P2 出现上升沿时锁存新地址。",
      side: "b", devices: ["GAR", "AR"],
      match: wire => has(wire, "GAR"),
      sequence: ["P2>GAR", "SWLDAR>GAR", "GAR>AR"],
    },
    {
      title: "方向控制（DIR）与三态门使能（SW-BUS）",
      goal: "接好方向与总线使能控制",
      why: "SW-BUS 打开时才把开关数据送总线；DIR 决定三态门传哪一边。",
      side: "b", devices: ["U245", "AR"],
      match: wire => touches(wire, ["U245", "AR"]) && ["DIR", "SWE"].includes(otherComp(wire, ["U245", "AR"])),
      sequence: ["DIR>U245", "SWE>U245", "DIR>AR"],
    },
  ],
  "dsvlab-datapath": [
    {
      title: "数据开关 → 数据开关 245（A0～A7）",
      goal: "把数据开关接到输入侧 245",
      why: "数据开关通过三态门挂到数据总线上。",
      side: "b", devices: ["U245B"],
      match: wire => touches(wire, ["U245B"]) && dataSwitch(otherComp(wire, ["U245B"])),
    },
    {
      title: "数据开关 245 → 数据总线（B0～B7）",
      goal: "把输入侧 245 的输出接到数据总线",
      why: "使能时这组 8 位就上总线，供各寄存器取用。",
      side: "a", devices: ["U245B"],
      match: wire => touches(wire, ["U245B"]) && otherComp(wire, ["U245B"]) === "BUS1",
    },
    {
      title: "运算器输出 245 → 数据总线（B0～B7）",
      goal: "把运算器结果接到数据总线",
      why: "运算结果只有经三态门上总线，才能被寄存器锁存。",
      side: "a", devices: ["U245A"],
      match: wire => touches(wire, ["U245A"]) && otherComp(wire, ["U245A"]) === "BUS1",
    },
    {
      title: "数据总线 → DR1 的 D0～D7",
      goal: "让 DR1 能从数据总线取数",
      why: "锁存允许与节拍同时满足时，DR1 才把总线上的值存下来。",
      side: "b", devices: ["DR1"],
      match: wire => touches(wire, ["DR1"]) && otherComp(wire, ["DR1"]) === "BUS1",
    },
    {
      title: "数据总线 → DR2 的 D0～D7",
      goal: "让 DR2 能从数据总线取数",
      why: "同 DR1，DR2 的锁存由 LDDR2 与节拍共同控制。",
      side: "b", devices: ["DR2"],
      match: wire => touches(wire, ["DR2"]) && otherComp(wire, ["DR2"]) === "BUS1",
    },
    {
      title: "数据总线 → AR 的 D0～D7",
      goal: "让 AR 能从数据总线取数",
      why: "AR 存地址，供 6116 选址。",
      side: "b", devices: ["AR"],
      match: wire => touches(wire, ["AR"]) && otherComp(wire, ["AR"]) === "BUS1",
    },
    {
      title: "数据总线 → 6116 的数据口 IO0～IO7",
      goal: "让 6116 的数据口挂到数据总线",
      why: "读的时候 6116 驱动总线，写的时候总线驱动它。",
      side: "b", devices: ["RAM1"],
      match: wire => touches(wire, ["RAM1"]) && otherComp(wire, ["RAM1"]) === "BUS1",
    },
    {
      title: "数据总线 → D0～D7 灯",
      goal: "把总线上的数据显示出来",
      why: "灯是观察窗口，用来核对每一拍的总线值。",
      side: "a", devices: ["BUS1"],
      match: wire => touches(wire, ["BUS1"]) && /^LED\d$/.test(otherComp(wire, ["BUS1"])),
    },
    {
      title: "DR1 → 181 的 A 端（低位 A0～A3，高位 A0～A3）",
      goal: "把 DR1 的 8 位值送到两片 181 的 A 端",
      why: "两片 181 各管 4 位：低位片接 DR1 的 Q0～Q3，高位片接 Q4～Q7。",
      side: "a", devices: ["DR1"],
      match: wire => touches(wire, ["DR1"]) && /^ALU_/.test(otherComp(wire, ["DR1"])),
    },
    {
      title: "DR2 → 181 的 B 端（低位 B0～B3，高位 B0～B3）",
      goal: "把 DR2 的 8 位值送到两片 181 的 B 端",
      why: "A、B 两个操作数都到位，181 才能做运算。",
      side: "a", devices: ["DR2"],
      match: wire => touches(wire, ["DR2"]) && /^ALU_/.test(otherComp(wire, ["DR2"])),
    },
    {
      title: "两片 181 级联（低位 Cn+4 → 高位 Cn）",
      goal: "把低位片的进位接到高位片",
      why: "级联后才是一个完整的 8 位 ALU。",
      side: "a", devices: ["ALU_LO", "ALU_HI"],
      match: wire => has(wire, "ALU_LO") && has(wire, "ALU_HI"),
    },
    {
      title: "181 的 F 端 → 运算器输出 245",
      goal: "把 181 的运算结果接到输出三态门",
      why: "运算结果要经三态门才能上总线。",
      side: "b", devices: ["U245A"],
      match: wire => touches(wire, ["U245A"]) && /^ALU_/.test(otherComp(wire, ["U245A"])),
    },
    {
      title: "地址寄存器 → 6116 的地址口 A0～A7",
      goal: "把 AR 锁存的地址接到 6116 的地址端",
      why: "AR 记住地址，6116 按这个地址选中对应的存储单元。",
      side: "b", devices: ["RAM1"],
      match: wire => touches(wire, ["RAM1"]) && otherComp(wire, ["RAM1"]) === "AR",
    },
    {
      title: "控制开关 S0～S3、M、Cn → 两片 181",
      goal: "把功能选择码送到两片 181",
      why: "S3～S0 决定做哪种运算，M 选算术还是逻辑，Cn 决定要不要额外进位。",
      side: "b", devices: ["ALU_LO", "ALU_HI"],
      pinOrder: ["S0", "S1", "S2", "S3", "M", "Cn"],
      match: wire => touches(wire, ["ALU_LO", "ALU_HI"])
        && ["SWS0", "SWS1", "SWS2", "SWS3", "SWM", "SWC"].includes(otherComp(wire, ["ALU_LO", "ALU_HI"])),
    },
    {
      title: "三态门方向与使能（DIR、-E）",
      goal: "接好两个三态门的方向与使能",
      why: "谁在驱动总线由 -E 决定，防止两个来源同时输出。",
      side: "b", devices: ["U245B", "U245A"],
      match: wire => touches(wire, ["U245B", "U245A"])
        && ["DIR", "SWEN_S", "SWEN_A"].includes(otherComp(wire, ["U245B", "U245A"])),
      sequence: ["SWEN_S>U245B", "DIR>U245B", "SWEN_A>U245A", "DIR>U245A"],
    },
    {
      title: "寄存器清零（DIR 常态 → MR）",
      goal: "把清零控制接到三个寄存器的 MR",
      why: "MR 拉低会把寄存器清零，这是新一条指令开始前的准备。",
      side: "b", devices: ["DR1", "DR2", "AR"],
      match: wire => touches(wire, ["DR1", "DR2", "AR"]) && otherComp(wire, ["DR1", "DR2", "AR"]) === "DIR",
    },
    {
      title: "锁存控制：节拍 T4 + LDAR/LDDR1/LDDR2 → 三个寄存器",
      goal: "把 LDAR、LDDR1、LDDR2 与节拍 T4 接到三个寄存器",
      why: "寄存器只能在对应的锁存允许位为 1 且节拍到来时才打入。",
      side: "b", devices: ["GAR", "GDR1", "GDR2"],
      match: wire => touches(wire, ["GAR", "GDR1", "GDR2"]),
      sequence: ["T1>GAR", "SWAR>GAR", "GAR>AR", "T1>GDR1", "SWDR1>GDR1", "GDR1>DR1",
        "T1>GDR2", "SWDR2>GDR2", "GDR2>DR2"],
    },
    {
      title: "写使能链：WE + T3 → 写入门 → 6116 的 -WE",
      goal: "搭出写入通路的使能门",
      why: "写入要 WE=1，并且由节拍 T3 给出写入时机，缺一样都不会写。",
      side: "b", devices: ["GWE"],
      match: wire => has(wire, "GWE"),
      sequence: ["SWOE>GWE", "T1>GWE", "GWE>RAM1"],
    },
    {
      title: "6116 的片选与读写选择（CE、WE）",
      goal: "接好片选与读写选择开关",
      why: "CE 决定芯片选不选中，WE 决定这次是读还是写。",
      side: "b", devices: ["RAM1"],
      match: wire => touches(wire, ["RAM1"]) && ["SWCE", "SWOE"].includes(otherComp(wire, ["RAM1"])),
      sequence: ["SWCE>RAM1", "SWOE>RAM1"],
    },
  ],
  "dsvlab-cpu": [
    {
      title: "指令寄存器 IR5～IR7 → 三个与门",
      goal: "把指令的操作码位接到三个与门",
      why: "操作码 IR7～IR5 决定判别逻辑怎么改后继微地址。",
      side: "b", devices: ["AND0", "AND1", "AND2"],
      match: wire => touches(wire, ["AND0", "AND1", "AND2"])
        && ["IR0", "IR1", "IR2"].includes(otherComp(wire, ["AND0", "AND1", "AND2"])),
      sequence: ["IR0>AND0", "IR1>AND1", "IR2>AND2"],
    },
    {
      title: "控存 Q4 → 三个与门（区分 1H、2H）",
      goal: "把控存输出的判别位 Q4 接到与门",
      why: "Q4 决定这一拍是否走分支：为 1 才按操作码改地址。",
      side: "b", devices: ["AND0", "AND1", "AND2"],
      match: wire => touches(wire, ["AND0", "AND1", "AND2"])
        && otherComp(wire, ["AND0", "AND1", "AND2"]) === "U_CTRL",
      sequence: ["U_CTRL>AND0", "U_CTRL>AND1", "U_CTRL>AND2"],
    },
    {
      title: "三个与门 → 三个或门",
      goal: "把与门输出接到或门",
      why: "或门把 Q4 分支条件与原后继地址合成最终地址。",
      side: "a", devices: ["AND0", "AND1", "AND2"],
      match: wire => touches(wire, ["AND0", "AND1", "AND2"])
        && /^OR\d$/.test(otherComp(wire, ["AND0", "AND1", "AND2"])),
      sequence: ["AND0>OR0", "AND1>OR1", "AND2>OR2"],
    },
    {
      title: "控存 Q0～Q2 → 三个或门（下址低三位）",
      goal: "把控存给出的下址低三位接到或门",
      why: "这三位是不分支时直接使用的后继地址。",
      side: "b", devices: ["OR0", "OR1", "OR2"],
      match: wire => touches(wire, ["OR0", "OR1", "OR2"])
        && otherComp(wire, ["OR0", "OR1", "OR2"]) === "U_CTRL",
      sequence: ["U_CTRL>OR0", "U_CTRL>OR1", "U_CTRL>OR2"],
    },
    {
      title: "三个或门 → 微地址寄存器 175 的 D0～D2",
      goal: "把或门输出接到微地址寄存器的低三位",
      why: "下一拍要用的微地址由这里送进微地址寄存器。",
      side: "b", devices: ["U_uAR"],
      match: wire => touches(wire, ["U_uAR"])
        && /^OR\d$/.test(otherComp(wire, ["U_uAR"])),
      sequence: ["OR0>U_uAR", "OR1>U_uAR", "OR2>U_uAR"],
    },
    {
      title: "控存 Q3 → 微地址寄存器 175 的 D3",
      goal: "把微指令地址的最高位接到 D3",
      why: "高位决定换不换页，与低三位一起构成下一条微指令地址。",
      side: "b", devices: ["U_uAR"],
      match: (wire, { pin }) => wire.b.comp === "U_uAR" && /^Q\d+$/.test(pin(wire.a)),
    },
    {
      title: "微地址寄存器 Q0～Q3 → 控存的 A0～A3",
      goal: "把微地址送回控存的地址端",
      why: "控存按这个地址读出下一条微指令。",
      side: "a", devices: ["U_uAR"],
      match: (wire, { pin }) => wire.a.comp === "U_uAR" && /^Q\d+$/.test(pin(wire.a)),
    },
    {
      title: "控制开关 → 控存的 -CE / -OE / A4 / A5",
      goal: "接好控存的片选、输出使能与高位地址",
      why: "只有 -CE、-OE 都为 0，控存才会把 24 位控制字输出到总线。",
      side: "b", devices: ["U_CTRL"],
      match: wire => touches(wire, ["U_CTRL"]) && otherComp(wire, ["U_CTRL"]) === "SWCE",
    },
    {
      title: "CLR → 微地址寄存器 175 的 -MR",
      goal: "把清零开关接到微地址寄存器",
      why: "复位时把微地址清零，从 00 号微指令开始执行。",
      side: "b", devices: ["U_uAR"],
      match: wire => touches(wire, ["U_uAR"]) && otherComp(wire, ["U_uAR"]) === "SWMR",
    },
    {
      title: "节拍 T4 → 微地址寄存器 175 的 CP",
      goal: "把节拍接到微地址寄存器时钟",
      why: "每个节拍的上升沿才把下一地址打入，实现逐拍推进。",
      side: "b", devices: ["U_uAR"],
      match: wire => touches(wire, ["U_uAR"]) && otherComp(wire, ["U_uAR"]) === "T1",
    },
    {
      title: "控存 Q0～Q23 → Q0～Q23 灯（微指令显示）",
      goal: "把 24 位控制字接到 24 个灯",
      why: "灯显示当前微指令，学生据此核对每一步的控制字。",
      side: "a", devices: ["U_CTRL"],
      match: wire => touches(wire, ["U_CTRL"]) && /^LED\d+$/.test(otherComp(wire, ["U_CTRL"])),
    },
  ],
};

/** "A0" < "A1" < "A10"、"D0" < "D1"、"Q0" < "Q23"，控制引脚按名字排。 */
const parts = text => String(text ?? "").split(/(\d+)/).filter(Boolean)
  .map(piece => (/^\d+$/.test(piece) ? Number(piece) : piece));

function compareNames(left, right) {
  const a = parts(left);
  const b = parts(right);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    if (typeof a[i] === "number" && typeof b[i] === "number") {
      if (a[i] !== b[i]) return a[i] - b[i];
    } else {
      const order = String(a[i]).localeCompare(String(b[i]));
      if (order !== 0) return order;
    }
  }
  return 0;
}

export function wiringRouteOf(labId, wire, pinName = () => "") {
  const routes = ROUTES[labId] ?? [];
  const index = routes.findIndex(route => route.match(wire, { pin: pinName }));
  return index < 0 ? null : routes[index];
}

/**
 * 把参考电路的导线排成分段顺序。
 * @param {string} labId
 * @param {{id:string,a:object,b:object}[]} wires
 * @param {(end:{comp:string,pin:number}) => string} pinName 取引脚名（如 "A0"、"IR5"）
 * @returns {{plan: {wire:object, section:string, sectionIndex:number, position:number}[], sections: {title:string,count:number}[]}}
 */
export function planWiringOrder(labId, wires, pinName) {
  const routes = ROUTES[labId] ?? [];
  const helpers = { pin: pinName };
  const buckets = routes.map(() => []);
  const leftovers = [];
  for (const wire of wires) {
    const index = routes.findIndex(route => route.match(wire, helpers));
    if (index < 0) leftovers.push(wire);
    else buckets[index].push(wire);
  }
  const sections = [];
  const plan = [];
  routes.forEach((route, index) => {
    const list = buckets[index];
    if (!list.length) return;
    sortSection(list, route, pinName);
    // 任务式接线：每段带出「做什么(goal) / 为什么(why) / 涉及元件(devices)」，
    // 界面据此显示「任务 N/M」，而不是一长串孤立导线。
    sections.push({
      title: route.title,
      count: list.length,
      total: wires.length,
      goal: route.goal ?? "",
      why: route.why ?? "",
      devices: route.devices ?? [],
    });
    for (const wire of list) {
      plan.push({ wire, section: route.title, sectionIndex: sections.length, position: plan.length + 1,
        goal: route.goal ?? "", why: route.why ?? "", devices: route.devices ?? [] });
    }
  });
  if (leftovers.length) {
    // 兜底：没归入分段的导线排到最后，按芯片、引脚顺序排，至少不会来回跳。
    leftovers.sort((x, y) => compareNames(x.a.comp, y.a.comp) || (x.a.pin - y.a.pin)
      || compareNames(x.b.comp, y.b.comp) || (x.b.pin - y.b.pin));
    sections.push({ title: "其它连线", count: leftovers.length });
    for (const wire of leftovers) {
      plan.push({ wire, section: "其它连线", sectionIndex: sections.length, position: plan.length + 1 });
    }
  }
  return { plan, sections };
}

function sortSection(list, route, pinName) {
  const side = route.side ?? "b";
  const otherSide = side === "a" ? "b" : "a";
  const devices = route.devices ?? [];
  const sequence = (route.sequence ?? []).map(pair => pair.split(">"));
  const sequenceRank = wire => {
    if (!sequence.length) return 0;
    const found = sequence.findIndex(([first, second]) =>
      (wire.a.comp === first && wire.b.comp === second) || (wire.a.comp === second && wire.b.comp === first));
    return found < 0 ? sequence.length : found;
  };
  const deviceRank = comp => {
    const found = devices.indexOf(comp);
    return found < 0 ? devices.length : found;
  };
  const pinOrder = route.pinOrder ?? null;
  const pinRank = name => {
    if (!pinOrder) return 0;
    const found = pinOrder.indexOf(name);
    return found < 0 ? pinOrder.length : found;
  };
  list.sort((x, y) => {
    const anchorX = x[side];
    const anchorY = y[side];
    return sequenceRank(x) - sequenceRank(y)
      || deviceRank(anchorX.comp) - deviceRank(anchorY.comp)
      || pinRank(pinName(anchorX)) - pinRank(pinName(anchorY))
      || compareNames(pinName(anchorX), pinName(anchorY))
      || compareNames(pinName(x[otherSide]), pinName(y[otherSide]))
      || compareNames(x[otherSide].comp, y[otherSide].comp)
      || compareNames(x.a.comp, y.a.comp)
      || (x.a.pin - y.a.pin)
      || (x.b.pin - y.b.pin);
  });
}
