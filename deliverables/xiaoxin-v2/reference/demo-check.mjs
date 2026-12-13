// 离线样稿行为自检。最小 DOM 替身只验证事件与计算，不模拟浏览器布局。
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
class Element {
 children=[];attrs={};textContent=''
 append(...els){this.children.push(...els)}
 prepend(...els){this.children.unshift(...els)}
 replaceChildren(...els){this.children=els}
 insertCell(){const e=new Element();this.append(e);return e}
 setAttribute(k,v){this.attrs[k]=v}
 get firstElementChild(){return this.children[0]}
 click(){this.onclick()}
 focus(){}
 scrollIntoView(){}
}
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const nodes=Object.fromEntries([...read('index.html').matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element()]))
const document={getElementById:id=>nodes[id],createElement:()=>new Element()}
vm.runInNewContext(read('preview.js'),{document,window:{scrollTo(){},matchMedia:()=>({matches:true})}})
assert.equal(nodes.faces.children.length,9)
for(const face of nodes.faces.children){
 face.click();assert.equal(nodes.tiny.src,face.children[0].src)
}
nodes.start.click()
assert.equal(nodes.lab.hidden,false)
const misses=()=>nodes.rows.children.filter(x=>x.className==='miss').length
const action=n=>nodes.actions.children[n].click()
const title=()=>nodes.response.children[0].textContent
assert.equal(misses(),2)
action(0);assert.match(title(),/中间值/);action(0)
nodes.connect.checked=true;nodes.connect.onchange()
assert.equal(misses(),0);assert.match(title(),/改变/)
action(0);assert.match(title(),/全部通过/)
action(0);action(0);assert.match(title(),/高位/)
action(0);action(1);assert.match(title(),/复测通过/)
nodes.reset.click();assert.equal(misses(),2)
nodes.showRole.click();assert.equal(nodes.lab.hidden,true)
console.log('PASS: avatar selector, demo navigation, hint, edit, verify, wrong answer, retry, pass and reset (DOM stub)')
