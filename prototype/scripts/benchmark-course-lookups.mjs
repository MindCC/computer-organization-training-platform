import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Compare the replaced functions with the repository revision preceding this change.
const root = new URL("../../", import.meta.url);
async function revisions(path) {
  const url = new URL(path, root);
  const source = execFileSync("git", ["show", "582fb86:" + path], {
    cwd: fileURLToPath(root), encoding: "utf8",
  }).replace(/from "(\.[^"]+)"/g, (_, relative) => `from "${new URL(relative, url)}"`);
  return Promise.all([
    import("data:text/javascript;base64," + Buffer.from(source).toString("base64")),
    import(url),
  ]);
}

function compare(label, workloads, iterations) {
  assert.deepEqual(workloads[0](), workloads[1]());
  const samples = [[], []];
  for (let round = 0; round < 10; round++) {
    for (const version of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let i = 0; i < iterations; i++) workloads[version]();
      if (round) samples[version].push(performance.now() - start);
    }
  }
  const [before, after] = samples.map(times => times.sort((a, b) => a - b)[4]);
  console.log(`${label} × ${iterations}: ${before.toFixed(2)} ms → ${after.toFixed(2)} ms (${(before / after).toFixed(1)}×)`);
}

const papers = ["2022", "2023"].map(year => [{
  index: 0, pageNo: 1, content: readFileSync(new URL(`../server/seedData/exam408/${year}.md`, import.meta.url), "utf8"),
}]);
const parsers = await revisions("prototype/server/examPaperExtraction.js");
compare("双卷提取", parsers.map(parser => () => papers.map(p => parser.extractPaperQuestions(p))), 20);

const graphs = await revisions("prototype/src/knowledgePoints.js");
compare("全图空查询", graphs.map(graph => () => graph.searchKnowledgePoints("")), 1000);
compare("三组关键词查询", graphs.map(graph => () =>
  ["Cache", "存储", "总线 传输"].map(q => graph.searchKnowledgePoints(q))), 1000);
