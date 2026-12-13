const fs = require('fs');
const { resolve } = require('./resolve-helper.cjs');
let block = 0;
resolve('prototype/src/App.jsx', (ours, theirs) => {
  block += 1;
  if (block === 1) {
    // 保留分支的 activeLabId 变量定义（后续块引用），但 ours 的内联写法也保留可读性
    return theirs;
  }
  if (block === 2) {
    // 统一用 activeLabId，依赖数组同步
    return theirs;
  }
  // 第三块：同时保留实训平台的 onOpenCourseLab 与分支的 course-labs 视图
  const oursLine = ours.join('\n');
  const theirsLine = theirs.join('\n');
  const training = oursLine.split('\n').find(l => l.includes('activeView === \'training\'')) || '';
  const courseLabs = theirsLine.split('\n').find(l => l.includes('activeView === \'course-labs\'')) || '';
  const out = [];
  if (training) out.push(training);
  if (courseLabs) out.push(courseLabs);
  return out;
});
console.log('blocks resolved:', block);
