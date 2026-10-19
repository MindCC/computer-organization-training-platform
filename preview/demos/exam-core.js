/* Deterministic teaching models; no platform, DOM or provider dependency. */
(function(root){
  'use strict';
  function integer(n,min,max,label){if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error(label+'超出范围或不是整数');return n;}
  function power(n,label){integer(n,1,2**24,label);if(!Number.isInteger(Math.log2(n)))throw new Error(label+'必须为 2 的整数次幂');return Math.log2(n);}
  function expansion(c,address){
    const internalBits=power(c.chipDepth,'芯片字数'),depthBits=power(c.depth,'目标字数');
    power(c.chipWidth,'芯片位宽');power(c.width,'目标位宽');
    if(c.width>32||c.chipWidth>c.width||c.chipDepth>c.depth)throw new Error('目标规格不能小于单片规格，目标位宽不超过 32');
    if(!['word','byte'].includes(c.unit))throw new Error('请选择编址单位');
    if(c.unit==='byte'&&c.width<8)throw new Error('字节编址要求存储字至少为 8 位');
    const unitBytes=c.unit==='byte'?c.width/8:1,byteBits=Math.log2(unitBytes),span=c.depth*unitBytes;
    integer(c.base,0,2**24-span,'起始地址');if(c.base%span)throw new Error('起始地址必须按目标地址空间大小对齐');
    integer(address,c.base,c.base+span-1,'访问地址');
    const word=Math.floor((address-c.base)/unitBytes),bank=Math.floor(word/c.chipDepth),banks=c.depth/c.chipDepth,columns=c.width/c.chipWidth;
    return {banks,columns,chips:banks*columns,bank,internal:word%c.chipDepth,word,byteOffset:(address-c.base)%unitBytes,unitBytes,span,internalBits,selectBits:depthBits-internalBits,byteBits,
      ranges:Array.from({length:banks},(_,i)=>({bank:i,start:c.base+i*c.chipDepth*unitBytes,end:c.base+(i+1)*c.chipDepth*unitBytes-1}))};
  }
  function instructionText(i){
    if(i.op==='LOAD')return `LOAD R${i.d}, [${i.address}]`;
    if(i.op==='STORE')return `STORE [${i.address}], R${i.s}`;
    if(['ADD','SUB','AND'].includes(i.op))return `${i.op} R${i.d}, R${i.a}, R${i.b}`;
    if(i.op==='JZ')return `JZ ${i.target}`;
    return i.op;
  }
  function cpuProgram(kind){
    const list=[{op:'LOAD',d:1,address:256},{op:'LOAD',d:2,address:260},{op:'ADD',d:3,a:1,b:2}];
    if(kind==='branch')list.push({op:'JZ',target:20});
    list.push({op:'STORE',s:3,address:264},{op:'HALT'});return list;
  }
  function cpuTrace({a=5,b=3,program='sum'}={}){
    integer(a,-2147483648,2147483647,'操作数 A');integer(b,-2147483648,2147483647,'操作数 B');
    if(!['sum','branch'].includes(program))throw new Error('未知程序');
    const code=cpuProgram(program),s={pc:0,mar:0,mdr:'—',ir:'—',alu:0,registers:[0,0,0,0],memory:{256:a,260:b,264:0},flags:{Z:0,V:0},halted:false};
    const trace=[];
    function emit(stage,micro,signals,active){trace.push({...s,registers:[...s.registers],memory:{...s.memory},flags:{...s.flags},stage,micro,signals,active,tick:trace.length,instructionPC});}
    let instructionPC=0;emit('准备','设置操作数后，点击下一拍',[],[]);
    for(let count=0;count<32&&!s.halted;count++){
      instructionPC=s.pc;const inst=code[s.pc/4];if(!inst)throw new Error('PC 未指向有效指令');
      s.mar=s.pc;emit('IF','PC → MAR',['PCout','MARin'],['PC','MAR']);
      s.mdr=instructionText(inst);s.pc+=4;emit('IF','M[MAR] → MDR；PC + 4 → PC',['MemRead','MDRin','PCinc'],['Memory','MDR','PC']);
      s.ir=s.mdr;emit('IF','MDR → IR',['MDRout','IRin'],['MDR','IR']);
      emit('ID','IR 操作码译码；读取寄存器操作数',['Decode'],['IR','CU','Registers']);
      if(inst.op==='LOAD'){
        s.mar=inst.address;emit('EX','指令地址字段 → MAR',['AddressOut','MARin'],['IR','MAR']);
        s.mdr=s.memory[s.mar];emit('MEM','M[MAR] → MDR',['MemRead','MDRin'],['MAR','Memory','MDR']);
        s.registers[inst.d]=s.mdr;emit('WB',`MDR → R${inst.d}`,['MDRout','RegWrite'],['MDR','Registers']);
      }else if(inst.op==='ADD'){
        const x=s.registers[inst.a],y=s.registers[inst.b],sum=x+y;s.alu=sum|0;
        s.flags={Z:Number(s.alu===0),V:Number((x>=0&&y>=0&&s.alu<0)||(x<0&&y<0&&s.alu>=0))};
        emit('EX',`R${inst.a} + R${inst.b} → ALU 暂存；更新 Z/V`,['RegRead','ALUadd','ALUlatch','FlagsWrite'],['Registers','ALU','Flags']);
        s.registers[inst.d]=s.alu;emit('WB',`ALU 暂存 → R${inst.d}`,['ALUout','RegWrite'],['ALU','Registers']);
      }else if(inst.op==='STORE'){
        s.mar=inst.address;s.mdr=s.registers[inst.s];emit('EX',`地址字段 → MAR；R${inst.s} → MDR`,['AddressOut','MARin','RegRead','MDRin'],['IR','Registers','MAR','MDR']);
        s.memory[s.mar]=s.mdr;emit('MEM','MDR → M[MAR]',['MDRout','MemWrite'],['MAR','MDR','Memory']);
      }else if(inst.op==='JZ'){
        if(s.flags.Z)s.pc=inst.target;
        emit('EX',s.flags.Z?'Z = 1，分支目标 → PC':'Z = 0，保持顺序 PC',['FlagsRead',...(s.flags.Z?['PCload']:[])],['Flags','CU','PC']);
      }else {s.halted=true;emit('EX','HALT：停止执行',['Halt'],['CU']);}
    }
    return trace;
  }
  const PIPE_PROGRAMS={
    independent:[{op:'ADD',d:1,a:6,b:7},{op:'ADD',d:2,a:6,b:7},{op:'ADD',d:3,a:6,b:7},{op:'ADD',d:4,a:6,b:7},{op:'ADD',d:5,a:6,b:7},{op:'ADD',d:8,a:6,b:7}],
    raw:[{op:'ADD',d:1,a:6,b:7},{op:'SUB',d:2,a:1,b:7},{op:'AND',d:3,a:2,b:1},{op:'ADD',d:4,a:6,b:7}],
    'load-use':[{op:'LOAD',d:1,address:256},{op:'ADD',d:2,a:1,b:7},{op:'SUB',d:3,a:2,b:7},{op:'ADD',d:4,a:6,b:7}],
  };
  function pipeline(name,forwarding){
    const program=PIPE_PROGRAMS[name];if(!program)throw new Error('未知流水线程序');
    const rows=[];
    for(const [index,inst] of program.entries()){
      const previous=rows.at(-1),fetch=previous?previous.id:1,id=previous?previous.ex:2;
      let ex=id+1;const dependencies=[];
      for(const source of new Set([inst.a,inst.b].filter(x=>x!==undefined))){
        let producer=-1;for(let j=rows.length-1;j>=0;j--)if(rows[j].d===source){producer=j;break;}
        if(producer<0)continue;
        const p=rows[producer],ready=forwarding?p.ex+(p.op==='LOAD'?2:1):p.wb+1;
        ex=Math.max(ex,ready);dependencies.push({register:source,producer,ready});
      }
      rows.push({...inst,index,text:instructionText(inst),fetch,id,ex,mem:ex+1,wb:ex+2,dependencies});
    }
    const cycles=rows.at(-1).wb,ideal=program.length+4;
    return {rows,cycles,ideal,stalls:cycles-ideal,cpi:cycles/program.length,forwarding:Boolean(forwarding)};
  }
  function translationConfig(c){
    const offsetBits=power(c.pageSize,'页面大小');integer(c.virtualBits,offsetBits+1,24,'虚拟地址位数');integer(c.physicalBits,offsetBits+1,24,'物理地址位数');
    integer(c.tlbNs,0,1000,'TLB 时间');integer(c.memoryNs,1,10000,'主存时间');return offsetBits;
  }
  function translate(c,address,table,tlb){
    const offsetBits=translationConfig(c);integer(address,0,2**c.virtualBits-1,'虚拟地址');
    const vpn=Math.floor(address/c.pageSize),offset=address%c.pageSize;
    const entry=table.find(e=>e.vpn===vpn),cached=tlb.find(e=>e.vpn===vpn&&entry?.present&&entry.frame===e.frame);
    const clean=tlb.filter(e=>e.vpn!==vpn).slice(-3),common={vpn,offset,offsetBits,vpnBits:c.virtualBits-offsetBits,frameBits:c.physicalBits-offsetBits};
    if(!entry?.present)return {...common,status:'fault',physical:null,frame:null,ns:null,tlb:tlb.filter(e=>e.vpn!==vpn),accesses:1};
    integer(entry.frame,0,2**(c.physicalBits-offsetBits)-1,'物理页框');
    return {...common,status:cached?'hit':'miss',frame:entry.frame,physical:entry.frame*c.pageSize+offset,ns:c.tlbNs+(cached?1:2)*c.memoryNs,accesses:cached?1:2,tlb:[...clean,{vpn,frame:entry.frame}]};
  }
  function translationAverage(c,hitRate){translationConfig(c);if(!Number.isFinite(hitRate)||hitRate<0||hitRate>1)throw new Error('命中率须在 0～1');return c.tlbNs+2*c.memoryNs-hitRate*c.memoryNs;}
  function quiz(kind,index){
    const n=Math.floor(index/4),mode=index%4;let prompt,answer,explain;
    if(kind==='memory-expansion'){
      const c={chipDepth:1024*2**(n%3),chipWidth:4,depth:4096*2**(n%3),width:16,base:0,unit:mode===3?'byte':'word'};
      const a=(2*c.chipDepth+13)*(mode===3?2:1),m=expansion(c,a),spec=`用 ${c.chipDepth}×4 位芯片组成 ${c.depth}×16 位存储器`;
      if(mode===0){prompt=spec+'，共需几片芯片？';answer=m.chips;explain=`字扩展 ${m.banks} 组，位扩展每组 ${m.columns} 片，共 ${m.banks}×${m.columns}=${answer} 片。`;}
      if(mode===1){prompt=spec+`，按字编址且起址为 0，地址 ${a} 选第几组（从 0 编号）？`;answer=m.bank;explain=`每组 ${c.chipDepth} 字，⌊${a}/${c.chipDepth}⌋=${answer}；片内地址为 ${m.internal}。`;}
      if(mode===2){prompt=spec+`，按字编址，片内地址线需要几根？`;answer=m.internalBits;explain=`每片 ${c.chipDepth} 个存储单元，log₂(${c.chipDepth})=${answer} 根；高 ${m.selectBits} 位用于组间片选。`;}
      if(mode===3){prompt=spec+'，按字节编址且起址为 0，整个存储器的最大地址是多少（十进制）？';answer=m.span-1;explain=`每字 16/8=2 字节，地址数=${c.depth}×2=${m.span}，最大地址=${answer}。`;}
    }else if(kind==='cpu-execution'){
      const a=7+n,b=3+n,trace=cpuTrace({a,b,program:'sum'}),end=trace.at(-1);
      if(mode===0){prompt=`32 位、字节编址的定长指令长 4 字节；PC=${4*n}，顺序取指后 PC 是多少？`;answer=4*n+4;explain=`PC 按字节计数，顺序加指令长度 4，所以为 ${answer}。`;}
      if(mode===1){prompt=`LOAD R1,[256]；LOAD R2,[260]；ADD R3,R1,R2；STORE [264],R3。M[256]=${a}，M[260]=${b}，执行后 M[264] 是多少？`;answer=end.memory[264];explain=`LOAD 读数据，ADD 得到 ${a}+${b}=${answer}，STORE 将该值写回地址 264。`;}
      if(mode===2){prompt='32 位补码 ADD：2147483647 + 1，结果的有符号十进制值是多少？';answer=cpuTrace({a:2147483647,b:1}).at(-1).registers[3];explain=`只保留低 32 位，得到 ${answer}；同号正数相加得到负数，V=1。`;}
      if(mode===3){prompt=`本演示的相加程序含两条 LOAD、一条 ADD、一条 STORE 和 HALT。包括取指，执行多少次主存读操作？`;answer=trace.filter(s=>s.signals.includes('MemRead')).length;explain=`${cpuProgram('sum').length} 次取指读 + 2 次 LOAD 数据读 = ${answer} 次；STORE 是写操作。`;}
    }else if(kind==='cpu-pipeline'){
      const name=['independent','raw','raw','load-use'][mode],forwarding=mode!==2,p=pipeline(name,forwarding);
      prompt=mode===0?`${p.rows.length} 条独立指令，等长五级流水线，每级一拍，无停顿，从首条 IF 到末条 WB 共几拍？`:
        `${p.rows.map(r=>r.text).join('；')}。等长五级流水线，${forwarding?'开启完整转发':'无转发，WB 前半拍写、ID 后半拍读'}，无结构/控制冒险，共需插入几拍停顿？`;
      answer=mode===0?p.cycles:p.stalls;explain=`理想 n+4=${p.ideal} 拍，RAW 检查得到 ${p.stalls} 拍停顿，总 ${p.cycles} 拍。${name==='load-use'?'LOAD 的数据到 MEM 末尾才就绪，紧邻使用者仍停一拍。':'有转发时 ALU 结果可供下一条指令的 EX 使用。'}`;
    }else if(kind==='virtual-memory'){
      const c={pageSize:4096,virtualBits:16,physicalBits:15,tlbNs:10,memoryNs:100},address=0x2345+n,table=[{vpn:2,present:true,frame:1}],v=translate(c,address,table,[]);
      if(mode===0){prompt=`页大小 4 KiB，虚拟地址为 ${address}（十进制），页内偏移是多少？`;answer=v.offset;explain=`偏移为 ${address} mod ${c.pageSize}=${answer}，页号为 ${v.vpn}。`;}
      if(mode===1){prompt=`页大小 4 KiB，虚拟地址 ${address} 的页号映射到物理页框 1，物理地址是多少（十进制）？`;answer=v.physical;explain=`物理地址=页框号×页大小+偏移=1×4096+${v.offset}=${answer}。`;}
      if(mode===2){prompt='单级页表、串行访问、无 Cache、无缺页：TLB 10 ns，主存 100 ns。TLB 未命中但页面在内存，一次数据访问共多少 ns？';answer=v.ns;explain=`查 TLB 10 + 查页表 100 + 访问数据 100 = ${answer} ns。TLB miss 不等于缺页。`;}
      if(mode===3){prompt='同样的串行单级页表模型，TLB 10 ns、主存 100 ns，TLB 命中率 90%，无缺页，平均访问时间为多少 ns？';answer=translationAverage(c,0.9);explain=`0.9×110 + 0.1×210 = ${answer} ns，已包含一次数据访问。`;}
    }else throw new Error('未知题目类型');
    return {prompt,answer,explain};
  }
  root.ExamCore=Object.freeze({expansion,instructionText,cpuProgram,cpuTrace,pipeline,translate,translationAverage,quiz});
})(globalThis);
