// 无依赖。只生成独立的 UI 矢量符号，不处理角色原图。
import {writeFileSync} from 'node:fs'
const eyes='<path d="M36 43v10m24-10v10" stroke-width="7"/>'
const smile='<path d="M44 54q4 4 8 0" stroke-width="2.6"/>'
const happy='<path d="M30 50q6-12 12 0m12 0q6-12 12 0" stroke-width="4.5"/>'
const closed='<path d="M30 50h10m16 0h10" stroke-width="4"/>'
const dot=(x,y,r)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="currentColor" stroke="none"/>'
const variants={
 idle:eyes+smile,
 listening:'<path d="M32 41v10m24-10v10" stroke-width="7"/><circle cx="44" cy="55" r="2"/>',
 thinking:dot(34,49,3)+dot(48,47,4)+dot(62,45,5),
 searching:'<circle cx="43" cy="46" r="10" stroke-width="4"/><path d="M51 53l10 8" stroke-width="5"/>',
 checking:'<path d="M28 44v-5h7m26 0h7v5M28 53v5h7m26 0h7v-5M32 48h32" stroke-width="3"/>',
 attention:'<path d="M34 43v10m26-9v9m-16 3h8" stroke-width="5"/>',
 success:happy+smile,
 sleep:closed+smile,
 error:'<path d="M32 46h9m14 0h9M43 57q5-5 10 0" stroke-width="4"/>'
}
for(const [state,face] of Object.entries(variants)){
 const color=({attention:'#ffcf7a',error:'#ffac98',sleep:'#a1c3ce'})[state]||'#65ffe0'
 const pins=[35,48,61].map(y=>[2,80].map(x=>'<rect x="'+x+'" y="'+(y-4)+'" width="14" height="8" rx="3" fill="url(#gold)" stroke="#78542c" stroke-width="1.2"/>').join('')).join('')
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 84" width="96" height="84">
<defs>
<linearGradient id="shell" x2=".3" y2="1"><stop stop-color="#fff"/><stop offset=".55" stop-color="#f1fbff"/><stop offset="1" stop-color="#afc5d2"/></linearGradient>
<linearGradient id="gold" x2="0" y2="1"><stop stop-color="#ffeac3"/><stop offset="1" stop-color="#ce8a3c"/></linearGradient>
<linearGradient id="leaf" x2="1" y2=".8"><stop stop-color="#80ffed"/><stop offset=".8" stop-color="#009e98"/></linearGradient>
<linearGradient id="glass" x2=".7" y2="1"><stop stop-color="#365867"/><stop offset=".55" stop-color="#081929"/><stop offset="1" stop-color="#123344"/></linearGradient>
</defs>
<path d="M47 21Q46 2 73 2Q70 20 47 17" fill="url(#leaf)" stroke="#036d74" stroke-width="2"/><path d="M47 22Q49 14 68 5" fill="none" stroke="#e3fffa" stroke-width="2.4"/>
${pins}
<rect x="10" y="18" width="76" height="61" rx="21" fill="url(#shell)" stroke="#59717d" stroke-width="2"/>
<rect x="16" y="25" width="64" height="47" rx="16" fill="url(#glass)" stroke="#008882" stroke-width="2"/>
<g stroke="${color}" color="${color}" fill="none" stroke-linecap="round" stroke-linejoin="round">${face}</g>
</svg>`
 writeFileSync(new URL('../assets/'+state+'.svg',import.meta.url),svg)
}
