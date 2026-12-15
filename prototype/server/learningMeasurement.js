import { Router } from 'express';
import { listClassStudents, teacherOwnsClass } from './db.js';
import { LEARNING_ITEMS } from '../src/platformLogic.js';
import { COURSE_LAB_CHALLENGES } from '../src/courseLabChallenges.js';
import { isHardwareGameCase } from '../src/hardwareGame.js';
import { normalizePracticeDocument } from '../src/assemblyPracticeStorage.js';

const ITEM_BY_ID = new Map(LEARNING_ITEMS.map(item => [item.id, item]));
const COURSE_LAB_BY_ID = new Map(COURSE_LAB_CHALLENGES.map(item => [item.id, item]));
const COURSE_LAB_IDS = COURSE_LAB_CHALLENGES.map(item => item.id);
const COURSE_ITEM_IDS = LEARNING_ITEMS.map(item => item.id);
const MODULES = [
  { key: 'assembly', activityType: 'assembly', mode: 'formal', label: '正式装机' },
  { key: 'assembly-practice', activityType: 'assembly', mode: 'practice', label: '装机练习' },
  { key: 'canvas', activityType: 'canvas', mode: 'formal', label: '画布实验' },
  { key: 'course-lab', activityType: 'course-lab', mode: 'formal', label: '讲义实验报告' },
  { key: 'demo', activityType: 'demo', mode: 'practice', label: '互动演示' },
];
const LEGACY_MODULES = MODULES.filter(module => module.key !== 'course-lab');
const MEASUREMENT_VERSION = 2;
const LEGACY_VERSION = 1;
const DEFINITIONS_VERSION = '2026-12-A05-A06';

function eventOf(studentId, activityType, mode, activityId, values) {
  return {
    key: `${activityType}:${mode}:${studentId}:${activityId}`,
    studentId, activityType, mode, activityId,
    attemptId: null,
    attemptKey: null,
    reportId: null,
    reportIds: null,
    classMissing: false,
    submitted: false, completionEligible: false, completed: false,
    passEligible: false, passed: null, scored: false, score: null,
    observedMinutes: 0, estimatedMinutes: 0, order: 0,
    ...values,
  };
}

/** 已注册条目分类：讲义实验 / 装机 / 画布关卡，其余历史 ID 进入待映射。 */
export function classifyActivity(activityId) {
  if (COURSE_LAB_BY_ID.has(activityId)) return { activityType: 'course-lab', mode: 'formal' };
  if (isHardwareGameCase(activityId)) return { activityType: 'assembly', mode: 'formal' };
  if (ITEM_BY_ID.has(activityId)) return { activityType: 'canvas', mode: 'formal' };
  return { activityType: 'unmapped', mode: 'unknown' };
}

function readChallengeEvents(db, classId) {
  const rows = db.prepare(`SELECT ca.id,ca.student_id AS studentId,ca.challenge_id AS activityId,
    ca.score,ca.passed,ca.elapsed_minutes AS elapsedMinutes
    FROM challenge_attempts ca JOIN class_members cm ON cm.student_id=ca.student_id
    WHERE cm.class_id=? ORDER BY ca.student_id,ca.id`).all(classId);
  const events = [];
  for (const row of rows) {
    if (COURSE_LAB_BY_ID.has(row.activityId)) continue;
    const { activityType, mode } = classifyActivity(row.activityId);
    const participation = ITEM_BY_ID.get(row.activityId)?.grading === 'participation';
    const passed = Boolean(row.passed);
    const known = activityType !== 'unmapped';
    events.push(eventOf(row.studentId, activityType, mode, row.activityId, {
      attemptId: row.id, attemptKey: `challenge:${row.id}`,
      submitted: true, completionEligible: true, completed: passed,
      passEligible: known && !participation, passed: known ? passed : null,
      scored: known && !participation,
      score: known && !participation ? Number(row.score) : null,
      estimatedMinutes: Math.max(0, Number(row.elapsedMinutes) || 0), order: row.id,
    }));
  }
  return events;
}

/**
 * 讲义实验报告与 challenge_attempts 按 attempt_id 对齐。
 * 归属班级按提交时 course_lab_reports.class_id 核对；缺班级的旧记录计入 missingClassAttempts。
 */
