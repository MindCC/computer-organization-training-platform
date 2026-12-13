// 仅验证交接包示例。空内存库和合成数据，无应用连接。
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,existsSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {shouldOffer,summarize} from './next-phases.mjs'
const root=new URL('../',import.meta.url)
const read=name=>readFileSync(new URL(name,root),'utf8')
for(const name of readdirSync(root).filter(f=>f.endsWith('.md'))){
 for(const [,path] of read(name).matchAll(/\]\(([^)]+)\)/g)){
  assert.ok(existsSync(new URL(path,root)),name+' missing '+path)
 }
}
const list=read('acceptance.csv').trim().split(/\r?\n/).slice(1)
assert.equal(list.length,46)
const ids=new Set(list.map(row=>row.split('","')[1]))
for(const [letter,total] of Object.entries({A:6,B:13,S:13,T:14})){
 const spec=read('AB'.includes(letter)?'03-acceptance.md':'07-acceptance.md')
 for(let i=1;i<=total;i++){
  const id=letter+String(i).padStart(2,'0')
  assert.ok(ids.has(id)&&spec.includes('| '+id+' '),id)
 }
}
const db=new DatabaseSync(':memory:')
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE users(id INTEGER PRIMARY KEY);
CREATE TABLE classes(id INTEGER PRIMARY KEY);
CREATE TABLE learning_coach_runs(id INTEGER PRIMARY KEY);
INSERT INTO users VALUES(1);
INSERT INTO classes VALUES(2);
INSERT INTO learning_coach_runs VALUES(3);`)
const migrate=()=>{for(const phase of [2,3])db.exec(read('reference/phase'+phase+'.sql'))}
migrate()
db.exec(`INSERT INTO xx_preferences VALUES(1,'course','hint','brief',1,'settings','t',NULL);
INSERT INTO xx_publications VALUES(2,'adder','kb-1',1,2,'digest','withdrawn','t');
INSERT INTO xx_run_steps VALUES(3,1,'diagnosed','carry','abc','structure',1,'t');
INSERT INTO xx_nudges VALUES(1,'run/3','retry','t','offered','t');
INSERT INTO xx_retest_facts VALUES(3,1,'t',NULL,NULL,NULL,0,'unknown',NULL);`)
const add=db.prepare("INSERT INTO xx_policies VALUES(?,2,'adder','tutoring',?,1,0,?,'{}','{}',1,'t')")
add.run(1,1,'active');add.run(2,2,'approved')
db.exec("INSERT INTO xx_run_policy VALUES(3,1,1,'digest','{}','t');INSERT INTO xx_policy_log VALUES(1,1,1,'activate','fixture','t');")
migrate()
assert.equal(db.prepare('SELECT state FROM xx_publications').get().state,'withdrawn')
assert.throws(()=>db.exec("UPDATE xx_policies SET state='active' WHERE id=2"),/UNIQUE/)
assert.throws(()=>db.exec("UPDATE xx_retest_facts SET passed=1"),/CHECK/)
assert.throws(()=>db.exec("UPDATE xx_preferences SET revoked_at='t2'"),/CHECK/)
assert.throws(()=>db.exec("UPDATE xx_preferences SET owner_id=999"),/FOREIGN KEY/)
db.exec("BEGIN; UPDATE xx_policies SET state='retired' WHERE id=1; UPDATE xx_policies SET state='active' WHERE id=2; ROLLBACK;")
assert.equal(db.prepare("SELECT id FROM xx_policies WHERE state='active'").get().id,1)
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
db.close()
const steps=['a','b','c'].map(draft=>({draft,signal:'carry'}))
const input={enabled:true,steps,now:600000,last:0}
assert.equal(shouldOffer(input),true)
for(const extra of [{enabled:false},{restricted:true},{seen:true},{now:599999},{steps:[steps[0],steps[0],steps[1]]},{steps:[...steps,{signal:'pass',draft:'d'}]}])assert.equal(shouldOffer({...input,...extra}),false)
const row=(owner,pass,extra={})=>({owner,pass,run:owner,group:1,challenge:'adder',task:1,attempt:1,policy:1,hint:0,prior:0,start:10,submit:20,...extra})
const rows=[row(1,0),row(1,1,{attempt:2,start:30,submit:40}),row(2,1,{prior:1}),row(3,null,{submit:null}),row(4,1),row(5,1,{submit:100}),row(6,1),row(6,1,{run:7,start:40,submit:50,policy:2})]
assert.deepEqual(summarize(rows.reverse(),100),[{policy:1,started:6,submitted:4,passed:3,independent:3,independentPassed:2,missing:2,passRate:.75,independentRate:2/3}])
assert.equal(summarize([row(1,null,{submit:null})],100)[0].passRate,null)
console.log('PASS: local links, 46 unique cases, SQLite example schemas x2, constraints, rollback, nudges, first-attempt metrics')
