/**
 * A22 成绩册路由：教师端放分、确认、发布、撤回、审计；学生端只读本人已发布记录。
 */
import express from "express";
import { teacherOwnsClass as owns, teacherOwnsClassDirectly as ownsDirectly } from "./db.js";
import {
  addReport, classSummary, ensureGradebookTables, getGradebook, listAudit, listClassRoster,
  listForStudent, publishGradebook, upsertGradebook, withdrawGradebook,
} from "./gradebookRepository.js";

/**
 * A22 成绩册路由。身份与班级归属全部前置：未登录 401、角色不符 403、越班或班级不存在统一 404
 * （不泄露班级是否存在），只读协作者能读不能写。旧实现在这里把 requireRole 当成中间件去读
 * 返回值，导致教师读取本班成绩册恒为 403，是 A22/A31 的根因。
 */
export function createGradebookRouter({ db }) {
  ensureGradebookTables(db);
  const router = express.Router();

  function assertClass(req, res, { writable = false } = {}) {
    if (!req.user) { res.status(401).json({ error: "请先登录" }); return null; }
    if (req.user.role !== "teacher") { res.status(403).json({ error: "权限不足" }); return null; }
    const classId = Number(req.params.classId);
    if (!Number.isSafeInteger(classId) || classId < 1) { res.status(400).json({ error: "班级编号无效" }); return null; }
    if (!owns(db, req.user.id, classId)) { res.status(404).json({ error: "班级不存在" }); return null; }
    if (writable && !ownsDirectly(db, req.user.id, classId)) {
      res.status(403).json({ error: "只读协作者不能修改成绩" });
      return null;
    }
    return { id: req.user.id, classId };
  }

  /** 学生端只认 req.user，不接受客户端身份；返回本人已发布记录。 */
  function assertStudent(req, res) {
    if (!req.user) { res.status(401).json({ error: "请先登录" }); return null; }
    if (req.user.role !== "student") { res.status(403).json({ error: "权限不足" }); return null; }
    return { id: req.user.id };
  }

  function studentIdOf(req, res, classId) {
    const raw = Number(req.params.studentId);
    if (!Number.isSafeInteger(raw) || raw < 1) { res.status(400).json({ error: "学生编号无效" }); return null; }
    if (!listClassRoster(db, classId).some(item => item.studentId === raw)) {
      res.status(404).json({ error: "该学生不在本班" });
      return null;
    }
    return raw;
  }

  router.get("/teacher/classes/:classId/gradebook", (req, res) => {
    const teacher = assertClass(req, res);
    if (!teacher) return;
    res.json(classSummary(db, teacher.classId));
  });

  router.get("/teacher/classes/:classId/gradebook/audit", (req, res) => {
    const teacher = assertClass(req, res);
    if (!teacher) return;
    res.json({ audit: listAudit(db, teacher.classId) });
  });

  router.get("/teacher/classes/:classId/gradebook/:studentId", (req, res) => {
    const teacher = assertClass(req, res);
    if (!teacher) return;
    const studentId = studentIdOf(req, res, teacher.classId);
    if (!studentId) return;
    const record = getGradebook(db, teacher.classId, studentId);
    if (!record) return res.status(404).json({ error: "成绩册记录不存在" });
    res.json(record);
  });

  router.put("/teacher/classes/:classId/gradebook/:studentId", (req, res) => {
    const teacher = assertClass(req, res, { writable: true });
    if (!teacher) return;
    const studentId = studentIdOf(req, res, teacher.classId);
    if (!studentId) return;
    try {
      const record = upsertGradebook(db, {
        classId: teacher.classId, studentId,
        n1: req.body?.n1, n3: req.body?.n3, n4: req.body?.n4, finalScore: req.body?.final,
        teacherConfirmed: req.body?.teacherConfirmed, actorId: teacher.id,
      });
      res.json(record);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.post("/teacher/classes/:classId/gradebook/:studentId/reports", (req, res) => {
    const teacher = assertClass(req, res, { writable: true });
    if (!teacher) return;
    const studentId = studentIdOf(req, res, teacher.classId);
    if (!studentId) return;
    try {
      const result = addReport(db, {
        classId: teacher.classId, studentId,
        attemptId: req.body?.attemptId, score: req.body?.score, actorId: teacher.id,
      });
      res.json(result);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.post("/teacher/classes/:classId/gradebook/:studentId/publish", (req, res) => {
    const teacher = assertClass(req, res, { writable: true });
    if (!teacher) return;
    const studentId = studentIdOf(req, res, teacher.classId);
    if (!studentId) return;
    try {
      const record = publishGradebook(db, {
        classId: teacher.classId, studentId,
        reason: req.body?.reason ?? "", actorId: teacher.id,
      });
      res.json(record);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.post("/teacher/classes/:classId/gradebook/:studentId/withdraw", (req, res) => {
    const teacher = assertClass(req, res, { writable: true });
    if (!teacher) return;
    const studentId = studentIdOf(req, res, teacher.classId);
    if (!studentId) return;
    try {
      const record = withdrawGradebook(db, {
        classId: teacher.classId, studentId,
        reason: req.body?.reason ?? "", actorId: teacher.id,
      });
      res.json(record);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.message });
    }
  });

  router.get("/student/gradebook", (req, res) => {
    const student = assertStudent(req, res);
    if (!student) return;
    res.json({ records: listForStudent(db, student.id) });
  });

  return router;
}