function collectCourseLab(db, classId) {
  const placeholders = COURSE_LAB_IDS.map(() => '?').join(',');
  const attemptRows = db.prepare(`SELECT ca.id AS attemptId, ca.student_id AS studentId,
      ca.challenge_id AS labId, ca.score, ca.passed, ca.elapsed_minutes AS elapsedMinutes,
      r.id AS reportId, r.class_id AS reportClassId, r.request_id AS requestId,
      cm.class_id AS memberClassId
    FROM challenge_attempts ca
    LEFT JOIN course_lab_reports r ON r.attempt_id = ca.id
    LEFT JOIN class_members cm ON cm.student_id = ca.student_id AND cm.class_id = ?
    WHERE ca.challenge_id IN (${placeholders}) AND (cm.class_id IS NOT NULL OR r.class_id = ?)
    ORDER BY ca.student_id, ca.id, r.id`).all(classId, ...COURSE_LAB_IDS, classId);
  const attemptsById = new Map();
  for (const row of attemptRows) {
    if (!attemptsById.has(row.attemptId)) {
      attemptsById.set(row.attemptId, { ...row, reportIds: [], requestKeys: [], reportClassIds: [] });
    }
    const entry = attemptsById.get(row.attemptId);
    if (row.reportId != null) {
      const reportKey = row.requestId ? `request:${row.requestId}` : `report:${row.reportId}`;
      if (!entry.reportIds.includes(row.reportId)) entry.reportIds.push(row.reportId);
      if (!entry.requestKeys.includes(reportKey)) entry.requestKeys.push(reportKey);
      if (row.reportClassId != null && !entry.reportClassIds.includes(row.reportClassId)) {
        entry.reportClassIds.push(row.reportClassId);
      }
    }
  }
  const attempts = [];
  const events = [];
  const activityMap = new Map();
  let missingClassAttempts = 0;
  for (const attempt of [...attemptsById.values()].sort((a, b) => a.attemptId - b.attemptId)) {
    const member = attempt.memberClassId === classId;
    let classMissing = false;
    if (attempt.reportClassIds.length) {
      if (!attempt.reportClassIds.includes(classId)) continue;
    } else {
      if (!member) continue;
      classMissing = true;
      missingClassAttempts++;
    }
    const passed = Boolean(attempt.passed);
    const score = Number(attempt.score);
    attempts.push({ ...attempt, classMissing });
    events.push(eventOf(attempt.studentId, 'course-lab', 'formal', attempt.labId, {
      attemptId: attempt.attemptId, attemptKey: `challenge:${attempt.attemptId}`,
      reportId: attempt.reportIds[0] ?? null, reportIds: attempt.reportIds,
      reportRequestKeys: attempt.requestKeys,
      classMissing,
      submitted: true, completionEligible: true, completed: passed,
      passEligible: true, passed, scored: true, score,
      estimatedMinutes: Math.max(0, Number(attempt.elapsedMinutes) || 0), order: attempt.attemptId,
    }));
    const key = `${attempt.studentId}:${attempt.labId}`;
    if (!activityMap.has(key)) {
      activityMap.set(key, {
        studentId: attempt.studentId, labId: attempt.labId,
        attempts: 0, reportKeys: new Set(), reportIds: new Set(),
        firstScore: null, latestScore: null, everPassed: false,
        classMissing: false, order: attempt.attemptId,
      });
    }
    const activity = activityMap.get(key);
    activity.attempts++;
    for (const reportId of attempt.reportIds) activity.reportIds.add(reportId);
    for (const requestKey of attempt.requestKeys) activity.reportKeys.add(requestKey);
    if (activity.firstScore == null) activity.firstScore = score;
    activity.latestScore = score;
    if (passed) activity.everPassed = true;
    if (classMissing) activity.classMissing = true;
  }
  const reportRows = db.prepare(`SELECT r.id, r.student_id AS studentId, r.lab_id AS labId, r.class_id AS classId,
      r.attempt_id AS attemptId, r.filename, r.size, r.score, r.passed, r.created_at AS createdAt,
      r.request_id AS requestId, r.score_details AS scoreDetails,
      u.display_name AS studentName, u.username,
      COALESCE(r.score_details, json_extract(a.result_json, '$.scoreDetails')) AS scoreDetailsJson
    FROM course_lab_reports r
    JOIN users u ON u.id = r.student_id
    LEFT JOIN challenge_attempts a ON a.id = r.attempt_id
    WHERE r.class_id = ? OR (r.class_id IS NULL AND EXISTS (
      SELECT 1 FROM class_members cm WHERE cm.student_id = r.student_id AND cm.class_id = ?
    ))
    ORDER BY r.id DESC`).all(classId, classId);
  const reportCounts = new Map();
  for (const row of reportRows) {
    const key = `${row.studentId}:${row.labId}`;
    const versionKey = row.requestId ? `request:${row.requestId}` : `report:${row.id}`;
    if (!reportCounts.has(key)) reportCounts.set(key, new Set());
    reportCounts.get(key).add(versionKey);
  }
  const activities = [...activityMap.values()].map(activity => {
    const key = `${activity.studentId}:${activity.labId}`;
    const reportKeys = new Set(activity.reportKeys);
    for (const versionKey of reportCounts.get(key) ?? []) reportKeys.add(versionKey);
    const reportCount = Math.max(activity.reportIds.size, reportKeys.size);
    return {
      studentId: activity.studentId,
      labId: activity.labId,
      attempts: activity.attempts,
      reportCount,
      revisionCount: Math.max(0, reportCount - 1),
      firstScore: activity.firstScore,
      latestScore: activity.latestScore,
      everPassed: activity.everPassed,
      classMissing: activity.classMissing,
      order: activity.order,
    };
  });
  const unlinkedReports = reportRows.filter(row => row.attemptId == null).length;
  return { attempts, events, activities, reportRows, missingClassAttempts, unlinkedReports };
}

