import { Router } from 'express';
import { teacherOwnsClass } from './db.js';
import { VALUE_ADDED_MODULE_ID } from '../src/shared/valueAddedEvaluation.js';
import {
  buildClassValueAddedReport, completeValueAddedLearning, createValueAddedEvaluation,
  getCurrentValueAddedEvaluation, getValueAddedEvaluation, submitValueAddedRound,
} from './valueAddedEvaluationRepository.js';

export function createValueAddedEvaluationRouter({ db, requireRole }) {
  const router = Router();
  const handle = handler => (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      handler(req, res);
    } catch (error) { next(error); }
  };

  router.post('/student/value-added/evaluations', requireRole('student'), handle((req, res) => {
    const result = createValueAddedEvaluation(db, req.user.id, req.body?.moduleId ?? VALUE_ADDED_MODULE_ID);
    res.status(result.created ? 201 : 200).json({ evaluation: result.evaluation });
  }));
  router.get('/student/value-added/evaluations/current', requireRole('student'), handle((req, res) => {
    res.json({ evaluation: getCurrentValueAddedEvaluation(db, req.user.id, req.query.moduleId ?? VALUE_ADDED_MODULE_ID) });
  }));
  router.get('/student/value-added/evaluations/:id', requireRole('student'), handle((req, res) => {
    const evaluation = getValueAddedEvaluation(db, req.user.id, req.params.id);
    if (!evaluation) return res.status(404).json({ error: '评价记录不存在' });
    res.json({ evaluation });
  }));
  router.post('/student/value-added/evaluations/:id/learning', requireRole('student'), handle((req, res) => {
    res.json({ evaluation: completeValueAddedLearning(db, req.user.id, req.params.id, req.body) });
  }));
  router.post('/student/value-added/evaluations/:id/rounds/:round', requireRole('student'), handle((req, res) => {
    res.json({ evaluation: submitValueAddedRound(db, req.user.id, req.params.id, req.params.round, req.body) });
  }));

  router.get('/teacher/classes/:classId/value-added-evaluation', requireRole('teacher'), handle((req, res) => {
    const classId = Number(req.params.classId);
    if (!Number.isSafeInteger(classId) || classId < 1 || !teacherOwnsClass(db, req.user.id, classId)) {
      return res.status(404).json({ error: '班级不存在或无权访问' });
    }
    const report = buildClassValueAddedReport(db, classId, req.query.moduleId ?? VALUE_ADDED_MODULE_ID);
    report.students = report.students.map(student => ({ ...student, displayName: res.locals.presentStudentName(student.displayName) }));
    res.json(report);
  }));
  return router;
}
