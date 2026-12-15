/**
 * A22 成绩册路由：教师端放分、确认、发布、撤回、审计；学生端只读本人已发布记录。
 */
import express from "express";
import {
  addReport, classSummary, ensureGradebookTables, getGradebook, listAudit,
  listForStudent, publishGradebook, upsertGradebook, withdrawGradebook,
} from "./gradebookRepository.js";

export function createGradebookRouter({ db, requireRole, teacherOwnsClass }) {
  ensureGradebookTables(db);
  const router = express.Router();

  function assertClass(req, res, classId) {
    const teacher = requireRole(req, res, "teacher");
    if (!teacher) return null;
    if (teacherOwnsClass && !teacherOwnsClass(db, teacher.id, Number(classId))) {
      res.status(403).json({ error: "无权访问该班级" });
      return null;
    }
    return teacher;
  }

  router.get("/teacher/classes/:classId/gradebook", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    res.json(classSummary(db, Number(req.params.classId)));
  });

  router.get("/teacher/classes/:classId/gradebook/audit", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    res.json({ audit: listAudit(db, Number(req.params.classId)) });
  });

  router.get("/teacher/classes/:classId/gradebook/:studentId", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    const record = getGradebook(db, Number(req.params.classId), Number(req.params.studentId));
    if (!record) return res.status(404).json({ error: "成绩册记录不存在" });
    res.json(record);
  });

  router.put("/teacher/classes/:classId/gradebook/:studentId", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    try {
      const record = upsertGradebook(db, {
        classId: Number(req.params.classId), studentId: Number(req.params.studentId),
        n1: req.body?.n1, n3: req.body?.n3, n4: req.body?.n4, finalScore: req.body?.final,
        teacherConfirmed: req.body?.teacherConfirmed, actorId: teacher.id,
      });
      res.json(record);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.post("/teacher/classes/:classId/gradebook/:studentId/reports", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    try {
      const result = addReport(db, {
        classId: Number(req.params.classId), studentId: Number(req.params.studentId),
        attemptId: req.body?.attemptId, score: req.body?.score,
      });
      res.json(result);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.post("/teacher/classes/:classId/gradebook/:studentId/publish", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    try {
      const record = publishGradebook(db, {
        classId: Number(req.params.classId), studentId: Number(req.params.studentId),
        reason: req.body?.reason ?? "", actorId: teacher.id,
      });
      res.json(record);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.post("/teacher/classes/:classId/gradebook/:studentId/withdraw", (req, res) => {
    const teacher = assertClass(req, res, req.params.classId);
    if (!teacher) return;
    try {
      const record = withdrawGradebook(db, {
        classId: Number(req.params.classId), studentId: Number(req.params.studentId),
        reason: req.body?.reason ?? "", actorId: teacher.id,
      });
      res.json(record);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.get("/student/gradebook", (req, res) => {
    const student = requireRole(req, res, "student");
    if (!student) return;
    res.json({ records: listForStudent(db, student.id) });
  });

  return router;
}