const fs = require('fs');
const { resolve } = require('./resolve-helper.cjs');
let block = 0;
resolve('prototype/src/components/LabPage.jsx', (ours, theirs) => {
  block += 1;
  if (block === 1) {
    // 保留 createPortal 导入（小芯面板需要），并确保没有 BOM
    return ours.map(l => l.replace(/^\uFEFF/, ''));
  }
  // 冲突块 2：返回按钮 —— 分支改为回「讲义实验」视图，HEAD 是退出课程实验
  return theirs;
});
console.log('blocks:', block);
