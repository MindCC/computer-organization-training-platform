'use strict'
const byId=id=>document.getElementById(id)
const faces={
 idle:['待命','我在这里。点击小芯，随时提问。'],
 listening:['倾听','输入框获得焦点。只表示正在输入，不开启麦克风。'],
 thinking:['思考','已提交课程问题，正在等待答复。'],
 searching:['检索','仅在收到真实检索开始事件后使用。'],
 checking:['检测','正在检查本次电路，等待服务器返回。'],
 attention:['待修正','先看一组反例，再决定下一步。'],
 success:['通过','只庆祝当前已验证的步骤，不推断长期掌握程度。'],
 sleep:['休眠','长时间没有操作时安静待命，立即响应唤醒。'],
 error:['中断','连接未完成，保留输入，允许重试。']
}
function button(label,fn,primary=false){
 const b=document.createElement('button');b.textContent=label;b.onclick=fn
 if(primary)b.className='solid'
 return b
}
for(const [state,[name,desc]] of Object.entries(faces)){
 const b=button(name,()=>{
  for(const el of byId('faces').children)el.setAttribute('aria-pressed',String(el===b))
  for(const id of ['tiny','small','big'])byId(id).src='assets/'+state+'.svg'
  byId('note').textContent=name+'　/　'+desc
 })
 const img=document.createElement('img');img.src='assets/'+state+'.svg';img.alt=''
 b.prepend(img);byId('faces').append(b)
}
byId('faces').firstElementChild.click()
function page(lab){
 byId('role').hidden=lab;byId('lab').hidden=!lab
 byId('showRole').setAttribute('aria-pressed',String(!lab))
 byId('showLab').setAttribute('aria-pressed',String(lab))
 window.scrollTo(0,0)
}
byId('showRole').onclick=()=>page(false)
byId('start').onclick=byId('showLab').onclick=()=>page(true)
function say(state,title,text,...actions){
 byId('mode').textContent=faces[state][0]
 byId('expression').src='assets/'+state+'.svg'
 const h=document.createElement('h3'),p=document.createElement('p')
 h.textContent=title;p.textContent=text
 byId('response').replaceChildren(h,p)
 byId('actions').replaceChildren(...actions.map(([label,fn],i)=>button(label,fn,!i)))
}
function log(text){const li=document.createElement('li');li.textContent=text;byId('trace').append(li)}
function cases(linked){
 return Array.from({length:8},(_,i)=>{
  const a=i>>2,b=i>>1&1,c=i&1,p=a^b,s=p^c
  const cout=(a&b)|(linked?(p&c):0),expected=Number(a+b+c>=2)
  return {values:[a,b,c,s,cout,expected],pass:cout===expected}
 })
}
function table(){
 const linked=byId('connect').checked
 byId('wire').setAttribute('stroke',linked?'#00766d':'#ad5f08')
 byId('wire').setAttribute('stroke-dasharray',linked?'none':'5 5')
 const rows=cases(linked)
 byId('rows').replaceChildren(...rows.map(({pass,values})=>{
  const row=document.createElement('tr');if(!pass)row.className='miss'
  for(const n of values)row.insertCell().textContent=n
  return row
 }))
 return rows.filter(r=>!r.pass)
}
function inspect(){
 const fails=table()
 log('本地计算 8 组输入，'+fails.length+' 组进位异常。')
 if(fails.length===0)return say('success','8 组输入全部通过','你补齐了第二条进位路径。再试一道两位加法，看看进位怎样传到下一位。',['开始变式复测',quiz])
 const [a,b,c,s,out,expected]=fails[0].values
 say('attention','看看这组进位','A = '+a+'，B = '+b+'，Cin = '+c+'。和位 S = '+s+' 正确，Cout 实际为 '+out+'，预期为 '+expected+'。哪一级应该产生进位？',['给我一个提示',hint],['定位到电路',locate])
}
function locate(){byId('connect').focus();byId('connect').scrollIntoView({block:'center'})}
function hint(){log('查看概念提示。');say('attention','先算中间值 P','P = A ⊕ B。当 P 和 Cin 都是 1 时，第二个半加器会输出什么？检查 C2 有没有到达或门。',['去检查 C2',locate])}
function quiz(){
 function answer(n){
  log('变式题作答 '+n+'。')
  if(n==='100')say('success','这次复测通过了','最低位产生的进位传给了高位，高位又产生了进位。你可以从检测记录回看整个过程。',['重新体验',reset])
  else say('attention','再检查一次高位','最低位的 1 + 1 会向高位传递一个 1。试着在高位也加上它。',['重新作答',quiz])
 }
 say('idle','换成两位加法','二进制 11 + 01 等于多少？请保留最高进位。',...['010','100','110'].map(x=>[x,()=>answer(x)]))
}
function reset(){
 byId('connect').checked=false;byId('trace').replaceChildren();inspect()
}
byId('connect').onchange=()=>{
 table();say('idle','线路已改变','表格已按开关重算。请重新验证当前线路。',['验证当前修改',inspect])
 if(window.matchMedia('(max-width:900px)').matches)byId('mode').scrollIntoView({block:'center'})
}
byId('reset').onclick=reset;reset()
