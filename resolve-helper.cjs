const fs = require('fs');
function resolve(file, pick) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const out = [];
  let mode = null, ours = [], theirs = [];
  for (const line of lines) {
    if (line.startsWith('<<<<<<<')) { mode = 'ours'; ours = []; theirs = []; continue; }
    if (line.startsWith('=======') && mode === 'ours') { mode = 'theirs'; continue; }
    if (line.startsWith('>>>>>>>') && mode === 'theirs') {
      out.push(...pick(ours, theirs));
      mode = null; continue;
    }
    if (mode === 'ours') ours.push(line);
    else if (mode === 'theirs') theirs.push(line);
    else out.push(line);
  }
  fs.writeFileSync(file, out.join('\n'), 'utf8');
  console.log('resolved', file);
}
module.exports = { resolve };
