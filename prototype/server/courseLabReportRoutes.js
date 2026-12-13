import { Router } from "express";

/**
 * 服务端重放学生操作，保存报告进度和提交时生成的 Word 文档。
 */
export function createCourseLabReportRouter({ service, requireRole, audit, teacherOwnsClass }) {
  const router = Router();
  const student = requireRole("student");
  const teacher = requireRole("teacher");
  const download = requireRole(["student", "teacher"]);
  const send = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

  router.get("/student/course-lab-reports/context", student, send((req, res) => {
    res.set("Cache-Control", "private, no-store");
    res.locals.showFullStudentNames = true;
    res.json(service.getStudentContext(req.user.id, String(req.query.labId ?? "")));
  }));

  router.post("/student/course-lab-reports", student, send(async (req, res) => {
    if (req.body?.surface !== "canvas") return res.status(400).json({ error: "请在最新版讲义实验画布上操作后提交。" });
    // 班级集中交卷时，支持轮询的客户端不必一直占用同一条 HTTP 连接。
    const timer = req.get("Prefer") === "respond-async" && setTimeout(() => {
      if (!res.headersSent) res.status(202).json({ pending: true });
    }, 5000);
    try {
      const result = await service.submitReport({ ...req.body, studentId: req.user.id });
      const { report } = result;
      if (!result.duplicate) audit(req, "course_lab_report_saved", {
        targetType: "course_lab_report",
        targetId: report.id,
        metadata: { labId: report.labId, size: report.size, score: report.score, passed: report.passed },
      });
      if (!res.headersSent) res.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      if (!res.headersSent) throw error;
      console.error("讲义报告生成失败", error.message);
    } finally {
      clearTimeout(timer);
    }
  }));

  router.get("/student/course-lab-reports/status/:submissionId", student, send((req, res) => {
    res.set("Cache-Control", "private, no-store");
    res.json(service.submissionStatus(req.user.id, req.params.submissionId));
  }));

  router.put("/student/course-lab-reports/progress", student, send((req, res) => {
    if (req.body?.surface !== "canvas") return res.status(400).json({ error: "请刷新实验页面。" });
    service.saveProgress({ ...req.body, studentId: req.user.id });
    res.status(204).end();
  }));

  router.get("/teacher/classes/:classId/course-lab-reports", teacher, send((req, res) => {
    res.set("Cache-Control", "private, no-store");
    const overview = service.classReportOverview({
      classId: Number(req.params.classId),
      ownsClass: (classId) => teacherOwnsClass(req.user.id, Number(classId)),
    });
    res.locals.showFullStudentNames = true;
    res.json(overview);
  }));

  router.get("/course-lab-reports/:id/file", download, send((req, res) => {
    const file = service.readReport({
      reportId: Number(req.params.id),
      userId: req.user.id,
      role: req.user.role,
      ownsClass: (classId) => teacherOwnsClass(req.user.id, Number(classId)),
    });
    res.setHeader("content-type", file.filename.endsWith(".pdf") ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Cache-Control", "private, no-store");
    const encoded = encodeURIComponent(file.filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    res.setHeader("content-disposition", `attachment; filename*=UTF-8''${encoded}`);
    res.send(file.content);
  }));

  return router;
}
