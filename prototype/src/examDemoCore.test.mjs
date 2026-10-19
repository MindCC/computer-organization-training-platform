import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const scope={};
vm.runInNewContext(readFileSync(new URL('../public/demos/exam-core.js',import.meta.url),'utf8'),scope);
const C=scope.ExamCore;
const config={chipDepth:1024,chipWidth:4,depth:4096,width:16,base:32768,unit:'word'};

test('字位扩展：行列、位域、基址与每组边界按编址单位计算',()=>{
  for(const unit of ['word','byte']) {
    const c={...config,unit};const bytes=unit==='byte'?2:1;
    const m=C.expansion(c,32768+3072*bytes+(bytes-1));
    assert.equal(m.banks,4);assert.equal(m.columns,4);assert.equal(m.chips,16);
    assert.equal(m.bank,3);assert.equal(m.internal,0);assert.equal(m.byteOffset,bytes-1);
    assert.equal(m.internalBits,10);assert.equal(m.selectBits,2);assert.equal(m.byteBits,bytes-1);
    assert.equal(m.ranges[3].start,32768+3072*bytes);assert.equal(m.ranges[3].end,32768+4096*bytes-1);
    for(let bank=0;bank<4;bank++) for(const offset of [0,1023]){
      const value=C.expansion(c,32768+(bank*1024+offset)*bytes);
      assert.equal(value.bank,bank);assert.equal(value.internal,offset);
    }
  }
  assert.equal(C.expansion({...config,depth:1024},32768).selectBits,0);
  assert.equal(C.expansion({...config,width:4},32768).columns,1);
});
test('非法规格与越界不静默截断地址',()=>{
  for(const c of [{...config,depth:3000},{...config,width:6},{...config,base:1},{...config,chipDepth:8192},{...config,unit:'byte',width:4}])assert.throws(()=>C.expansion(c,c.base));
  for(const a of [-1,32767,36864,NaN,32768.5])assert.throws(()=>C.expansion(config,a));
});
test('CPU 从真实逐拍状态得到 LOAD→ADD→STORE，旧快照不被后续修改',()=>{
  const trace=C.cpuTrace({a:5,b:3,program:'sum'}),end=trace.at(-1);
  assert.equal(end.registers[3],8);assert.equal(end.memory[264],8);assert.equal(end.pc,20);assert.equal(end.halted,true);
  assert.equal(trace[0].registers[3],0);assert.equal(trace[0].memory[264],0);
  const firstFetch=trace.find(s=>s.micro==='PC → MAR');assert.equal(firstFetch.mar,0);assert.equal(firstFetch.pc,0);
  const reads=trace.filter(s=>s.stage==='IF'&&s.signals.includes('MemRead'));assert.equal(reads.length,5);
  assert.equal(trace.filter(s=>s.signals.includes('MemWrite')).length,1);
  assert.equal(end.flags.V,0);
});
test('CPU 分支依赖 Z，32位补码截断与溢出标志正确',()=>{
  const zero=C.cpuTrace({a:5,b:-5,program:'branch'}).at(-1);
  assert.equal(zero.flags.Z,1);assert.equal(zero.memory[264],0);assert.equal(zero.pc,24);
  const nonzero=C.cpuTrace({a:5,b:3,program:'branch'});assert(nonzero.some(s=>s.signals.includes('MemWrite')));
  const over=C.cpuTrace({a:2147483647,b:1,program:'sum'}).at(-1);
  assert.equal(over.registers[3],-2147483648);assert.equal(over.flags.V,1);assert.equal(over.flags.Z,0);
  assert.throws(()=>C.cpuTrace({a:2147483648,b:1}));
  for(const [a,b] of [[-2147483648,-1],[-2147483648,2147483647],[-1,-1],[0,0],[2147483647,2147483647]]){
    const end=C.cpuTrace({a,b}).at(-1);assert.equal(end.registers[3],(a+b)|0);
    assert.equal(end.flags.V,Number(a+b< -2147483648||a+b>2147483647));assert.equal(end.flags.Z,Number(((a+b)|0)===0));
  }
});
test('流水线：独立指令 n+4，转发消除 ALU RAW，但 load-use 停一拍',()=>{
  assert.equal(C.pipeline('independent',true).cycles,10);
  assert.equal(C.pipeline('independent',false).stalls,0);
  const raw=C.pipeline('raw',true),blocked=C.pipeline('raw',false);
  assert.equal(raw.cycles,8);assert.equal(raw.stalls,0);assert.equal(blocked.cycles,12);assert.equal(blocked.stalls,4);
  const load=C.pipeline('load-use',true);assert.equal(load.cycles,9);assert.equal(load.stalls,1);
  assert.equal(load.rows[1].ex,5);assert.equal(load.rows[2].id,5);
  for(const name of ['raw','load-use','independent']) for(const forwarding of [true,false]){
    const p=C.pipeline(name,forwarding);
    for(const r of p.rows){
      assert.equal(r.wb,r.ex+2);
      for(const dep of r.dependencies){const producer=p.rows[dep.producer];assert(r.ex>=(forwarding?producer.ex+(producer.op==='LOAD'?2:1):producer.wb+1));}
    }
  }
});
test('TLB miss 与缺页分开；页号/偏移、物理地址、串行时延',()=>{
  const cfg={pageSize:4096,virtualBits:16,physicalBits:15,tlbNs:10,memoryNs:100};
  const table=Array.from({length:16},(_,vpn)=>({vpn,present:vpn%2===0,frame:Math.floor(vpn/2)}));
  const miss=C.translate(cfg,0x2345,table,[]);assert.equal(miss.status,'miss');assert.equal(miss.vpn,2);assert.equal(miss.offset,0x345);assert.equal(miss.physical,0x1345);assert.equal(miss.ns,210);
  const hit=C.translate(cfg,0x2345,table,miss.tlb);assert.equal(hit.status,'hit');assert.equal(hit.ns,110);
  const fault=C.translate(cfg,0x1345,table,hit.tlb);assert.equal(fault.status,'fault');assert.equal(fault.physical,null);assert.equal(fault.ns,null);assert.equal(fault.tlb.length,1);
  assert.equal(C.translationAverage(cfg,0.9),120);assert.equal(C.translationAverage(cfg,0),210);assert.equal(C.translationAverage(cfg,1),110);
  assert.throws(()=>C.translate(cfg,65536,table,[]));assert.throws(()=>C.translate({...cfg,pageSize:3000},0,table,[]));
  let tlb=[];for(const vpn of [0,2,4,6,8])tlb=C.translate(cfg,vpn*4096,table,tlb).tlb;assert.equal(tlb.length,4);assert(!tlb.some(e=>e.vpn===0));
});
test('四类原创计算题的答案独立验算，顺序轮换且含解析',()=>{
  for(const kind of ['memory-expansion','cpu-execution','cpu-pipeline','virtual-memory'])for(let i=0;i<20;i++){
    const q=C.quiz(kind,i);assert(q.prompt&&q.explain);assert(Number.isFinite(q.answer));
    const n=Math.floor(i/4),m=i%4;
    const expected={
      'memory-expansion':[16,2,10+n%3,8192*2**(n%3)-1],
      'cpu-execution':[4*n+4,10+2*n,-2147483648,7],
      'cpu-pipeline':[10,0,4,1],
      'virtual-memory':[0x345+n,0x1345+n,210,120],
    }[kind][m];
    assert.equal(q.answer,expected,`${kind} question ${i}`);assert.notEqual(C.quiz(kind,0).prompt,C.quiz(kind,1).prompt);
  }
});
