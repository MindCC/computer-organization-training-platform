const { execSync } = require('child_process');
const fs = require('fs');
const text = execSync('git show main:prototype/src/labs/freeform/engine.js', { maxBuffer: 20 * 1024 * 1024 });
fs.writeFileSync('prototype/src/labs/freeform/engine.js', text);
const s = fs.readFileSync('prototype/src/labs/freeform/engine.js', 'utf8');
console.log('len', s.length, 'hasBOM', s.charCodeAt(0) === 0xFEFF, 'CRLF', s.includes('\r\n'));
