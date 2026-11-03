import { Router } from 'express';
import { listClassStudents, teacherOwnsClass } from './db.js';
import { LEARNING_ITEMS } from '../src/platformLogic.js';
import { isHardwareGameCase } from '../src/hardwareGame.js';
import { normalizePracticeDocument } from '../src/assemblyPracticeStorage.js';

const ITEM_BY_ID = new Map(LEARNING_ITEMS.map(item => [item.id, item]));
const MODULES = [
  { key: 'assembly', activityType: 'assembly', mode: 'formal', label: '正式装机' },
  { key: 'assembly-practice', activityType: 'assembly', mode: 'practice', label: '装机练习' },
  { key: 'canvas', activityType: 'canvas', mode: 'formal', label: '画布实验' },
  { key: 'demo', activityType: 'demo', mode: 'practice', label: '互动演示' },
];

function eventOf(studentId, activityType, mode, activityId, values) {
  return {
    key: `${activityType}:${mode}:${studentId}:${activityId}`,
    studentId, activityType, mode, activityId,
    submitted: false, completionEligible: false, completed: false,
    passEligible: false, passed: null, scored: false, score: null,
    observedMinutes: 0, estimatedMinutes: 0, order: 0,
    ...values,
  };
}

function readChallengeEvents(db, classId) {
  const rows = db.prepare(`SELECT ca.id,ca.student_id AS studentId,ca.challenge_id AS activityId,
    ca.score,ca.passed,ca.elapsed_minutes AS elapsedMinutes
    FROM challenge_attempts ca JOIN class_members cm ON cm.student_id=ca.student_id
    WHERE cm.class_id=? ORDER BY ca.student_id,ca.id`).all(classId);
  return rows.map(row => {
    const hardware = isHardwareGameCase(row.activityId);
    const participation = ITEM_BY_ID.get(row.activityId)?.grading === 'participation';
    const passed = Boolean(row.passed);
    return eventOf(row.studentId, hardware ? 'assembly' : 'canvas', 'formal', row.activityId, {
      submitted: true, completionEligible: true, completed: passed,
      passEligible: !participation, passed,
      scored: !participation, score: participation ? null : Number(row.score),
      estimatedMinutes: Math.max(0, Number(row.elapsedMinutes) || 0), order: row.id,
    });
  });
}

function readDemoEvents(db, classId) {
  const rows = db.prepare(`SELECT d.id,d.student_id AS studentId,d.demo_id AS activityId,
    d.score,d.total,d.elapsed_minutes AS elapsedMinutes
    FROM demo_attempts d JOIN class_members cm ON cm.student_id=d.student_id
    WHERE cm.class_id=? ORDER BY d.student_id,d.id`).all(classId);
  return rows.map(row => {
    const answered = Number(row.total) > 0;
    return eventOf(row.studentId, 'demo', 'practice', row.activityId, {
      submitted: answered, completionEligible: answered, completed: answered,
      scored: answered, score: answered ? Number(row.score) : null,
      observedMinutes: Math.max(0, Number(row.elapsedMinutes) || 0), order: row.id,
    });
  });
}

function readPracticeEvents(db, classId) {
  const rows = db.prepare(`SELECT d.student_id AS studentId,d.case_id AS activityId,
    d.document_json AS documentJson,d.updated_at AS updatedAt
    FROM assembly_practice_documents d JOIN class_members cm ON cm.student_id=d.student_id
    WHERE cm.class_id=?`).all(classId);
  const events = [];
  let invalidDocuments = 0;
  for (const row of rows) {
    let document;
    try { document = normalizePracticeDocument(JSON.parse(row.documentJson)); }
    catch { invalidDocuments++; continue; }
    for (const record of document.history) {
      events.push(eventOf(row.studentId, 'assembly', 'practice', row.activityId, {
        submitted: true, completionEligible: true, completed: true,
        scored: true, score: Number(record.score),
        observedMinutes: Math.max(0, Number(record.seconds) || 0) / 60,
        order: Number(record.completedAt) || 0,
      }));
    }
    if (document.active) {
      events.push(eventOf(row.studentId, 'assembly', 'practice', row.activityId, {
        completionEligible: true,
        observedMinutes: Math.max(0, Number(document.active.elapsedMs) || 0) / 60000,
        order: Date.parse(row.updatedAt) || Number.MAX_SAFE_INTEGER,
      }));
    }
  }
  return { events, invalidDocuments };
}

function percent(numerator, denominator) {
  return denominator > 0 ? Math.round(numerator / denominator * 100) : null;
}
function average(values) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}
function minutes(value) {
  return Math.round(value * 100) / 100;
}
function byOrder(left, right) {
  return left.order - right.order;
}

