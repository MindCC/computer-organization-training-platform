// 教学规则、评测口径的可执行示例。调用前由服务端确认数据范围、身份、实验和版本。
export function shouldOffer({steps,restricted,enabled,seen,now,last=null}){
 if(restricted || !enabled || seen || !Number.isFinite(now)) return false
 if(last!==null && (!Number.isFinite(last)|| now-last<10*60*1000))return false
 const tail=steps.slice(-3)
 const first=tail[0]
 return tail.length===3 && new Set(tail.map(x=>x.draft)).size===3 &&
  tail.every(x=>x.draft && x.signal===first.signal && ['wiring','sum','carry'].includes(x.signal))
}
// 输入是权限过滤后的 cohort 行。每行代表一次开始，时间为 UTC 毫秒。
// 分组前跨策略去重，以同一学生、班级、实验、任务的第一次开始归属策略。
export function summarize(rows,cutoff){
 const first=new Map()
 for(const r of [...rows].sort((a,b)=>a.start-b.start||a.run-b.run||a.attempt-b.attempt)){
  if(r.start>=cutoff)continue
  const key=JSON.stringify([r.owner,r.group,r.challenge,r.task])
  if(!first.has(key))first.set(key,r)
 }
 const out=new Map()
 for(const r of first.values()){
  const key=r.policy
  const g=out.get(key)??{started:0,submitted:0,passed:0,independent:0,independentPassed:0}
  out.set(key,g);g.started++
  if(r.submit==null||r.submit>=cutoff||![0,1].includes(r.pass))continue
  g.submitted++;g.passed+=r.pass
  if(r.hint===0&&r.prior===0){
   g.independent++;g.independentPassed+=r.pass
  }
 }
 return [...out.entries()].map(([policy,g])=>({policy,...g,missing:g.started-g.submitted,
  passRate:g.submitted?g.passed/g.submitted:null,
  independentRate:g.independent?g.independentPassed/g.independent:null}))
}
