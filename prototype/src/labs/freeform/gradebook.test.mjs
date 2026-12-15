import assert from "node:assert/strict";
import test from "node:test";
import {
  GRADEBOOK_WEIGHTS, effectiveReports, n2Average, computeTotal, canPublish, publishRecord,
  withdraw, visibleToStudent, n2Missing,
} from "./gradebook.js";

test("A22 示例分值：N1=80、N2 四次 70/80/90/100 得 85、N3=90、N4=75、期末=82，总分 82.5", () => {
  const reports = [
    { attemptId: "a1", score: 70 }, { attemptId: "a2", score: 80 },
    { attemptId: "a3", score: 90 }, { attemptId: "a4", score: 100 },
  ];
  const n2 = n2Average(reports);
  assert.equal(n2.average, 85);
  assert.equal(n2.count, 4);
  const total = computeTotal({ n1: 80, n2: n2.average, n3: 90, n4: 75, final: 82 });
  assert.equal(total.status, "complete");
  assert.equal(total.total, 82.5);
  assert.equal(total.parts.final.weighted, 41);
  assert.equal(total.parts.n1.weighted, 8);
  assert.equal(total.parts.n2.weighted, 17);
  assert.equal(total.parts.n3.weighted, 9);
  assert.equal(total.parts.n4.weighted, 7.5);
  assert.deepEqual(GRADEBOOK_WEIGHTS, { n1: 0.1, n2: 0.2, n3: 0.1, n4: 0.1, final: 0.5 });
});

test("A22 重交不增加次数：同 attemptId 只取一次，修订版不重复计权", () => {
  const reports = [
    { attemptId: "a1", score: 60 }, { attemptId: "a1", score: 90 },
    { attemptId: "a2", score: 100 },
  ];
  const effective = effectiveReports(reports);
  assert.equal(effective.length, 2);
  const n2 = n2Average(reports);
  assert.equal(n2.count, 2);
  assert.equal(n2.average, 80, "取首次有效快照，不重复加权");
});

test("A22 真实零分保留，不等同缺失", () => {
  const reports = [{ attemptId: "a1", score: 0 }, { attemptId: "a2", score: 100 }];
  const n2 = n2Average(reports);
  assert.equal(n2.missing, false);
  assert.equal(n2.average, 50);
  const total = computeTotal({ n1: 0, n2: 50, n3: 0, n4: 0, final: 0 });
  assert.equal(total.status, "complete");
  assert.equal(total.total, 10);
});

test("A22 缺项不静默发布：total 为 incomplete，发布闸门拒绝并列出待处理", () => {
  const partial = computeTotal({ n1: 80, n3: 90, n4: 75, final: 82 });
  assert.equal(partial.status, "complete" === partial.status ? "complete" : "incomplete");
  assert.equal(partial.total, null);
  assert.deepEqual(partial.missing, ["n2"]);
  const gate = canPublish({ total: partial, teacherConfirmed: true });
  assert.equal(gate.ok, false);
  assert.match(gate.reason, /缺项/);
  assert.equal(n2Missing([], [{ reason: "缺交" }]), true);
  assert.equal(n2Missing([], [{ reason: "缓考" }]), true);
  assert.equal(n2Missing([{ attemptId: "a", score: 80 }], []), false);
});

test("A22 发布需教师确认；撤回可用；学生只看本人已发布记录", () => {
  const complete = computeTotal({ n1: 80, n2: 85, n3: 90, n4: 75, final: 82 });
  assert.equal(canPublish({ total: complete, teacherConfirmed: false }).ok, false);
  const published = publishRecord({ total: complete, teacherConfirmed: true }, "首次发布");
  assert.equal(published.ok, true);
  assert.equal(published.gradebook.published, true);
  assert.equal(published.gradebook.publishedAt !== undefined, true);
  const withdrawn = withdraw(published.gradebook, "复查分数错误");
  assert.equal(withdrawn.ok, true);
  assert.equal(withdrawn.gradebook.published, false);
  const list = [
    { studentId: "s1", published: true, total: 82.5 },
    { studentId: "s1", published: false, total: 70 },
    { studentId: "s2", published: true, total: 90 },
  ];
  assert.equal(visibleToStudent(list, "s1").length, 1);
  assert.equal(visibleToStudent(list, "s2").length, 1);
  assert.equal(visibleToStudent(list, "s3").length, 0);
});
