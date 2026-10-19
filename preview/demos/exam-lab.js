(function(){
  'use strict';
  const C=globalThis.ExamCore,kind=document.body.dataset.lab,$=id=>document.getElementById(id),work=$('workspace');
  const hex=n=>'0x'+n.toString(16).toUpperCase(),bin=(n,b)=>b?n.toString(2).padStart(b,'0'):'—';
  const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const number=id=>$(id).value.trim()===''?NaN:Number($(id).value.trim());
  const options=(values,chosen)=>values.map(v=>{const [value,label]=Array.isArray(v)?v:[v,v];return `<option value="${value}" ${value===chosen?'selected':''}>${label}</option>`;}).join('');
  const metric=(label,value,hint)=>`<div class="metric"><small>${label}</small><strong>${value}</strong>${hint?`<small class="hint">${hint}</small>`:''}</div>`;
  function error(message){$('error').textContent=message||'';}
  function guard(fn){try{fn();error('');return true;}catch(e){error(e.message);return false;}}
  let timer=null;
  function pause(){if(timer!==null)clearInterval(timer);timer=null;const el=$('play');if(el){el.textContent='自动播放';el.setAttribute('aria-pressed','false');}}
  function play(step,finished){if(timer!==null){pause();return;}if(finished())return;timer=setInterval(()=>{step();if(finished())pause();},850);$('play').textContent='暂停播放';$('play').setAttribute('aria-pressed','true');}
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
  window.addEventListener('pagehide',pause);
  function setupMemory(){
    work.innerHTML=`<section class="panel"><h2>先选规格，再访问地址</h2><ol class="steps" aria-label="使用步骤"><li data-step="1"><strong>选场景</strong>：点下方预设或直接改规格，指标与芯片图会立即重算。</li><li data-step="2"><strong>访问地址</strong>：在下一面板输入地址点「访问地址」，观察哪一组芯片被选中。</li><li data-step="3"><strong>看译码</strong>：地址切分图展示高位组号与低位片内地址的分工。</li><li data-step="4"><strong>写与读</strong>：输入数据点「写入并读回」，看各片如何拼出完整存储字。</li></ol><div class="preset-bar"><button data-preset="bit">位扩展</button><button data-preset="word">字扩展</button><button data-preset="both">字位同时扩展</button><button data-preset="byte">字节编址案例</button></div><div class="toolbar">
      <label>芯片字数<select id="chipDepth">${options([[1024,'1K'],[4096,'4K'],[16384,'16K']],1024)}</select></label><label>芯片位宽<select id="chipWidth">${options([1,4,8],4)}</select></label>
      <label>目标字数<select id="depth">${options([[1024,'1K'],[4096,'4K'],[16384,'16K'],[65536,'64K']],4096)}</select></label><label>目标字长<select id="width">${options([8,16,32],16)}</select></label>
      <label>编址单位<select id="unit">${options([['word','按字编址'],['byte','按字节编址']],'word')}</select></label><label>起始地址<input id="base" value="0x8000" spellcheck="false"></label></div>
      <div id="error" role="alert" class="error"></div><div id="mem-metrics" class="metrics"></div><div id="mem-formula" class="note"></div></section>
      <section class="panel"><h2>地址 → 片选译码 → 芯片组 → 数据线</h2><div class="toolbar"><label>访问地址（十进制或 0x）<input id="address" value="0x8C00" spellcheck="false"></label><button id="visit" class="primary">访问地址</button><button id="next-bank">切换到下一组</button><label>写入完整存储字（无符号）<input id="word-data" value="37" inputmode="numeric"></label><button id="write">写入并读回</button></div>
      <div id="address-fields" class="fields"></div><div id="readout" class="step-info" aria-live="polite"></div><p class="mono" id="mem-wires"></p><div id="chip-matrix" class="chip-matrix"></div></section>
      <section class="panel"><h2>每组地址范围</h2><div class="table-scroll"><table><thead><tr><th>片选组</th><th>起始地址</th><th>结束地址</th><th>数据线分工</th></tr></thead><tbody id="ranges"></tbody></table></div></section>
      <details class="panel"><summary>解题方法与模型约定</summary><p>先用目标字数÷单片字数得到组数，再用目标位宽÷单片位宽得到每组片数；总片数为二者之积。同组芯片并联片内地址线，分别连接不同数据位。高位经全译码选择一组；没有字扩展时不需要组间译码器，仍有全局片选。起始地址须按整个目标地址空间对齐。地址切分图的三段颜色与下方芯片图、地址范围表一一对应。</p><p>字节编址时，最低位先定位字节，余下地址才选择存储字；这里一次读写整个存储字，未模拟字节写使能。K=1024。改变规格会清空临时写入值。组数较大时图和表只列前 8 组及当前组，所有地址仍由完整模型计算。</p></details>`;
    let memory={};
    const fields=['chipDepth','chipWidth','depth','width','base','unit'];
    function readConfig(){return {chipDepth:number('chipDepth'),chipWidth:number('chipWidth'),depth:number('depth'),width:number('width'),base:number('base'),unit:$('unit').value};}
    function render(){
      const c=readConfig(),a=number('address'),m=C.expansion(c,a);
      const stored=memory[m.word]??0;
      $('mem-metrics').innerHTML=metric('字扩展组数',m.banks,'高位地址经译码器选中其中一组')+metric('每组片数',m.columns,'位扩展：各片分担不同数据位')+metric('芯片总数',m.chips,'组数 × 每组片数')+metric('地址空间',m.span+(c.unit==='byte'?' 字节':' 字'),c.unit==='byte'?`按字节编址：每字 ${c.width/8} 字节`:'按字编址：一个地址对应一个存储字');
      $('mem-formula').textContent=`片数 = (${c.depth} ÷ ${c.chipDepth}) × (${c.width} ÷ ${c.chipWidth}) = ${m.banks} × ${m.columns} = ${m.chips}；目标容量 ${c.depth*c.width/8} 字节。`;
      const totalAddrBits=m.selectBits+m.internalBits+m.byteBits,lowBits=bin(a&(2**totalAddrBits-1),totalAddrBits);
      const segBank=lowBits.slice(0,m.selectBits),segInternal=lowBits.slice(m.selectBits,m.selectBits+m.internalBits),segByte=lowBits.slice(m.selectBits+m.internalBits);
      $('address-fields').innerHTML=`<div class="field"><small>组号 · ${m.selectBits} 位</small><strong>${bin(m.bank,m.selectBits)}</strong></div><div class="field"><small>片内地址 · ${m.internalBits} 位</small><strong>${bin(m.internal,m.internalBits)}</strong></div><div class="field"><small>字节偏移 · ${m.byteBits} 位</small><strong>${bin(m.byteOffset,m.byteBits)}</strong></div><div class="addr-slice"><div class="addr-bits">${m.selectBits?`<span class="seg seg-bank">${segBank}<small>组号 A${totalAddrBits-1}…A${m.internalBits+m.byteBits} → 译码器</small></span>`:''}<span class="seg seg-internal">${segInternal}<small>片内地址 A${m.internalBits+m.byteBits-1}…A${m.byteBits} → 并联各组芯片</small></span>${m.byteBits?`<span class="seg seg-byte">${segByte}<small>字节偏移 A${m.byteBits-1}…A0</small></span>`:''}</div><p class="addr-caption">地址 ${hex(a)} 的低 ${totalAddrBits} 位切分：${m.selectBits?`蓝色高位送译码器决定选中哪一组（本例 CS${m.bank}），`:''}绿色中段同时进入该组每片芯片的地址引脚${m.byteBits?'，紫色低位定位字内字节':''}${m.selectBits?'':'；本例没有字扩展，全部地址位都用于片内寻址'}。</p></div>`;
      $('readout').textContent=`${hex(a)} − 基址 ${hex(c.base)} → 第 ${m.bank} 组、片内地址 ${m.internal}，${m.columns} 片共同读出 ${hex(stored)}（${stored}）。${c.unit==='byte'?`字节偏移为 ${m.byteOffset}；读出的是包含该字节的完整 ${c.width} 位字。`:'每个地址对应一个完整存储字。'}`;
      $('mem-wires').textContent=`${m.selectBits?`组间片选 ${m.selectBits} 位 → ${m.banks} 组译码 → CS${m.bank}`:'全局片选 → 唯一芯片组'}；片内 ${m.internalBits} 根地址线并联；数据总线 D${c.width-1}…D0。`;
      const displayed=m.ranges.filter(r=>r.bank<8||r.bank===m.bank);
      $('chip-matrix').innerHTML=`<div class="matrix-legend"><span class="lg lg-on">选中：输出片内所存数据位</span><span class="lg lg-off">未选中：数据线呈高阻，不驱动总线</span></div>`+displayed.map(r=>`<div class="chip-row ${r.bank===m.bank?'selected':'idle'}"><div class="bank-label">CS${r.bank}<br>${r.bank===m.bank?'● 选中':'○ 未选中'}</div><div class="chips" style="--columns:${Math.min(m.columns,4)}">${Array.from({length:m.columns},(_,col)=>{const lo=col*c.chipWidth,hi=lo+c.chipWidth-1,data=Math.floor(stored/2**lo)%2**c.chipWidth;return `<div class="chip"><span>${c.chipDepth}×${c.chipWidth}</span><strong>D${hi}…D${lo}</strong><span>${r.bank===m.bank?bin(data,c.chipWidth):'高阻 · 未驱动'}</span></div>`;}).join('')}</div></div>`).join('');
      $('ranges').innerHTML=displayed.map(r=>`<tr class="${r.bank===m.bank?'selected':''}"><td>CS${r.bank}</td><td>${hex(r.start)}</td><td>${hex(r.end)}</td><td>${m.columns} 片分担 D${c.width-1}…D0</td></tr>`).join('');
    }
    function configure(){guard(()=>{const c=readConfig();C.expansion(c,c.base);memory={};$('address').value=hex(c.base);render();});}
    fields.forEach(id=>$(id).addEventListener('change',configure));
    $('visit').onclick=()=>guard(render);$('address').addEventListener('keydown',e=>{if(e.key==='Enter')guard(render);});
    $('next-bank').onclick=()=>guard(()=>{const c=readConfig(),m=C.expansion(c,number('address'));$('address').value=hex(c.base+((m.bank+1)%m.banks)*c.chipDepth*m.unitBytes);render();});
    $('write').onclick=()=>guard(()=>{const c=readConfig(),m=C.expansion(c,number('address')),value=number('word-data');if(!Number.isSafeInteger(value)||value<0||value>=2**c.width)throw new Error(`写入值应为 0～${2**c.width-1} 的整数`);memory[m.word]=value;render();});
    document.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{const name=b.dataset.preset;const values={chipDepth:1024,chipWidth:4,depth:name==='bit'?1024:4096,width:name==='word'?8:16,unit:name==='byte'?'byte':'word',base:'0x8000'};if(name==='word')values.chipWidth=8;for(const [id,v]of Object.entries(values))$(id).value=v;configure();});
    guard(render);
  }
  function setupCpu(){
    work.innerHTML=`<section class="panel"><h2>修改输入，观察同一程序如何执行</h2><div class="toolbar"><label>程序<select id="program">${options([['sum','访存与加法'],['branch','零标志与条件转移']],'sum')}</select></label><label>M[256] = A<input id="operand-a" type="number" min="-2147483648" max="2147483647" value="5"></label><label>M[260] = B<input id="operand-b" type="number" min="-2147483648" max="2147483647" value="3"></label><button id="apply" class="primary">装载程序</button><button id="overflow">溢出案例</button><button id="zero">零结果与分支</button></div><div id="error" role="alert" class="error"></div><p class="note">教学 ISA：32 位补码、按字节编址、指令长 4 字节。程序从 0 开始，数据在 256/260/264；IR 用汇编文本展示，不代表真实机器码。该多周期通路有专用 PC 增量器与 ALU 暂存，图中高亮为本拍使用的部件。</p></section>
      <section class="panel"><h2>CPU 数据通路</h2><div class="controls"><button id="prev">上一拍</button><button id="next" class="primary">下一拍</button><button id="play" aria-pressed="false">自动播放</button><button id="reset">复位</button><span id="cpu-progress" class="progress"></span></div><div id="cpu-step" class="step-info" aria-live="polite"></div><div id="cpu-signals" class="signals"></div><div id="cpu-path" class="flow-line"></div><div id="cpu-components" class="flow-grid"></div></section>
      <div class="split"><section class="panel"><h2>程序（字节地址）</h2><div class="table-scroll"><table class="code-table"><thead><tr><th>地址</th><th>指令</th><th>当前取指</th></tr></thead><tbody id="cpu-program"></tbody></table></div></section><section class="panel"><h2>数据区与运算结果</h2><div id="cpu-memory" class="metrics"></div><div id="cpu-result" class="note"></div></section></div>
      <details class="panel"><summary>微操作与考点</summary><p>PC 保存下一条指令的字节地址；MAR 给出访存地址，MDR 暂存指令或数据，IR 保持当前指令；CU 按译码生成控制信号。LOAD 将数据读入寄存器，STORE 将寄存器数据写回主存。ADD 更新零标志 Z 和有符号溢出 V；LOAD/STORE 不改变标志。JZ 检查 Z 决定是否把目标地址装入 PC。</p><p>这里每个按钮步进是一组明确的教学微操作，不等同于任何真实处理器的固定节拍安排。可上一拍还原快照，复位保留已装载输入；切换模式和离开页面会暂停播放。</p></details>`;
    $('cpu-components').closest('section').classList.add('stepping-panel');
    let trace=[],tick=0,program='sum';
    const componentLabels={PC:'PC · 下条指令地址',MAR:'MAR · 访存地址',MDR:'MDR · 存储器数据',IR:'IR · 当前指令',CU:'CU · 控制单元',Registers:'通用寄存器',ALU:'ALU · 结果暂存',Flags:'PSW · 标志'};
    function render(){const s=trace[tick];$('prev').disabled=tick===0;$('next').disabled=s.halted;$('play').disabled=s.halted;$('cpu-progress').textContent=`第 ${tick} / ${trace.length-1} 拍`;
      $('cpu-step').textContent=`${s.stage} · ${s.micro}`;$('cpu-signals').innerHTML=s.signals.map(v=>`<span class="signal">${v}</span>`).join('');
      const values={PC:hex(s.pc),MAR:hex(s.mar),MDR:s.mdr,IR:s.ir,CU:s.stage,Registers:s.registers.map((r,i)=>`R${i}=${r}`).join(' · '),ALU:s.alu,Flags:`Z=${s.flags.Z} · V=${s.flags.V}`};
      $('cpu-components').innerHTML=Object.entries(componentLabels).map(([id,title])=>`<div class="component ${s.active.includes(id)?'lit':''}" data-part="${id}"><strong>${title}</strong><output>${escape(values[id])}</output></div>`).join('');
      const path=s.active.length?s.active:['PC','MAR','Memory','MDR','IR','CU'];$('cpu-path').innerHTML=path.map(id=>`<span class="flow-node ${s.active.includes(id)?'lit':''}">${id==='Memory'?'主存':id}</span>`).join('<span aria-hidden="true">→</span>');
      $('cpu-program').innerHTML=C.cpuProgram(program).map((i,n)=>`<tr class="${tick&&n*4===s.instructionPC?'selected':''}"><td>${hex(n*4)}</td><td class="mono">${C.instructionText(i)}</td><td>${tick&&n*4===s.instructionPC?'●':''}</td></tr>`).join('');
      $('cpu-memory').innerHTML=Object.entries(s.memory).map(([a,value])=>metric(`M[${a}]`,value)).join('');
      $('cpu-result').textContent=s.halted?`程序停止。R3=${s.registers[3]}，M[264]=${s.memory[264]}。${s.flags.V?'V=1：数学结果超出 32 位有符号范围。':s.flags.Z?'Z=1：加法结果为零。':'结果在 32 位有符号范围内。'}`:'绿色部件是本拍参与者；内存与寄存器值在对应写入拍才改变。';
    }
    function load(){pause();guard(()=>{const next=C.cpuTrace({a:number('operand-a'),b:number('operand-b'),program:$('program').value});trace=next;program=$('program').value;tick=0;render();});}
    function step(){if(tick<trace.length-1){tick++;render();}}
    $('apply').onclick=load;$('prev').onclick=()=>{pause();tick=Math.max(0,tick-1);render();};$('next').onclick=()=>{pause();step();};$('play').onclick=()=>play(step,()=>tick===trace.length-1);$('reset').onclick=()=>{pause();tick=0;render();};
    $('overflow').onclick=()=>{$('operand-a').value=2147483647;$('operand-b').value=1;$('program').value='sum';load();};$('zero').onclick=()=>{$('operand-a').value=5;$('operand-b').value=-5;$('program').value='branch';load();};load();
  }
  function setupPipeline(){
    work.innerHTML=`<section class="panel"><h2>同一段程序，比较两种硬件条件</h2><div class="toolbar"><label>指令序列<select id="pipe-program">${options([['independent','独立指令'],['raw','连续 ALU 数据相关'],['load-use','LOAD 后立即使用']],'load-use')}</select></label><label class="check"><input type="checkbox" id="forwarding" checked>开启转发（旁路）</label><label>时钟周期（ns）<input id="period" type="number" min="1" max="1000" value="2"></label></div><div id="error" class="error" role="alert"></div><p class="note">五级：IF 取指 / ID 译码读寄存器 / EX 执行 / MEM 访存 / WB 写回，每级一拍；顺序发射，指令与数据存储器分离。WB 前半拍写，ID 后半拍读。仅模拟直线程序的 RAW 数据冒险；不含分支、Cache 缺失或结构冒险。转发包括 EX/MEM→EX 与 MEM/WB→EX。</p><div id="pipe-metrics" class="metrics"></div></section>
      <section class="panel"><h2>流水线时空图</h2><div class="controls"><button id="prev">上一拍</button><button id="next" class="primary">下一拍</button><button id="play" aria-pressed="false">自动播放</button><button id="reset">复位</button><button id="finish">查看完整时空图</button><span id="pipe-progress" class="progress"></span></div><label>当前时钟拍<input id="cycle" type="range" min="1" max="12" value="1"></label><div id="pipe-step" class="step-info" aria-live="polite"></div><div class="table-scroll" style="margin-top:14px"><table id="pipe-table" class="pipe-table" aria-label="五级流水线时空图"></table></div></section>
      <section class="panel"><h2>相关性与两种方案对比</h2><div id="pipe-deps" class="note"></div><div class="table-scroll" style="margin-top:14px"><table><thead><tr><th>方案</th><th>总拍数</th><th>停顿拍数</th><th>CPI（含装入排空）</th><th>总用时</th></tr></thead><tbody id="pipe-comparison"></tbody></table></div></section>`;
    $('pipe-table').closest('section').classList.add('stepping-panel');
    let model,cycle=1;
    function render(){
      const period=number('period');if(!Number.isInteger(period)||period<1||period>1000)throw new Error('时钟周期应为 1～1000 ns 的整数');
      $('cycle').max=model.cycles;$('cycle').value=cycle;$('prev').disabled=cycle===1;$('next').disabled=cycle===model.cycles;$('play').disabled=cycle===model.cycles;$('pipe-progress').textContent=`第 ${cycle} / ${model.cycles} 拍`;
      $('pipe-metrics').innerHTML=metric('理想 n + 4',model.ideal+' 拍')+metric('总周期',model.cycles+' 拍')+metric('数据冒险停顿',model.stalls+' 拍')+metric('执行时间',model.cycles*period+' ns');
      const descriptions=[];
      $('pipe-table').innerHTML=`<thead><tr><th class="instruction">指令 / 时钟拍 →</th>${Array.from({length:model.cycles},(_,i)=>`<th class="${i+1===cycle?'current':''}">${i+1}</th>`).join('')}</tr></thead><tbody>${model.rows.map(r=>`<tr><th class="instruction">I${r.index+1} · ${r.text}</th>${Array.from({length:model.cycles},(_,i)=>{const t=i+1;let stage='',cls='';if(t>=r.fetch&&t<r.id){stage='IF';if(t>r.fetch){stage='IF 等待';cls='stall';}}else if(t>=r.id&&t<r.ex){stage='ID';if(t>r.id){stage='ID 停顿';cls='stall';}}else if(t===r.ex){stage='EX';cls='ex';}else if(t===r.mem)stage='MEM';else if(t===r.wb){stage='WB';cls='wb';}if(t===cycle&&stage)descriptions.push(`I${r.index+1} ${stage}`);return `<td class="${t===cycle?'current ':''}${t>cycle?'future':''}">${stage?`<span class="stage ${cls}">${stage}</span>`:''}</td>`;}).join('')}</tr>`).join('')}</tbody>`;
      $('pipe-step').textContent=`第 ${cycle} 拍：${descriptions.join('；')}。琥珀色格表示指令留在原级等待，EX 空位就是插入的气泡。`;
      $('pipe-deps').textContent=model.rows.flatMap(r=>r.dependencies.map(d=>`I${d.producer+1} → I${r.index+1}：R${d.register}，${model.forwarding?'转发到 EX':'先 WB 再读寄存器'}，使用者 EX 最早第 ${d.ready} 拍。`)).join(' ')||'没有寄存器数据相关，可连续发射；单条延迟为 5 拍，稳定流水每拍完成一条。';
      $('pipe-comparison').innerHTML=[false,true].map(f=>{const p=C.pipeline($('pipe-program').value,f);return `<tr class="${f===model.forwarding?'selected':''}"><td>${f?'有转发':'无转发'}</td><td>${p.cycles}</td><td>${p.stalls}</td><td>${p.cycles}/${p.rows.length} = ${p.cpi.toFixed(2)}</td><td>${p.cycles*period} ns</td></tr>`;}).join('');
    }
    function load(){pause();guard(()=>{model=C.pipeline($('pipe-program').value,$('forwarding').checked);cycle=1;render();});}
    function step(){cycle=Math.min(model.cycles,cycle+1);guard(render);}
    $('pipe-program').onchange=load;$('forwarding').onchange=load;$('period').onchange=()=>guard(render);$('cycle').oninput=()=>{pause();cycle=number('cycle');guard(render);};$('prev').onclick=()=>{pause();cycle=Math.max(1,cycle-1);guard(render);};$('next').onclick=()=>{pause();step();};$('play').onclick=()=>play(step,()=>cycle===model.cycles);$('reset').onclick=load;$('finish').onclick=()=>{pause();cycle=model.cycles;guard(render);};load();
  }
  function setupVirtual(){
    work.innerHTML=`<section class="panel"><h2>虚拟地址如何找到实际数据</h2><div class="toolbar"><label>页面大小<select id="page-size">${options([[256,'256 B'],[1024,'1 KiB'],[4096,'4 KiB']],4096)}</select></label><label>虚拟地址<input id="virtual-address" value="0x2345" spellcheck="false"></label><label>TLB 查询（ns）<input id="tlb-time" type="number" min="0" max="1000" value="10"></label><label>主存访问（ns）<input id="memory-time" type="number" min="1" max="10000" value="100"></label><button id="translate" class="primary">访问此地址</button><button id="clear-tlb">清空 TLB</button></div><div id="error" class="error" role="alert"></div><p class="note">按字节编址，16 个虚拟页、8 个物理页框、单级页表，4 项 TLB（LRU）。TLB 串行查询，页表放在主存，不计 Cache；时延包含一次数据访问。初始偶数虚拟页在内存，奇数页不在内存。修改页大小会重置页表与 TLB。</p><div id="vm-fields" class="fields"></div><div id="vm-result" class="step-info" aria-live="polite"></div><ol id="vm-steps" class="steps"></ol><div id="vm-metrics" class="metrics"></div></section>
      <div class="split"><section class="panel"><h2>页表与缺页处理</h2><div class="toolbar"><label>编辑虚拟页号<select id="edit-vpn">${options(Array.from({length:16},(_,i)=>i),2)}</select></label><label>装入物理页框<select id="edit-frame">${options(Array.from({length:8},(_,i)=>i),1)}</select></label><button id="map-page">模拟装页</button><button id="unmap-page">置为缺页</button></div><p><small>装页会替换该页框原来所属的虚拟页，并失效相关 TLB。再次点击「访问此地址」观察转换；装页本身的操作系统耗时未模拟。</small></p><div class="table-scroll"><table><thead><tr><th>虚拟页</th><th>在内存 P</th><th>物理页框</th></tr></thead><tbody id="page-table"></tbody></table></div></section>
      <section class="panel"><h2>TLB · 最久未使用 → 最近使用</h2><div id="tlb-entries" class="tlb-cards"></div><p><small>同一地址第一次 miss，页表有效时写入 TLB；再次访问命中。缺页不产生物理地址。</small></p><h2>无缺页时的平均访问时间</h2><label>TLB 命中率 <output id="hit-label">90%</output><input id="hit-rate" type="range" min="0" max="100" value="90"></label><div id="average" class="note" style="margin-top:14px"></div><details style="margin-top:14px"><summary>易错点：地址与时延</summary><p>页内偏移在地址转换前后保持不变。TLB 未命中要查主存页表；只有页表在内存标志为 0 时才缺页。命中：TLB+一次主存；未命中但无缺页：TLB+两次主存。缺页还涉及操作系统和外存，本演示不给不完整的总时延。</p></details></section></div>`;
    let table=[],tlb=[],last=null;
    function config(){const pageSize=number('page-size'),offset=Math.log2(pageSize);return {pageSize,virtualBits:offset+4,physicalBits:offset+3,tlbNs:number('tlb-time'),memoryNs:number('memory-time')};}
    function average(){const c=config(),rate=number('hit-rate')/100,result=C.translationAverage(c,rate);$('hit-label').value=number('hit-rate')+'%';$('average').textContent=`EAT = ${rate.toFixed(2)}×(${c.tlbNs}+${c.memoryNs}) + ${(1-rate).toFixed(2)}×(${c.tlbNs}+2×${c.memoryNs}) = ${Number(result.toFixed(3))} ns。假设无缺页，包含数据访问。`;}
    function renderTables(){
      $('page-table').innerHTML=table.map(e=>`<tr class="${last?.vpn===e.vpn?'selected':''}"><td>${e.vpn}</td><td>${Number(e.present)}</td><td>${e.present?e.frame:'—'}</td></tr>`).join('');
      $('tlb-entries').innerHTML=tlb.length?tlb.map(e=>`<div class="tlb-card">VPN ${e.vpn} → PFN ${e.frame}</div>`).join(''):'<p>TLB 为空，下一次访问须查页表。</p>';
    }
    function visit(){guard(()=>{
      const c=config(),a=number('virtual-address'),v=C.translate(c,a,table,tlb);last=v;tlb=v.tlb;
      $('vm-fields').innerHTML=`<div class="field"><small>虚拟页号 · ${v.vpnBits} 位</small><strong>${bin(v.vpn,v.vpnBits)} = ${v.vpn}</strong></div><div class="field"><small>页内偏移 · ${v.offsetBits} 位</small><strong>${bin(v.offset,v.offsetBits)} = ${v.offset}</strong></div><div class="field"><small>物理页框 · ${v.frameBits} 位</small><strong>${v.frame===null?'—':bin(v.frame,v.frameBits)}</strong></div>`;
      const status={hit:'TLB 命中',miss:'TLB 未命中 · 页表有效',fault:'缺页 · 停止转换'}[v.status];
      $('vm-result').innerHTML=`<span class="state-pill ${v.status==='fault'?'fault':''}">${status}</span> ${v.status==='fault'?'页表 P=0，需由操作系统装页；本次没有物理地址和完整访问时延。':`${hex(a)} → ${hex(v.physical)}；物理地址 = ${v.frame}×${c.pageSize}+${v.offset} = ${v.physical}。`}`;
      const steps=[`拆地址：VPN=${v.vpn}，偏移=${v.offset}。`,v.status==='hit'?`查 TLB：命中页框 ${v.frame}，跳过主存页表。`:'查 TLB：未命中，访问主存中的页表。',v.status==='fault'?'页表 P=0：触发缺页异常，交由操作系统处理。':v.status==='hit'?`拼接页框与偏移，访问一次主存取得数据。`:`页表 P=1：得到页框 ${v.frame}，更新 TLB，再访问主存取得数据。`];
      $('vm-steps').innerHTML=steps.map(t=>`<li>${t}</li>`).join('');
      $('vm-metrics').innerHTML=metric('虚拟地址宽度',c.virtualBits+' 位')+metric('物理地址宽度',c.physicalBits+' 位')+metric('主存访问次数',v.accesses+(v.status==='fault'?' 次页表读':' 次'))+metric('本次完整时延',v.ns===null?'未完成':v.ns+' ns');
      $('edit-vpn').value=v.vpn;$('edit-frame').value=v.frame??0;renderTables();average();
    });}
    function reset(){table=Array.from({length:16},(_,vpn)=>({vpn,present:vpn%2===0,frame:Math.floor(vpn/2)}));tlb=[];last=null;$('virtual-address').value=hex(2*number('page-size')+Math.min(0x345,number('page-size')-1));visit();}
    $('page-size').onchange=reset;$('translate').onclick=visit;$('virtual-address').addEventListener('keydown',e=>{if(e.key==='Enter')visit();});
    function clearResult(){last=null;$('vm-result').textContent='映射或访问条件已改变，请重新访问地址。';$('vm-steps').innerHTML='';$('vm-fields').innerHTML='';$('vm-metrics').innerHTML='';renderTables();}
    $('clear-tlb').onclick=()=>{tlb=[];clearResult();};
    $('map-page').onclick=()=>{const vpn=number('edit-vpn'),frame=number('edit-frame');const affected=table.filter(e=>e.vpn===vpn||(e.present&&e.frame===frame)).map(e=>e.vpn);table=table.map(e=>e.vpn===vpn?{vpn,present:true,frame}:e.present&&e.frame===frame?{...e,present:false}:e);tlb=tlb.filter(e=>!affected.includes(e.vpn));clearResult();};
    $('unmap-page').onclick=()=>{const vpn=number('edit-vpn');table[vpn].present=false;tlb=tlb.filter(e=>e.vpn!==vpn);clearResult();};
    $('tlb-time').onchange=$('memory-time').onchange=()=>{clearResult();guard(average);};$('hit-rate').oninput=()=>guard(average);reset();
  }
  ({'memory-expansion':setupMemory,'cpu-execution':setupCpu,'cpu-pipeline':setupPipeline,'virtual-memory':setupVirtual}[kind])();
  let quizIndex=0,submitted=false,answered=0,correct=0;
  globalThis.quizState={current:null};
  $('practice').innerHTML=`<section class="panel"><div class="quiz-head"><h2>随堂计算 · 原创 408 考点练习</h2><span id="quiz-score">已答 0 题</span></div><p class="note">四类题型轮换；先计算，再提交。支持十进制或 0x 十六进制数，Enter 提交；判分后按 Enter 进入下一题。</p><p id="quiz-prompt" class="quiz-prompt"></p><div id="quizAnswer" class="quiz-answer-row"><label>你的计算结果<input id="quizInput" autocomplete="off" spellcheck="false" placeholder="输入数值"></label><button id="quizSubmit" class="primary">提交答案</button><button id="quizNext" disabled>下一题 →</button></div><p id="quiz-error" class="error" role="alert"></p><div id="quiz-feedback" class="quiz-feedback" aria-live="polite"></div></section>`;
  function showQuestion(){const q=C.quiz(kind,quizIndex);quizState.current=q;submitted=false;$('quiz-prompt').textContent=q.prompt;$('quizInput').value='';$('quizInput').disabled=false;$('quizSubmit').disabled=false;$('quizNext').disabled=true;$('quiz-feedback').textContent='';$('quiz-feedback').className='quiz-feedback';$('quiz-error').textContent='';window.__platformLink?.recordQuestionShown(q,$('quiz-prompt'));}
  function submit(){
    if(submitted)return;const raw=$('quizInput').value.trim();
    if(!raw||!Number.isFinite(Number(raw))){$('quiz-error').textContent='请先输入有效数值，例如 16 或 0x10。';return;}
    const q=quizState.current,ok=Math.abs(Number(raw)-q.answer)<1e-7;submitted=true;answered++;if(ok)correct++;
    $('quiz-error').textContent='';$('quiz-score').textContent=`答对 ${correct} / ${answered} 题`;$('quizInput').disabled=true;$('quizSubmit').disabled=true;$('quizNext').disabled=false;
    $('quiz-feedback').className='quiz-feedback '+(ok?'correct':'wrong');$('quiz-feedback').textContent=`${ok?'回答正确':'这道题还需练习'}。参考答案：${q.answer}。${q.explain}`;
    window.__platformLink?.recordQuizAnswer(ok,q,raw);$('quizNext').focus();
  }
  $('quizSubmit').onclick=submit;$('quizNext').onclick=()=>{quizIndex++;showQuestion();$('quizInput').focus();};$('practice').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName!=='BUTTON'){e.preventDefault();submitted?$('quizNext').click():submit();}});
  let quizStarted=false;
  document.querySelector('.lab-tabs').classList.add('mode-tabs');
  document.querySelector('[data-view="demo"]').classList.add('active');
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{pause();const quiz=b.dataset.view==='quiz';work.hidden=quiz;$('practice').hidden=!quiz;document.querySelectorAll('[data-view]').forEach(el=>{el.setAttribute('aria-pressed',String(el===b));el.classList.toggle('active',el===b);});if(quiz&&!quizStarted){quizStarted=true;showQuestion();}});
})();