/** 教师报告列表与导出共用：每个学生－实验取最新报告版本，并附尝试/修订/首末分统计。 */
export function listCourseLabReportVersions(db, classId) {
  const data = collectCourseLab(db, classId);
  const activityByKey = new Map(data.activities.map(activity => [`${activity.studentId}:${activity.labId}`, activity]));
  const reportCounts = new Map();
  const reportRowsByKey = new Map();
  for (const row of data.reportRows) {
    const key = `${row.studentId}:${row.labId}`;
    const versionKey = row.requestId ? `request:${row.requestId}` : `report:${row.id}`;
    if (!reportCounts.has(key)) reportCounts.set(key, new Set());
    reportCounts.get(key).add(versionKey);
    if (!reportRowsByKey.has(key)) reportRowsByKey.set(key, []);
    reportRowsByKey.get(key).push(row);
  }
  const latestKeys = new Set();
  const output = [];
  for (const row of data.reportRows) {
    const key = `${row.studentId}:${row.labId}`;
    if (latestKeys.has(key)) continue;
    latestKeys.add(key);
    const activity = activityByKey.get(key);
    const reportCount = reportCounts.get(key)?.size ?? 1;
    const rowsForLab = reportRowsByKey.get(key) ?? [row];
    const scores = rowsForLab.map(item => Number(item.score));
    const oldestScore = scores.length ? scores[scores.length - 1] : Number(row.score);
    const attemptCount = activity ? activity.attempts : 0;
    output.push({
      id: row.id,
      labId: row.labId,
      filename: row.filename,
      size: row.size,
      score: Number(row.score),
      passed: Boolean(row.passed),
      scoreDetailsJson: row.scoreDetailsJson ?? null,
      createdAt: row.createdAt,
      attemptId: row.attemptId,
      studentId: row.studentId,
      studentName: row.studentName,
      username: row.username,
      classId: row.classId,
      classMissing: row.classId == null || Boolean(activity?.classMissing),
      legacy: row.attemptId == null,
      attemptCount,
      reportCount,
      revisionCount: Math.max(0, reportCount - 1),
      firstScore: activity?.firstScore ?? oldestScore,
      latestScore: activity?.latestScore ?? Number(row.score),
      everPassed: activity?.everPassed ?? rowsForLab.some(item => Boolean(item.passed)),
    });
  }
  return output;
}

function summarizeCourseLabById(data) {
  return COURSE_LAB_CHALLENGES.map(lab => {
    const rows = data.activities.filter(activity => activity.labId === lab.id);
    const firstScores = rows.map(row => row.firstScore).filter(Number.isFinite);
    const latestScores = rows.map(row => row.latestScore).filter(Number.isFinite);
    return {
      labId: lab.id,
      reportId: lab.reportId,
      reportTitle: lab.reportTitle,
      shortTitle: lab.shortTitle,
      activityCount: rows.length,
      attemptCount: rows.reduce((sum, row) => sum + row.attempts, 0),
      reportCount: rows.reduce((sum, row) => sum + row.reportCount, 0),
      revisionCount: rows.reduce((sum, row) => sum + row.revisionCount, 0),
      everPassedActivities: rows.filter(row => row.everPassed).length,
      averageFirstScore: average(firstScores),
      averageLatestScore: average(latestScores),
      missingClassCount: rows.filter(row => row.classMissing).length,
    };
  });
}

