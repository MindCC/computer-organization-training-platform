import assert from "node:assert/strict";
import test from "node:test";
import {
  CORRECTION_SOURCES, recordCorrection, recordTransfer, summarizeEntry, manualEntry, knowledgePointJump,
} from "./correctionFlow.js";

const base = { id: "m1", source: "practice", firstAnswer: "B", questionId: "ch2-q11" };

test("订正保留首答，追加订正链，绝不覆盖 firstAnswer", () => {
  const first = recordCorrection(base, { answer: "C" });
  assert.equal(first.ok, true);
  assert.equal(first.entry.firstAnswer, "B");
  assert.equal(first.entry.lastAnswer, "C");
  assert.equal(first.entry.corrections.length, 1);
  assert.equal(first.entry.corrections[0].index, 1);
  const second = recordCorrection(first.entry, { answer: "D" });
  assert.equal(second.entry.firstAnswer, "B", "多次订正后首答仍不变");
  assert.equal(second.entry.corrections.length, 2);
  assert.deepEqual(second.entry.corrections.map(item => item.index), [1, 2]);
});

test("订正拒绝空答案与非法来源，不改记录", () => {
  assert.equal(recordCorrection(base, { answer: "  " }).ok, false);
  assert.equal(recordCorrection({ ...base, source: "weird" }, { answer: "C" }).ok, false);
  assert.equal(recordCorrection({}, { answer: "C" }).ok, false);
  assert.deepEqual(CORRECTION_SOURCES, ["practice", "assignment", "demo", "experiment", "photo"]);
});

test("独立迁移另计：迁移分数不写入原题，也不影响订正", () => {
  const corrected = recordCorrection(base, { answer: "C" }).entry;
  const transfer = recordTransfer(corrected, { questionId: "v1", score: 88 });
  assert.equal(transfer.ok, true);
  assert.equal(transfer.transfer.independent, true);
  const summary = summarizeEntry({ ...corrected, transfers: [transfer.transfer] });
  assert.equal(summary.firstAnswer, "B");
  assert.equal(summary.transferCount, 1);
  assert.deepEqual(summary.transferScores, [88]);
  assert.equal(summary.corrected, true);
  const noTransfer = summarizeEntry(base);
  assert.equal(noTransfer.transferCount, 0);
  assert.equal(noTransfer.corrected, false);
});

test("迁移分数无效时拒绝", () => {
  assert.equal(recordTransfer(base, { score: "abc" }).ok, false);
  assert.equal(recordTransfer({}, { score: 80 }).ok, false);
});

test("失败可手录：必须带失败原因、题干、答案与合法来源", () => {
  assert.equal(manualEntry({}).ok, false);
  const bad = manualEntry({ reason: "识别失败", questionText: "" });
  assert.equal(bad.ok, false);
  const ok = manualEntry({ reason: "识别失败", questionText: "8 位补码 -1 是？", answer: "11111111", source: "photo" });
  assert.equal(ok.ok, true);
  assert.equal(ok.entry.manual, true);
  assert.equal(ok.entry.manualReason, "识别失败");
  assert.equal(ok.entry.answer, "11111111");
});

test("订正后跳到知识点再返回，首答仍可复核", () => {
  assert.equal(knowledgePointJump(base, "concept-signed-representations").ok, true);
  assert.equal(knowledgePointJump(base, "").ok, false);
  assert.equal(knowledgePointJump({}, "x").ok, false);
  const jump = knowledgePointJump(recordCorrection(base, { answer: "C" }).entry, "concept-signed-representations");
  assert.equal(jump.keepsFirstAnswer, true);
});