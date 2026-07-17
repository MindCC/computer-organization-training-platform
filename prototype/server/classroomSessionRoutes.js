import { Router } from "express";

import { classroomError } from "./classroomMissionGrading.js";

export function createClassroomSessionRouter({ service, requireRole }) {
  const router = Router();

  router.post("/teacher/classes/:classId/sessions", requireRole("teacher"), (req, res, next) => {
    try {
      const config = requireObjectBody(req.body);
      const session = service.createDraft({
        teacherId: req.user.id,
        classId: positiveInteger(req.params.classId, "classId"),
        config,
      });
      res.status(201).json({ session });
    } catch (error) {
      next(error);
    }
  });

  for (const action of ["start", "pause", "resume", "end"]) {
    router.post(`/teacher/sessions/:id/${action}`, requireRole("teacher"), (req, res, next) => {
      try {
        const result = service[action]({
          teacherId: req.user.id,
          sessionId: positiveInteger(req.params.id, "sessionId"),
        });
        res.json(action === "end" ? result : { session: result });
      } catch (error) {
        next(error);
      }
    });
  }
  router.get("/teacher/classes/:classId/classroom/current", requireRole("teacher"), (req, res, next) => {
    try {
      res.json({
        session: service.getTeacherCurrent({
          teacherId: req.user.id,
          classId: positiveInteger(req.params.classId, "classId"),
        }),
      });
    } catch (error) {
      next(error);
    }
  });


  router.get("/teacher/sessions/:id/overview", requireRole("teacher"), (req, res, next) => {
    try {
      res.json(service.getTeacherOverview({
        teacherId: req.user.id,
        sessionId: positiveInteger(req.params.id, "sessionId"),
      }));
    } catch (error) {
      next(error);
    }
  });

  router.get("/teacher/sessions/:id/report", requireRole("teacher"), (req, res, next) => {
    try {
      res.json({
        report: service.getReport({
          teacherId: req.user.id,
          sessionId: positiveInteger(req.params.id, "sessionId"),
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/student/classroom/current", requireRole("student"), (req, res, next) => {
    try {
      res.json(studentClassroomResponse(
        service.getStudentCurrent({ studentId: req.user.id }),
      ));
    } catch (error) {
      next(error);
    }
  });

  router.post("/student/classroom/:sessionId/enter", requireRole("student"), (req, res, next) => {
    try {
      res.json(studentClassroomResponse(
        service.enterStudent({
          studentId: req.user.id,
          sessionId: positiveInteger(req.params.sessionId, "sessionId"),
        }),
      ));
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export function requireObjectBody(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw classroomError(
      "INVALID_REQUEST_BODY",
      "请求体必须是 JSON 对象",
      400,
      false,
    );
  }
  return value;
}

export function requireClientSubmissionId(value) {
  if (value == null) {
    throw classroomError(
      "CLIENT_SUBMISSION_ID_REQUIRED",
      "课堂提交需要 clientSubmissionId",
      400,
      false,
    );
  }
  if (typeof value !== "string" || !value.trim() || value.length > 256) {
    throw classroomError(
      "INVALID_CLIENT_SUBMISSION_ID",
      "clientSubmissionId 必须是 1 到 256 个字符的字符串",
      400,
      false,
    );
  }
  return value.trim();
}

export function studentClassroomResponse(value) {
  if (value == null) return { session: null };
  const session = value.session;
  const state = value.state;
  return {
    session: {
      id: session.id,
      template_key: session.template_key,
      template_version: session.template_version,
      title: session.title,
      status: session.status,
      duration_minutes: session.duration_minutes,
      remaining_seconds: Math.max(0, Number(value.remainingSeconds ?? 0)),
      pass_score: session.pass_score,
      allow_makeup: session.allow_makeup,
      started_at: session.started_at,
      accumulated_active_seconds: session.accumulated_active_seconds,
      paused_at: session.paused_at,
      ended_at: session.ended_at,
    },
    mission: value.mission,
    studentState: state ? {
      status: state.status,
      current_stage_index: state.current_stage_index,
      xp: state.xp,
      stars: state.stars,
      streak: state.streak,
      result: state.result,
      entered_at: state.entered_at,
      last_activity_at: state.last_activity_at,
      completed_at: state.completed_at,
      updated_at: state.updated_at,
    } : null,
  };
}

function positiveInteger(value, field) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw classroomError(
      "INVALID_PATH_PARAMETER",
      `${field} 必须是正整数`,
      400,
      false,
    );
  }
  return parsed;
}