/** 导出列与统计共用同一份讲义实验聚合（尝试、修订、首末分、曾达标）。 */
export function buildCourseLabExportData(db, classId) {
  const data = collectCourseLab(db, classId);
  const byStudent = {};
  for (const activity of data.activities) {
    const key = String(activity.studentId);
    byStudent[key] ??= {};
    byStudent[key][activity.labId] = {
      status: activity.everPassed ? 'completed' : activity.attempts > 0 ? 'in-progress' : 'submitted',
      attempts: activity.attempts,
      reports: activity.reportCount,
      revisions: activity.revisionCount,
      firstScore: activity.firstScore,
      latestScore: activity.latestScore,
      everPassed: activity.everPassed,
      missingClass: activity.classMissing,
    };
  }
  const latestActivityMap = new Map(data.activities.map(activity => [`${activity.studentId}:${activity.labId}`, activity]));
  const legacyRows = new Map();
  for (const row of data.reportRows) {
    if (row.attemptId != null) continue;
    const key = `${row.studentId}:${row.labId}`;
    if (!legacyRows.has(key)) legacyRows.set(key, row);
  }
  for (const [key, row] of legacyRows) {
    const activity = latestActivityMap.get(key);
    if (activity) continue;
    const versions = data.reportRows.filter(item => `${item.studentId}:${item.labId}` === key);
    const scores = versions.map(item => Number(item.score));
    const reportCount = versions.length;
    const entry = {
      status: versions.some(item => Boolean(item.passed)) ? 'completed' : 'submitted',
      attempts: 0,
      reports: reportCount,
      revisions: Math.max(0, reportCount - 1),
      firstScore: scores[scores.length - 1] ?? Number(row.score),
      latestScore: Number(row.score),
      everPassed: versions.some(item => Boolean(item.passed)),
      missingClass: true,
    };
    byStudent[String(row.studentId)] ??= {};
    byStudent[String(row.studentId)][row.labId] = entry;
  }
  const summary = {
    labs: summarizeCourseLabById(data),
    activityCount: data.activities.length,
    attemptCount: data.attempts.length,
    reportCount: data.reportRows.length,
    revisionCount: data.activities.reduce((sum, row) => sum + row.revisionCount, 0),
    missingClassCount: data.missingClassAttempts,
    unlinkedReports: data.unlinkedReports,
  };
  return { labs: COURSE_LAB_CHALLENGES.map(lab => ({ id: lab.id, shortTitle: lab.shortTitle })), byStudent, summary };
}

