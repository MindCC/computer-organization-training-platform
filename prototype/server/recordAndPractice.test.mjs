import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PARAMETER_EXPERIMENTS, buildParameterCurve, evaluateParameterExperiment, initialParametersForExperiment,
  normalizeParameters,
} from '../src/parameterExperiments.js';
import { practiceStudentReport } from './teacherAssemblyPractice.js';
import { learningActivity } from './learningActivity.js';
import { HARDWARE_GAME_CASES } from '../src/hardwareGame.js';
import { addStudentToClass, createClass, openDatabase, migrate, createUser } from './db.js';

/**
 * U10 / U14 / U20 的行为回归。
 *
 * - U14 变更位宽不沿用错误掩码、复位回初态：位宽是参数，每点必须按自己的位宽重算。
 * - U10 空数据不造折线：没有活动时给 0 天与“暂无”，不补假曲线。
 * - U20 装机练习独立存放，不写正式首次成绩。
 */

test('U14 位宽随参数变化，不沿用固定掩码；改回原值结果一致', () => {
  const bus = PARAMETER_EXPERIMENTS.find(item => item.id === 'bus');
  assert.ok(bus, '总线实验存在');
  const base = initialParametersForExperiment('bus');
  assert.equal(base.widthBits, 64);
  const at64 = evaluateParameterExperiment('bus', base);
  const at32 = evaluateParameterExperiment('bus', { ...base, widthBits: 32 });
  const at128 = evaluateParameterExperiment('bus', { ...base, widthBits: 128 });
  assert.equal(at32.bytesPerTransfer, 4, '32 bit = 4 B/次');
  assert.equal(at64.bytesPerTransfer, 8);
  assert.equal(at128.bytesPerTransfer, 16);
  assert.ok(at128.value > at64.value && at64.value > at32.value, '位宽越大带宽越大，说明没有沿用旧掩码');
  assert.equal(Math.round(at32.value * 2 * 1000) / 1000, Math.round(at64.value * 1000) / 1000, '线性关系成立');
  assert.deepEqual(evaluateParameterExperiment('bus', { ...base }), at64, '复位到初参数后结果完全一致');
});

test('U14 位宽按边界归一：越界值收敛到合法范围', () => {
  const base = initialParametersForExperiment('bus');
  assert.equal(normalizeParameters('bus', { ...base, widthBits: 1000 }).widthBits, 256, '超过上限收敛到 256');
  assert.equal(normalizeParameters('bus', { ...base, widthBits: 1 }).widthBits, 8, '低于下限收敛到 8');
});

test('U14 参数曲线逐点重算：每个点用自己的位宽，不是先算一次再复制', () => {
  const base = initialParametersForExperiment('bus');
  const curve = buildParameterCurve('bus', base, 'widthBits');
  assert.ok(curve.points.length > 2, '曲线应有多个点');
  assert.equal(new Set(curve.points.map(point => point.x)).size, curve.points.length, '横轴取值不重复');
  for (const point of curve.points) {
    const single = evaluateParameterExperiment('bus', { ...base, widthBits: point.x });
    assert.equal(point.y, single.value, `x=${point.x} 的点必须按该位宽重算`);
  }
  const ys = curve.points.map(point => point.y);
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b), '带宽随位宽单调递增');
  assert.equal(curve.current.x, base.widthBits);
  assert.equal(curve.current.y, evaluateParameterExperiment('bus', base).value);
});

test('U10 空数据不造折线：没有活动时天数为 0、不给虚构均分', () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const student = createUser(db, { username: 'u10-student', displayName: '记录学生', role: 'student', passwordHash: 'x' });
  const empty = learningActivity(db, student.id);
  const days = empty.days ?? empty.daily ?? [];
  assert.equal(days.length, 0, '没有任何活动时不补 0 天');
  assert.equal(empty.summary?.averageScore ?? null, null, '空数据不给虚构均分');
  assert.equal(empty.summary?.totalAttempts ?? 0, 0);
  db.close();
});

test('U20 装机练习存在独立文档里，报告只读练习历史、不写正式成绩', () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const student = createUser(db, { username: 'u20-student', displayName: '装机学生', role: 'student', passwordHash: 'x' });
  const teacher = createUser(db, { username: 'u20-teacher', displayName: '装机教师', role: 'teacher', passwordHash: 'x' });
  const group = createClass(db, teacher.id, '装机练习班');
  addStudentToClass(db, group.id, student.id);
  const empty = practiceStudentReport(db, group.id, student.id);
  assert.equal(empty.history.length, 0);
  assert.equal(empty.averageScore, null, '练习次数不进入正式首次成绩，也不凭空给均分');
  // 练习文档形如 { version:1, active, history:[...] }，由 normalizePracticeDocument 校验
  const caseId = HARDWARE_GAME_CASES[0].id;
  db.prepare(`INSERT INTO assembly_practice_documents (student_id, case_id, revision, document_json, updated_at)
    VALUES (?,?,?,?,?)`).run(student.id, caseId, 1, JSON.stringify({ version: 1, active: null, history: [] }), new Date().toISOString());
  const report = practiceStudentReport(db, group.id, student.id);
  assert.ok(report, '报告可读');
  assert.equal(report.history.length, 0, '空练习历史不编造记录');
  assert.equal(report.averageScore, null);
  const formal = db.prepare('SELECT COUNT(*) AS n FROM challenge_attempts WHERE student_id=?').get(student.id);
  assert.equal(formal.n, 0, '装机练习不写正式首次成绩表');
  db.close();
});