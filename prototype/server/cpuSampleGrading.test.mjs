import assert from "node:assert/strict";
import test from "node:test";
import { gradeClassroomEvidence } from "../server/classroomMissionGrading.js";

const stage = { id: "step-sample", type: "cpu-sample", machine: "EDU16", initialMemory: { 16: 5, 17: 3, 18: 0, 19: 0 } };
const mission = { stages: [stage] };

const good = {
  evidence: {
    source: "LOAD 16\nADD 17\nSTORE 18\nHALT",
    accSequence: [5, 8, 8], mem18: 8, faultChoice: "address", transferAnswer: 8,
  },
};

test("A12 样板课服务端复算：全部正确才通过", () => {
  const result = gradeClassroomEvidence({ mission, stageIndex: 0, payload: good, progress: {} });
  assert.equal(result.result.passed, true);
  assert.equal(result.result.score, 100);
  assert.deepEqual(result.result.recomputed.accSequence, [5, 8, 8]);
  assert.equal(result.result.recomputed.mem18, 8);
});

test("A12 ACC 序列错误被复算拒绝，并给出应为值", () => {
  const bad = { evidence: { ...good.evidence, accSequence: [5, 8, 9] } };
  const result = gradeClassroomEvidence({ mission, stageIndex: 0, payload: bad, progress: {} });
  assert.equal(result.result.passed, false);
  assert.equal(result.result.score, 0);
  assert.ok(result.result.errors.some(text => /ACC 序列应为 5、8、8/.test(text)));
});

test("A12 M[18] 与迁移答案由服务端计算，不采信客户端", () => {
  const badMem = { evidence: { ...good.evidence, mem18: 99 } };
  assert.equal(gradeClassroomEvidence({ mission, stageIndex: 0, payload: badMem, progress: {} }).result.passed, false);
  const badTransfer = { evidence: { ...good.evidence, transferAnswer: 12 } };
  assert.equal(gradeClassroomEvidence({ mission, stageIndex: 0, payload: badTransfer, progress: {} }).result.passed, false);
  const migrated = gradeClassroomEvidence({ mission, stageIndex: 0, payload: good, progress: {} });
  assert.equal(migrated.result.recomputed.mem19, 0);
});

test("A12 错写地址程序下 M[18] 不复核通过", () => {
  const fault = { evidence: { ...good.evidence, source: "LOAD 16\nADD 17\nSTORE 19\nHALT" } };
  const result = gradeClassroomEvidence({ mission, stageIndex: 0, payload: fault, progress: {} });
  assert.equal(result.result.passed, false, "写地址错时 M[18] 未变，不能判通过");
  assert.ok(result.result.errors.some(text => /M\[18\] 应为 0/.test(text)));
});

test("A12 缺证据或非法程序被拒", () => {
  assert.throws(() => gradeClassroomEvidence({ mission, stageIndex: 0, payload: {}, progress: {} }), error => error.status === 400);
  assert.throws(() => gradeClassroomEvidence({ mission, stageIndex: 0, payload: { evidence: { source: "NOPE 1" } }, progress: {} }), error => error.status === 400);
});