function readDemoEvents(db, classId) {
  const rows = db.prepare(`SELECT d.id,d.student_id AS studentId,d.demo_id AS activityId,
    d.score,d.total,d.elapsed_minutes AS elapsedMinutes
    FROM demo_attempts d JOIN class_members cm ON cm.student_id=d.student_id
    WHERE cm.class_id=? ORDER BY d.student_id,d.id`).all(classId);
  return rows.map(row => {
    const answered = Number(row.total) > 0;
    return eventOf(row.studentId, 'demo', 'practice', row.activityId, {
      attemptId: row.id, attemptKey: `demo:${row.id}`,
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

function roundPercent(numerator, denominator) {
  return denominator > 0 ? Math.round(numerator / denominator * 1000) / 10 : null;
}

/** A06 统一比率结构：value/numerator/denominator/unit/scope/asOf/missingCount。 */
export function ratio(numerator, denominator, { unit, scope, asOf, missingCount } = {}) {
  return {
    value: roundPercent(numerator, denominator),
    numerator,
    denominator,
    unit: unit ?? '项',
    scope: scope ?? '',
    asOf,
    missingCount: missingCount ?? Math.max(0, denominator - numerator),
  };
}

function average(values) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}
function minutes(value) {
  return Math.round(value * 100) / 100;
}
function byOrder(left, right) {
  return left.order - right.order || (left.attemptId ?? 0) - (right.attemptId ?? 0);
}

function uniqueStudentCount(events) {
  return new Set(events.map(event => event.studentId)).size;
}

/** Common read model: one row per student × activity × attempt. */
export function summarizeLearningEvents(events, enrolledStudents, options = {}) {
  const asOf = options.asOf ?? new Date().toISOString();
  const enrolledIds = Array.isArray(enrolledStudents) ? enrolledStudents.map(String) : null;
  const enrolledCount = Array.isArray(enrolledStudents) ? enrolledStudents.length : Number(enrolledStudents) || 0;
  const seenAttempts = new Set();
  const deduped = [];
  for (const event of events) {
    if (event.attemptKey) {
      if (seenAttempts.has(event.attemptKey)) continue;
      seenAttempts.add(event.attemptKey);
    }
    deduped.push(event);
  }
  const allStudents = new Set(deduped.map(event => event.studentId));
  const recordedForParticipation = enrolledIds
    ? [...allStudents].filter(id => enrolledIds.includes(String(id))).length
    : allStudents.size;
  const groups = new Map();
  for (const event of deduped) {
    if (!groups.has(event.key)) groups.set(event.key, []);
    groups.get(event.key).push(event);
  }
  let completionEligibleActivities = 0, completedActivities = 0;
  let passEligibleActivities = 0, firstPassedActivities = 0, latestPassedActivities = 0, finalPassedActivities = 0;
  let submissionCount = 0, failedSubmissions = 0, passSubmissions = 0;
  let reportCount = 0, revisionCount = 0, missingClassAttempts = 0;
  const firstScores = [], latestScores = [], bestScores = [], improvements = [];
  const passByStudent = new Map();
  for (const rows of groups.values()) {
    rows.sort(byOrder);
    const completionEligible = rows.some(event => event.completionEligible);
    const completed = rows.some(event => event.completed);
    const passRows = rows.filter(event => event.submitted && event.passEligible);
    const scoreRows = rows.filter(event => event.submitted && event.scored && Number.isFinite(Number(event.score)));
    if (completionEligible) {
      completionEligibleActivities++;
      if (completed) completedActivities++;
    }
    if (passRows.length) {
      passEligibleActivities++;
      if (passRows[0].passed === true) firstPassedActivities++;
      const latest = passRows[passRows.length - 1];
      if (latest.passed === true) latestPassedActivities++;
      const everPassed = passRows.some(event => event.passed === true);
      if (everPassed) finalPassedActivities++;
      const studentId = rows[0].studentId;
      if (!passByStudent.has(studentId)) passByStudent.set(studentId, { eligible: true, allPassed: true });
      if (!everPassed) passByStudent.get(studentId).allPassed = false;
    }
    if (scoreRows.length) {
      const first = Number(scoreRows[0].score);
      const latest = Number(scoreRows[scoreRows.length - 1].score);
      const best = Math.max(...scoreRows.map(event => Number(event.score)));
      firstScores.push(first); latestScores.push(latest); bestScores.push(best); improvements.push(best - first);
    }
    const reportIds = new Set();
    const requestKeys = new Set();
    for (const event of rows) {
      for (const reportId of event.reportIds ?? (event.reportId != null ? [event.reportId] : [])) {
        reportIds.add(reportId);
      }
      if (event.reportRequestKeys) for (const key of event.reportRequestKeys) requestKeys.add(key);
    }
    const versionCount = Math.max(reportIds.size, requestKeys.size);
    reportCount += versionCount;
    revisionCount += Math.max(0, versionCount - 1);
    for (const event of rows) {
      if (!event.submitted) continue;
      submissionCount++;
      if (event.classMissing) missingClassAttempts++;
      if (event.passEligible) {
        passSubmissions++;
        if (event.passed === false) failedSubmissions++;
      }
    }
  }
  let passEligibleStudents = 0, passedStudents = 0;
  for (const entry of passByStudent.values()) {
    if (!entry.eligible) continue;
    passEligibleStudents++;
    if (entry.allPassed) passedStudents++;
  }
  const averageFirstScore = average(firstScores), averageLatestScore = average(latestScores), averageBestScore = average(bestScores);
  const summary = {
    enrolledStudents: enrolledCount,
    recordedStudents: allStudents.size,
    participationRate: ratio(recordedForParticipation, enrolledCount, {
      unit: '人', scope: '在册学生中有至少一条有效学习记录', asOf,
      missingCount: Math.max(0, enrolledCount - recordedForParticipation),
    }),
    activityCount: groups.size,
    completionEligibleActivities,
    completedActivities,
    completionRate: ratio(completedActivities, completionEligibleActivities, {
      unit: '项', scope: '已记录且可判定的学生－活动', asOf,
      missingCount: Math.max(0, completionEligibleActivities - completedActivities),
    }),
    submissionCount,
    attemptCount: submissionCount,
    reportCount,
    revisionCount,
    missingClassAttempts,
    passEligibleActivities,
    firstPassedActivities,
    firstPassRate: ratio(firstPassedActivities, passEligibleActivities, {
      unit: '项', scope: '学生－活动的首次可判定提交', asOf,
      missingCount: Math.max(0, passEligibleActivities - firstPassedActivities),
    }),
    latestPassedActivities,
    latestPassRate: ratio(latestPassedActivities, passEligibleActivities, {
      unit: '项', scope: '学生－活动的最近一次可判定提交', asOf,
      missingCount: Math.max(0, passEligibleActivities - latestPassedActivities),
    }),
    finalPassedActivities,
    everPassedActivities: finalPassedActivities,
    finalPassRate: ratio(finalPassedActivities, passEligibleActivities, {
      unit: '项', scope: '学生－活动截至统计时至少通过一次', asOf,
      missingCount: Math.max(0, passEligibleActivities - finalPassedActivities),
    }),
    passEligibleStudents,
    passedStudents,
    personPassRate: ratio(passedStudents, passEligibleStudents, {
      unit: '人', scope: '有可判定通过活动的学生中，全部可判定活动均至少通过一次', asOf,
      missingCount: Math.max(0, passEligibleStudents - passedStudents),
    }),
    scoredActivities: firstScores.length,
    averageFirstScore,
    averageLatestScore,
    averageBestScore,
    averageScoreImprovement: average(improvements),
    failedSubmissions,
    failedSubmissionRate: ratio(failedSubmissions, passSubmissions, {
      unit: '尝试', scope: '有通过规则的有效提交尝试', asOf, missingCount: 0,
    }),
    observedMinutes: minutes(deduped.reduce((sum, event) => sum + event.observedMinutes, 0)),
    estimatedMinutes: minutes(deduped.reduce((sum, event) => sum + event.estimatedMinutes, 0)),
  };
  if (options.includeWholeCourse) {
    const courseIds = options.courseItemIds ?? COURSE_ITEM_IDS;
    const courseSet = new Set(courseIds);
    const scopeStudents = enrolledIds ?? [...allStudents].map(String);
    const scopeSet = new Set(scopeStudents);
    const completedPairs = new Set();
    const bestByPair = new Map();
    for (const event of deduped) {
      const studentKey = String(event.studentId);
      if (!courseSet.has(event.activityId) || !scopeSet.has(studentKey)) continue;
      if (event.submitted && event.completionEligible && event.completed) {
        completedPairs.add(`${studentKey}:${event.activityId}`);
      }
      if (event.submitted && event.scored && Number.isFinite(Number(event.score))) {
        const pairKey = `${studentKey}:${event.activityId}`;
        const value = Number(event.score);
        bestByPair.set(pairKey, Math.max(bestByPair.get(pairKey) ?? value, value));
      }
    }
    const required = enrolledCount * courseIds.length;
    const bestValues = [...bestByPair.values()];
    summary.courseItemCount = courseIds.length;
    summary.wholeCourseCompletedPersonTimes = completedPairs.size;
    summary.wholeCourseRequiredPersonTimes = required;
    summary.wholeCourseCompletionRate = ratio(completedPairs.size, required, {
      unit: '人次', scope: `全课程 ${courseIds.length} 项 × 在册学生 ${enrolledCount} 人`, asOf,
      missingCount: Math.max(0, required - completedPairs.size),
    });
    summary.courseGoalScore = {
      value: bestValues.length ? Math.round(bestValues.reduce((sum, value) => sum + value, 0) / bestValues.length) : null,
      numerator: bestValues.reduce((sum, value) => sum + value, 0),
      denominator: bestValues.length,
      unit: '分',
      scope: `全课程 ${courseIds.length} 项计分活动按学生－活动最佳分等权平均`,
      asOf,
      missingCount: 0,
    };
  }
  return summary;
}

function legacyNumbers(summary) {
  return {
    enrolledStudents: summary.enrolledStudents,
    recordedStudents: summary.recordedStudents,
    participationRate: summary.participationRate.value ?? 0,
    activityCount: summary.activityCount,
    completionEligibleActivities: summary.completionEligibleActivities,
    completedActivities: summary.completedActivities,
    completionRate: summary.completionRate.value,
    submissionCount: summary.submissionCount,
    passEligibleActivities: summary.passEligibleActivities,
    firstPassedActivities: summary.firstPassedActivities,
    firstPassRate: summary.firstPassRate.value,
    finalPassedActivities: summary.finalPassedActivities,
    finalPassRate: summary.finalPassRate.value,
    scoredActivities: summary.scoredActivities,
    averageFirstScore: summary.averageFirstScore,
    averageBestScore: summary.averageBestScore,
    averageScoreImprovement: summary.averageScoreImprovement,
    failedSubmissions: summary.failedSubmissions,
    failedSubmissionRate: summary.failedSubmissionRate.value,
    observedMinutes: summary.observedMinutes,
    estimatedMinutes: summary.estimatedMinutes,
  };
}

function legacyChallengeEvents(db, classId) {
  const rows = db.prepare(`SELECT ca.id,ca.student_id AS studentId,ca.challenge_id AS activityId,
    ca.score,ca.passed,ca.elapsed_minutes AS elapsedMinutes
    FROM challenge_attempts ca JOIN class_members cm ON cm.student_id=ca.student_id
    WHERE cm.class_id=? ORDER BY ca.student_id,ca.id`).all(classId);
  return rows.map(row => {
    const hardware = isHardwareGameCase(row.activityId);
    const participation = ITEM_BY_ID.get(row.activityId)?.grading === 'participation';
    const passed = Boolean(row.passed);
    return eventOf(row.studentId, hardware ? 'assembly' : 'canvas', 'formal', row.activityId, {
      attemptId: row.id, attemptKey: `legacy:${row.id}`,
      submitted: true, completionEligible: true, completed: passed,
      passEligible: !participation, passed,
      scored: !participation, score: participation ? null : Number(row.score),
      estimatedMinutes: Math.max(0, Number(row.elapsedMinutes) || 0), order: row.id,
    });
  });
}

/** 学生下钻行：与导出 CSV 的学号/完成率/平均分/尝试次数同口径，另附各模块与讲义实验统计。 */
function buildStudentRoster(db, classId, studentRows, events, asOf) {
  const courseItemSet = new Set(COURSE_ITEM_IDS);
  return studentRows.map(student => {
    const studentEvents = events.filter(event => event.studentId === student.id);
    const mapped = studentEvents.filter(event => event.activityType !== 'unmapped');
    const summary = summarizeLearningEvents(mapped, [student.id], { asOf });
    const modules = Object.fromEntries(MODULES.map(module => [
      module.key,
      summarizeLearningEvents(mapped.filter(event => event.activityType === module.activityType && event.mode === module.mode), [student.id], { asOf }),
    ]));
    const itemGroups = new Map();
    for (const event of mapped) {
      if (!courseItemSet.has(event.activityId) || !event.submitted) continue;
      if (!itemGroups.has(event.activityId)) itemGroups.set(event.activityId, []);
      itemGroups.get(event.activityId).push(event);
    }
    let completed = 0, attemptTotal = 0;
    const bestScores = [];
    for (const [activityId, rows] of itemGroups) {
      rows.sort(byOrder);
      attemptTotal += rows.length;
      const completedRows = rows.filter(event => event.completionEligible && event.completed);
      const participation = ITEM_BY_ID.get(activityId)?.grading === 'participation';
      if (completedRows.length) {
        completed++;
        if (!participation) {
          const scores = rows.filter(event => event.scored && Number.isFinite(Number(event.score))).map(event => Number(event.score));
          if (scores.length) bestScores.push(Math.max(...scores));
        }
      }
    }
    const completionRate = Math.round(completed / LEARNING_ITEMS.length * 100);
    const averageScore = bestScores.length
      ? Math.round(bestScores.reduce((sum, value) => sum + value, 0) / bestScores.length)
      : 0;
    const courseLab = Object.fromEntries(COURSE_LAB_CHALLENGES.map(lab => {
      const labEvents = mapped.filter(event => event.activityType === 'course-lab' && event.activityId === lab.id);
      if (!labEvents.length) return [lab.id, null];
      const rows = labEvents.sort(byOrder);
      const scores = rows.filter(event => Number.isFinite(Number(event.score))).map(event => Number(event.score));
      const reportIds = new Set();
      for (const event of rows) for (const id of event.reportIds ?? []) reportIds.add(id);
      const reportCount = reportIds.size;
      return [lab.id, {
        activityCount: 1,
        attempts: rows.length,
        reportCount,
        revisionCount: Math.max(0, reportCount - 1),
        firstScore: scores[0] ?? null,
        latestScore: scores[scores.length - 1] ?? null,
        everPassed: rows.some(event => event.passed === true),
        classMissing: rows.some(event => event.classMissing),
      }];
    }));
    return {
      studentId: student.id,
      username: student.username,
      displayName: student.displayName,
      recorded: mapped.length > 0,
      summary,
      modules,
      course: {
        completedItems: completed,
        totalItems: LEARNING_ITEMS.length,
        completionRate,
        averageScore,
        totalAttempts: attemptTotal,
      },
      courseLab,
    };
  });
}

export function buildClassLearningMeasurement(db, classId) {
  const asOf = new Date().toISOString();
  const studentRows = listClassStudents(db, classId);
  const enrolledIds = studentRows.map(student => student.id);
  const enrolledStudents = studentRows.length;
  const practice = readPracticeEvents(db, classId);
  const demoEvents = readDemoEvents(db, classId);
  const courseLab = collectCourseLab(db, classId);
  const challengeEvents = readChallengeEvents(db, classId);
  const allEvents = [...challengeEvents, ...courseLab.events, ...practice.events, ...demoEvents];
  const mappedEvents = allEvents.filter(event => event.activityType !== 'unmapped');
  const unmappedEvents = allEvents.filter(event => event.activityType === 'unmapped');
  const summary = summarizeLearningEvents(mappedEvents, enrolledIds, { asOf, includeWholeCourse: true });
  const modules = MODULES.map(module => ({
    ...module,
    ...summarizeLearningEvents(
      mappedEvents.filter(event => event.activityType === module.activityType && event.mode === module.mode),
      enrolledIds,
      { asOf },
    ),
  }));
  const pendingMapping = {
    key: 'unmapped',
    label: '待映射历史记录',
    ...summarizeLearningEvents(unmappedEvents, enrolledIds, { asOf }),
    activityIds: [...new Set(unmappedEvents.map(event => event.activityId))],
  };
  const legacyEvents = [
    ...legacyChallengeEvents(db, classId),
    ...practice.events,
    ...demoEvents,
  ];
  const legacySummary = legacyNumbers(summarizeLearningEvents(legacyEvents, enrolledStudents, { asOf }));
  const legacyModules = LEGACY_MODULES.map(module => ({
    ...module,
    ...legacyNumbers(summarizeLearningEvents(
      legacyEvents.filter(event => event.activityType === module.activityType && event.mode === module.mode),
      enrolledStudents,
      { asOf },
    )),
  }));
  const courseLabSummary = summarizeCourseLabById(courseLab);
  const students = buildStudentRoster(db, classId, studentRows, mappedEvents, asOf);
  return {
    version: MEASUREMENT_VERSION,
    legacyVersion: LEGACY_VERSION,
    definitionsVersion: DEFINITIONS_VERSION,
    asOf,
    scope: {
      classId,
      basis: 'current-class-members/submission-class',
      courseItemCount: LEARNING_ITEMS.length,
      courseLabListedSeparately: true,
    },
    summary,
    legacy: {
      version: LEGACY_VERSION,
      label: '旧口径（A05 前：讲义实验计入画布）',
      summary: legacySummary,
      modules: legacyModules,
    },
    modules,
    courseLab: {
      items: courseLabSummary,
      activityCount: courseLab.activities.length,
      attemptCount: courseLab.attempts.length,
      reportCount: courseLab.reportRows.length,
      revisionCount: courseLab.activities.reduce((sum, row) => sum + row.revisionCount, 0),
      missingClassCount: courseLab.missingClassAttempts,
      unlinkedReports: courseLab.unlinkedReports,
    },
    pendingMapping,
    students,
    quality: {
      invalidPracticeDocuments: practice.invalidDocuments,
      missingClassAttempts: courseLab.missingClassAttempts,
      unlinkedCourseLabReports: courseLab.unlinkedReports,
      unmappedAttempts: unmappedEvents.filter(event => event.submitted).length,
    },
    definitions: {
      participation: '至少有一条有效学习记录的当前班级学生占比（单位：人）。',
      completion: '按已记录的学生－活动统计完成比例（单位：项）；正式装机以交付通过、画布以关卡通过、讲义实验以报告通过、装机练习以完成一轮、互动演示以产生有效答题批次为完成；纯计时演示不进入分母。',
      wholeCourse: `全课程应完成人次 = 在册学生 × ${LEARNING_ITEMS.length} 项（原课程路线），讲义实验报告另列，不替换已有分母。`,
      firstPass: '每个“学生－活动”的第一次可判定提交即通过的比例。',
      finalPass: '每个“学生－活动”截至统计时至少通过一次的比例，同时给出最近一次通过率。',
      personPass: '有可判定通过活动的学生中，全部可判定活动均至少通过一次的人数占比。',
      score: '按“学生－活动”取首次、最近和最佳有效成绩后等权平均；课程目标得分只统计全课程计分项；参与型和纯计时记录不计分。',
      time: '实测时长与历史预计时长分别汇总，不合并为实际学习时长。',
      courseLab: '讲义实验报告按 attempt_id 与尝试对齐，按提交编号去重；修订版=报告版本数-1，尝试次数与修订版分列；提交班级以报告记录的班级为准，缺失班级的旧记录单独标出。',
      unmapped: '未注册的历史活动 ID 不归入画布，统一进入待映射列表。',
      missingCount: '百分比统一返回 value/numerator/denominator/unit/scope/asOf/missingCount；missingCount 为分母中尚未达成或无记录的单位数，分母为 0 时 value 为 null（界面显示“暂无”），零分照常显示 0。',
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
