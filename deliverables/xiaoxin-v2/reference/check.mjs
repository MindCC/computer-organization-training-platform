import {readFileSync,existsSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import vm from 'node:vm'
import {nextStep,avatar} from './policy.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const script=read('preview.js')
const html=read('index.html')
for(const [,id] of script.matchAll(/byId\('([^']+)'\)/g))assert.ok(html.includes('id="'+id+'"'),id)
for(const [,path] of html.matchAll(/(?:href|src)="([^"]+)"/g))assert.ok(existsSync(new URL('../'+path,import.meta.url)),path)
const png=readFileSync(new URL('../assets/xiaoxin.png',import.meta.url))
assert.equal(png[25],6)
console.log('RGBA',png.readUInt32BE(16),png.readUInt32BE(20))
for(const state of 'idle listening thinking checking attention searching success sleep error'.split(' ')){
 const svg=read('assets/'+state+'.svg')
 assert.ok(svg.includes('viewBox="0 0 96 84"')&&!/script|href=/.test(svg))
}
new vm.Script(script)
const cases=vm.runInNewContext('('+script.slice(script.indexOf('function cases('),script.indexOf('function table('))+')')
for(const connected of [false,true]){
 const all=cases(connected)
 assert.equal(all.length,8)
 assert.equal(all.filter(x=>x.pass).length,connected?8:6)
 for(const {values:[a,b,c,s,out,expected],pass} of all){
 assert.equal(a+b+c,s+2*expected);assert.equal(pass,out===expected)
 }
}
const wrong={revision:1,status:'diagnosed',diagnosis:{cases:[{passed:false,actual:{Cout:0}}]}}
const ok={revision:2,status:'repaired',repaired:true}
for(const [state,result] of [
 [{},'diagnose'],[{blocked:true},'blocked'],[{unsupported:true},'concept'],[{busy:true},'wait'],[{conflict:true},'reload'],
 [{run:wrong},'counterexample'],[{run:{...wrong,diagnosis:{issues:[{}]}}},'structure'],[{run:{...wrong,diagnosis:{cases:[{actual:{S:'unknown'}}]}}},'structure'],
 [{run:ok},'retest'],[{run:ok,stale:true},'verify'],[{run:{...ok,status:'retesting'},stale:true},'resume'],
 [{run:{...ok,status:'retest_failed'}},'retry'],[{run:{...ok,status:'retest_passed'}},'summary'],[{run:{...ok,status:'retest_passed'},stale:true},'newRun'],
 [{run:{...wrong,status:'unknown'}},'reload']
])assert.equal(nextStep(state),result)
assert.equal(avatar({pending:'verify',verified:true}),'checking')
assert.equal(avatar({stale:true,verified:true}),'idle')
assert.equal(avatar({error:true,verified:true}),'error')
console.log('PASS: local assets, literal DOM ids, JS syntax, two truth tables, 15 policy cases and 3 expression priorities')