/** Common read model: one row per student × activity × attempt. */
export function summarizeLearningEvents(events, enrolledStudents) {
  const students = new Set(events.map(event => event.studentId));
  const groups = new Map();
  for (const event of events) {
    if (!groups.has(event.key)) groups.set(event.key, []);
    groups.get(event.key).push(event);
  }
  let completionEligibleActivities = 0, completedActivities = 0;
  let passEligibleActivities = 0, firstPassedActivities = 0, finalPassedActivities = 0;
  let submissionCount = 0, failedSubmissions = 0, passSubmissions = 0;
  const firstScores = [], bestScores = [], improvements = [];
  for (const rows of groups.values()) {
    rows.sort(byOrder);
    const completionEligible = rows.some(event => event.completionEligible);
    const completed = rows.some(event => event.completed);
    const passRows = rows.filter(event => event.submitted && event.passEligible);
    const scoreRows = rows.filter(event => event.submitted && event.scored && Number.isFinite(event.score));
    if (completionEligible) {
      completionEligibleActivities++;
      if (completed) completedActivities++;
    }
    if (passRows.length) {
      passEligibleActivities++;
      if (passRows[0].passed === true) firstPassedActivities++;
      if (passRows.some(event => event.passed === true)) finalPassedActivities++;
    }
    if (scoreRows.length) {
      const first = Number(scoreRows[0].score);
      const best = Math.max(...scoreRows.map(event => Number(event.score)));
      firstScores.push(first); bestScores.push(best); improvements.push(best - first);
    }
    for (const event of rows) {
      if (!event.submitted) continue;
      submissionCount++;
      if (event.passEligible) {
        passSubmissions++;
        if (event.passed === false) failedSubmissions++;
      }
    }
  }
  const averageFirstScore = average(firstScores), averageBestScore = average(bestScores);
  return {
    enrolledStudents,
    recordedStudents: students.size,
    participationRate: percent(students.size, enrolledStudents) ?? 0,
    activityCount: groups.size,
    completionEligibleActivities,
    completedActivities,
    completionRate: percent(completedActivities, completionEligibleActivities),
    submissionCount,
    passEligibleActivities,
    firstPassedActivities,
    firstPassRate: percent(firstPassedActivities, passEligibleActivities),
    finalPassedActivities,
    finalPassRate: percent(finalPassedActivities, passEligibleActivities),
    scoredActivities: firstScores.length,
    averageFirstScore,
    averageBestScore,
    averageScoreImprovement: average(improvements),
    failedSubmissions,
    failedSubmissionRate: percent(failedSubmissions, passSubmissions),
    observedMinutes: minutes(events.reduce((sum, event) => sum + event.observedMinutes, 0)),
    estimatedMinutes: minutes(events.reduce((sum, event) => sum + event.estimatedMinutes, 0)),
  };
}

export function buildClassLearningMeasurement(db, classId) {
  const enrolledStudents = listClassStudents(db, classId).length;
  const challengeEvents = readChallengeEvents(db, classId);
  const demoEvents = readDemoEvents(db, classId);
  const practice = readPracticeEvents(db, classId);
  const events = [...challengeEvents, ...practice.events, ...demoEvents];
  return {
    version: 1,
    scope: { classId, basis: 'current-class-members/all-history' },
    summary: summarizeLearningEvents(events, enrolledStudents),
    modules: MODULES.map(module => ({
      ...module,
      ...summarizeLearningEvents(events.filter(event => event.activityType === module.activityType && event.mode === module.mode), enrolledStudents),
    })),
    quality: {
      invalidPracticeDocuments: practice.invalidDocuments,
      observedTimeSources: ['interactive-demo', 'assembly-practice'],
      estimatedTimeSources: ['formal-assembly', 'canvas'],
      passRuleSources: ['formal-assembly', 'graded-canvas'],
    },
    definitions: {
      participation: '至少有一条有效学习记录的当前班级学生占比。',
      completion: '正式装机以交付通过、画布以关卡通过、装机练习以完成一轮、互动演示以产生有效答题批次为完成；纯计时演示不进入分母。',
      firstPass: '每个“学生－活动”的第一次可判定提交即通过的比例。',
      finalPass: '每个“学生－活动”截至统计时至少通过一次的比例。',
      score: '按“学生－活动”取首次和最佳有效成绩后等权平均；参与型和纯计时记录不计分。',
      time: '实测时长与历史预计时长分别汇总，不合并为实际学习时长。',
    },
  };
}

export function createLearningMeasurementRouter({ db, requireRole }) {
  const router = Router();
  router.get('/teacher/classes/:classId/learning-measurement', requireRole('teacher'), (req, res) => {
    const classId = Number(req.params.classId);
    if (!Number.isSafeInteger(classId) || classId < 1 || !teacherOwnsClass(db, req.user.id, classId)) {
      return res.status(404).json({ error: '班级不存在或无权访问' });
    }
    res.set('Cache-Control', 'no-store');
    res.json(buildClassLearningMeasurement(db, classId));
  });
  return router;
}
