import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { KNOWLEDGE_POINTS } from "../../knowledgePoints.js";
import { CONCEPT_DISPOSITIONS, DISPOSITION_ACTIONS, auditConceptDispositions } from "./conceptDispositions.js";

const coverageFile = fileURLToPath(new URL("../../../../deliverables/coa-platform/evidence/概念覆盖.csv", import.meta.url));
const gaps = readFileSync(coverageFile, "utf8")
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map(line => line.split(","))
  .filter(fields => fields[3] === '"无"')
  .map(([chapterId, conceptId, concept]) => ({
    chapterId: chapterId.replaceAll('"', ""),
    conceptId: conceptId.replaceAll('"', ""),
    concept: concept.replaceAll('"', ""),
  }));

test("38 条无题概念全部有处置去向，状态待教师审核", () => {
  assert.equal(gaps.length, 38);
  const audit = auditConceptDispositions(gaps);
  assert.equal(audit.missing.length, 0, `无处置的概念：${audit.missing.join("、")}`);
  assert.equal(audit.unknown.length, 0, `处置了不存在的概念：${audit.unknown.join("、")}`);
  assert.equal(audit.covered, 38);
  for (const row of audit.rows) {
    assert.ok(DISPOSITION_ACTIONS.some(action => row.disposition.action.startsWith(action)), `${row.conceptId} 的处理方式不在四类内`);
    assert.equal(row.disposition.status, "待教师审核", "处置必须待教师审核，不自动生效");
  }
});

test("处置引用的概念 ID 都存在于课程知识库", () => {
  const ids = new Set(KNOWLEDGE_POINTS.map(point => point.id));
  for (const item of CONCEPT_DISPOSITIONS) {
    assert.ok(ids.has(item.conceptId), `未知概念 ${item.conceptId}`);
  }
});

test("审计能报出缺失与多余，且不伪造覆盖", () => {
  const partial = CONCEPT_DISPOSITIONS.slice(0, 3);
  const audit = auditConceptDispositions(gaps, partial);
  assert.equal(audit.covered, 3);
  assert.equal(audit.missing.length, 35);
  const extra = auditConceptDispositions([gaps[0]], CONCEPT_DISPOSITIONS);
  assert.ok(extra.unknown.length > 0);
  assert.equal(extra.covered, 1);
});
