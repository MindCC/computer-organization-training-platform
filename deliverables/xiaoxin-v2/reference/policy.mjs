// 纯函数示例，只产生建议。接口授权、所有权校验、评分仍由原服务负责。
export function nextStep({run,blocked=false,busy=false,stale=false,unsupported=false,conflict=false}={}) {
 if (blocked) return 'blocked'
 if (busy) return 'wait'
 if (conflict) return 'reload'
 if (unsupported) return 'concept'
 if (!run) return 'diagnose'
 if (!Number.isSafeInteger(run.revision)||run.revision<1) return 'reload'
 if (run.status==='retesting') return 'resume'
 if (run.status==='retest_passed') return stale?'newRun':'summary'
 if (!['diagnosed','repaired','retest_failed'].includes(run.status)) return 'reload'
 if (stale) return 'verify'
 if (run.repaired) return run.status==='retest_failed'?'retry':'retest'
 if (run.status!=='diagnosed') return 'reload'
 if (run.diagnosis?.issues?.length) return 'structure'
 const rows=run.diagnosis?.cases
 if (!Array.isArray(rows)||!rows.length) return 'clarify'
 if (rows.some(r=>Object.values(r.actual??{}).some(v=>v==='unknown'))) return 'structure'
 return rows.some(r=>r.passed===false)?'counterexample':'clarify'
}
export function avatar({pending,error,stale,verified,needsWork,typing,asleep}={}){
 if (pending) return ({diagnose:'checking',verify:'checking',lookup:'searching'})[pending]??'thinking'
 if (error) return 'error'
 if (stale) return 'idle'
 if (needsWork) return 'attention'
 if (verified) return 'success'
 if (typing) return 'listening'
 return asleep?'sleep':'idle'
}
