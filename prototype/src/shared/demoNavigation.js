// One whitelist for the hosted platform shell; the lesson HTML stays standalone.
export const HOSTED_DEMOS = Object.freeze([
  {id:"intro",title:"计算机系统组成与冯·诺依曼结构",chapterId:"ch1",file:"intro.html"},
  {id:"twos-complement",title:"补码的运算",chapterId:"ch2",file:"twos-complement.html"},
  {id:"arithmetic-basics",title:"运算基础（补码与移位）",chapterId:"ch2",file:"arithmetic-basics.html"},
  {id:"alu",title:"定点乘除与浮点运算",chapterId:"ch2",file:"alu.html"},
  {id:"adder-alu",title:"半加器、全加器与运算器",chapterId:"ch3",file:"adder-alu.html"},
  {id:"memory-system",title:"存储器系统",chapterId:"ch4",file:"memory-system.html"},
  {id:"address-mapping",title:"Cache 与主存的地址映射",chapterId:"ch4",file:"address-mapping.html"},
  {id:"memory-expansion",title:"存储器字位扩展与译码",chapterId:"ch4",file:"memory-expansion.html"},
  {id:"virtual-memory",title:"TLB 与页表地址转换",chapterId:"ch4",file:"virtual-memory.html"},
  {id:"addressing",title:"指令系统与寻址方式",chapterId:"ch5",file:"addressing.html"},
  {id:"opcode-expansion",title:"变长操作码扩展",chapterId:"ch5",file:"opcode-expansion.html"},
  {id:"cpu",title:"CPU 的结构与设计",chapterId:"ch6",file:"cpu.html"},
  {id:"cpu-execution",title:"CPU 指令逐拍执行",chapterId:"ch6",file:"cpu-execution.html"},
  {id:"cpu-pipeline",title:"五级流水线与数据冒险",chapterId:"ch6",file:"cpu-pipeline.html"},
  {id:"bus",title:"系统总线",chapterId:"ch7",file:"bus.html"},
  {id:"io",title:"输入输出系统",chapterId:"ch8",file:"io.html"},
]);
export function hostedDemoOf(id) {
  if (id === "courseware") return {id,title:"AI讲演 · 播放视图",path:"/courseware.html"};
  const demo = HOSTED_DEMOS.find(item => item.id === id);
  return demo ? {...demo,path:`/demos/${demo.file}`} : null;
}
export const TWOS_ACTIVITIES = Object.freeze({add:'补码加法',sub:'补码减法',overflow:'溢出判断'});
export function taskDemoPath(stage) {
  const params=new URLSearchParams({embedded:'1'});
  if(stage.demoId==='twos-complement'&&TWOS_ACTIVITIES[stage.demoActivity])params.set('activity',stage.demoActivity);
  return `${hostedDemoOf(stage.demoId)?.path}?${params}`;
}
export function demoRedirectTarget(requestUrl) {
  const url = new URL(requestUrl, "http://localhost");
  if (url.searchParams.get("embedded") === "1") return null;
  const id = url.pathname === "/courseware.html" ? "courseware" : HOSTED_DEMOS.find(demo => url.pathname === `/demos/${demo.file}`)?.id;
  return id ? `/?demo=${id}` : null;
}
export function hostedDemoMiddleware(req,res,next) {
  const target = ["GET","HEAD"].includes(req.method) ? demoRedirectTarget(req.url) : null;
  if (target) { res.statusCode = 302; res.setHeader("Location",target); res.end(); }
  else next();
}
