const fs = require('fs');
const { resolve } = require('./resolve-helper.cjs');

// package.json：两边 test glob 取并集（保留 labs 与 freeform 两套目录）
resolve('prototype/package.json', (ours, theirs) => {
  const oursLine = ours.find(l => l.includes('"test"'));
  const theirsLine = theirs.find(l => l.includes('"test"'));
  if (!oursLine) return theirs;
  if (!theirsLine) return ours;
  // 以 ours 为基础，补上 theirs 里 ours 缺失的 glob 段
  const grab = s => (s.match(/src\/[^\s"]+/g) || []);
  const merged = new Set([...grab(oursLine), ...grab(theirsLine)]);
  const rebuilt = oursLine.replace(/src\/[^\s"]+/g, '');
  const head = oursLine.split(' ').slice(0, 2).join(' '); // "test": "node --test
  const line = `    "test": "node --test ${[...merged].join(' ')}",`;
  return [line];
});

// db.js：采纳分支新增的 score_details 列（ours 为空）
resolve('prototype/server/db.js', (ours, theirs) => theirs);

// apiClient.js：保留 HEAD 的异步轮询版（分支单参数调用是其子集）
resolve('prototype/src/apiClient.js', (ours, theirs) => ours);

// useLabState.js：两边导出名都要（exitCourseLab 与 handleCourseLabResult）
resolve('prototype/src/hooks/useLabState.js', (ours, theirs) => {
  const oursText = ours.join('\n');
  const theirsText = theirs.join('\n');
  const names = new Set();
  for (const t of [oursText, theirsText]) {
    for (const m of t.matchAll(/(exitCourseLab|handleCourseLabResult)/g)) names.add(m[1]);
  }
  const rebuilt = oursText.replace('exitCourseLab', [...names].join(', '));
  return [rebuilt];
});

// TeacherCourseWorkbench.jsx：保留 HEAD 的 readOnly props
resolve('prototype/src/components/TeacherCourseWorkbench.jsx', (ours, theirs) => ours);
