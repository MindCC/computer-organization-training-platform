import express from "express";
import { staticAssets } from './staticAssets.js';
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createToken, hashPassword, hashToken, verifyPassword } from "./auth.js";
import { createDemoReadOnlyGuard, ensureDemoAccounts, isDemoLoginEnabled, isReadOnlyUser } from './demoAccounts.js';
import { validateAccountSettings } from './accountSettings.js';
import { validateAvatarImage } from './avatarImage.js';
import { createStudentNamePrivacy, maskStudentName, studentNamePrivacyEnabled } from './studentNamePrivacy.js';
import { generateTeacherAssistantReport } from "./teacherAssistant.js";
import { saveAssistantReport, readAssistantReport } from './teacherAssistantHistory.js';
import { generateLabAssistantHint } from "./labAssistant.js";
import { normalizeStudentAttemptPayload } from "./submissionValidation.js";
import { normalizeDemoAttemptPayload, demoTitleOf } from "./demoValidation.js";
import { buildStudentMarkdownReport } from "./studentReport.js";
import {
  addStudentToClass,
  archiveClass,
  createClass,
  createNote,
  createSession,
  createUser,
  deleteExpiredSessions,
  deleteNote,
  deleteSession,
  deleteUserSession,
  disableStudent,
  enableStudent,
  getClassOverview,
  getSessionUser,
  getStudentProgress,
  getTeacherStudentDetail,
  getUserById,
  getUserByUsername,
  listAuditLogs,
  listDemoAttempts,
  listNotes,
  listTeacherClasses,
  listUserSessions,
  migrate,
  openDatabase,
  recordDemoAttempt,
  recordStudentAttempt,
  summarizeDemoAttempts,
  resetStudentPassword,
  revokeOtherSessions,
  sanitizeUser,
  setClassAllowSkipLocked,
  teacherOwnsClass,
  transferStudent,
  unarchiveClass,
  updateNote,
  updateUserPassword,
  writeAuditLog,
  updateUserProfile,
} from "./db.js";
import { CHALLENGES, LEARNING_ITEMS, SUBMITTABLE_ITEMS, summarizeLearning } from "../src/platformLogic.js";
import { createClassroomSessionRepository } from "./classroomSessionRepository.js";
import { createClassroomSessionService } from "./classroomSessionService.js";
import { createClassroomSessionRouter } from "./classroomSessionRoutes.js";
import { createAssignmentRepository } from "./assignmentRepository.js";
import { createAssignmentService } from "./assignmentService.js";
import { createAssignmentRouter } from "./assignmentRoutes.js";
import { createAssignmentPhotoRouter } from './assignmentPhotoRoutes.js';
import { createQuestionBankService } from "./questionBankService.js";
import { createQuestionBankRouter } from "./questionBankRoutes.js";
import { createCourseWorkbenchRepository } from "./courseWorkbenchRepository.js";
import { createCourseWorkbenchService } from "./courseWorkbenchService.js";
import { createCourseWorkbenchRouter } from "./courseWorkbenchRoutes.js";
import { createLabRunRepository } from "./labRunRepository.js";
import { createLabRunService } from "./labRunService.js";
import { createLabRunRouter } from "./labRunRoutes.js";
import { createCourseLabReportService } from "./courseLabReportService.js";
import { createCourseLabReportRouter } from "./courseLabReportRoutes.js";
import { courseLabOf } from "../src/labs/labCatalog.js";
import { createCpuPracticeRepository } from "./cpuPracticeRepository.js";
import { createCpuPracticeService } from "./cpuPracticeService.js";
import { createCpuPracticeRouter } from "./cpuPracticeRoutes.js";
import { createAssemblyPracticeRepository } from './assemblyPracticeRepository.js';
import { createAssemblyPracticeRouter } from './assemblyPracticeRoutes.js';
import { createTeacherAssemblyPracticeRouter } from './teacherAssemblyPractice.js';
import { createTeacherLearningReviewRouter } from './teacherLearningReview.js';
import { createLearningMeasurementRouter } from './learningMeasurement.js';
import { createValueAddedEvaluationRouter } from './valueAddedEvaluationRoutes.js';
import { createGradebookRouter } from './gradebookRoutes.js';
import { learningActivity } from './learningActivity.js';
import { createCoursewareUploadRouter } from "./coursewareUploadRoutes.js";
import { createKnowledgeRouter } from "./knowledgeRoutes.js";
import { createExamPracticeRouter } from "./examPractice.js";
import { createMindMapRouter } from './mindMapRoutes.js';
import { createCustomCustomerRouter } from './customCustomerRoutes.js';
import { createShopServiceRouter, serviceRecords } from './shopServiceRoutes.js';
import { createStudyAssistantRouter } from './studyAssistantRoutes.js';
import { createStudyRecommendationRouter } from './studyRecommendationRoutes.js';
import { createStudyEngagementRouter } from './studyEngagementRoutes.js';
import { saveAiConversation } from './aiConversationRepository.js';
import { createLearningCoachRouter } from './learningCoachRoutes.js';
import { createXiaoxinRouter } from './xiaoxin/routes.js';
import { createXiaoxinTeacherRouter } from './xiaoxin/teacherRoutes.js';
import { createStudyWorkspaceRouter } from './studyWorkspaceRoutes.js';
import { createLoginFailureTracker, isTrustedRequestOrigin } from "./security.js";
import { createTaskLibraryRouter } from './taskLibraryRoutes.js';
import { buildClassArchive, archiveFileName, renderScoresCsv } from "./classArchiveService.js";
import { randomDefaultAvatar } from '../src/avatarCatalog.js';
import { buildCourseLabExportData } from "./learningMeasurement.js";
import { buildUnifiedMistakeBook, createLearningPracticeRouter } from "./learningPractice.js";
import { createPhotoMistakeRouter } from "./photoMistakeRoutes.js";
import { hostedDemoMiddleware } from "../src/shared/demoNavigation.js";
import { createFeedbackRouter, ensureFeedbackAdmin } from './feedbackRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_NAME = "zcyl_session";
const SESSION_DAYS = 7;

export function createApp(options = {}) {
  const db = options.db ?? openDatabase(options.databasePath);
  const assistantReportGenerator =
    options.generateTeacherAssistantReport ?? generateTeacherAssistantReport;
  const labAssistantGenerator = options.generateLabAssistantHint ?? generateLabAssistantHint;
  const assistantOptions = options.assistantOptions ?? {};
  const sessionSecret = options.sessionSecret || process.env.SESSION_SECRET || "development-session-secret";
  migrate(db);
  ensureFeedbackAdmin(db);
  const app = express();
  // 仅在反向代理后面才启用：默认不信任 X-Forwarded-For，否则客户端可以伪造成源 IP，
  // 从而绕过按 IP 的登录限流并污染审计记录。
  if (["1", "true", "yes", "on"].includes(String(process.env.TRUST_PROXY ?? "").toLowerCase())) {
    app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 1) || 1);
  }
  app.locals.db = db;
  app.locals.dbPath = db.name;  // better-sqlite3 .name is the actual path or ":memory:"
  const maskStudentNames = studentNamePrivacyEnabled(options);
  app.use(createStudentNamePrivacy({ db, enabled: maskStudentNames }));

  // 审计日志 helper：统一写日志，自动带上 actor 与 IP
  function audit(req, action, { targetType = null, targetId = null, metadata = {} } = {}) {
    try {
      writeAuditLog(db, {
        actorUserId: req.user?.id ?? null,
        actorRole: req.user?.role ?? null,
        action,
        targetType,
        targetId,
        metadata,
        ipAddress: req.ip ?? null,
      });
    } catch (error) {
      // 审计失败不应阻断业务操作
      console.warn(`[AUDIT] write failed for ${action}: ${error.message}`);
    }
  }

  app.use(express.json({ limit: "1mb", type:req => !['/api/mind-maps/generate', '/api/teacher/assignment-photos/recognize', '/api/teacher/assignment-photos/save'].includes(req.path.replace(/\/+$/, '')) && !/^\/api\/(student|teacher)\/photo-imports/.test(req.path) && Boolean(req.is('application/json')) }));
  app.use(express.text({ type: ["text/csv", "text/plain"], limit: "1mb" }));

  // 安全响应头：项目未引入 helmet，这里补齐最小必要集合。
  // 注意 X-Frame-Options 必须是 SAMEORIGIN——课件演示依赖同源 iframe，DENY 会把它一起挡掉。
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "same-origin");
    if (process.env.COOKIE_SECURE) {
      res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    }
    next();
  });

  app.use(loadSession(db, sessionSecret));

  // 首次登录强制改密：未改密的导入学生在服务端也被拦截，只放行认证相关接口与健康检查。
  app.use((req, res, next) => {
    if (!req.user || req.user.role !== "student") return next();
    if (!req.path.startsWith("/api/") || req.path.startsWith("/api/auth/") || req.path === "/api/health") return next();
    let profile = {};
    try { profile = JSON.parse(req.user.profile_json || "{}"); } catch { profile = {}; }
    if (profile.mustChangePassword === true) {
      return res.status(403).json({ error: "请先修改初始密码后再继续使用", code: "PASSWORD_CHANGE_REQUIRED" });
    }
    next();
  });

  // 演示账号只读：登录、浏览、退出放行，其余写操作统一被服务器拒绝并记录审计日志。
  app.use(createDemoReadOnlyGuard({ audit }));

  // Classroom and assignment services
  const sessionRepository = createClassroomSessionRepository(db);
  const sessionService = createClassroomSessionService({ db, repository: sessionRepository });
  const assignmentRepository = createAssignmentRepository(db);
  const assignmentService = createAssignmentService({ db, repository: assignmentRepository });
  const questionBankService = createQuestionBankService({
    db, assignmentService,
    env: options.questionBankOptions?.env ?? process.env,
    fetchImpl: options.questionBankOptions?.fetchImpl ?? fetch,
  });
  const courseWorkbenchRepository = createCourseWorkbenchRepository(db);
  const courseWorkbenchService = createCourseWorkbenchService({ db, repository: courseWorkbenchRepository, generateSuggestion: options.generateCourseDraftSuggestion });
  const labRunRepository = createLabRunRepository(db);
  const labRunService = createLabRunService({ db, repository: labRunRepository });
  const cpuPracticeService = createCpuPracticeService({ repository: createCpuPracticeRepository(db) });

  // Request logger with response timing
  app.use((req, res, next) => {
    const startedAt = Date.now();
    const requestPath = req.path;
    res.on("finish", () => {
      if (options.logger || process.env.NODE_ENV !== "test") {
        const level = res.statusCode >= 500 ? "ERROR" : res.statusCode >= 400 ? "WARN" : "INFO";
        const line = `[${level}] ${new Date().toISOString()} ${req.method} ${requestPath} ${res.statusCode} ${Date.now() - startedAt}ms user=${req.user?.username ?? "-"}`;
        (options.logger ?? console.log)(line);
      }
    });
    next();
  });

  // CSRF: validate exact Origin/Referer origin for every state-changing request.
  app.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (!isTrustedRequestOrigin(req, options.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? "")) {
      return res.status(403).json({ error: "跨站请求被拒绝" });
    }
    next();
  });

  // 只读账号（演示教师）：除了退出登录，一律拒绝会改变状态的请求。
  // 放在会话加载之后、所有业务路由之前，避免只读账号通过任何一条 API 写数据。
  app.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (!req.user) return next();
    if (["/api/auth/logout", "/api/auth/logout-all"].includes(req.path)) return next();
    if (isReadOnlyUser(req.user)) {
      return res.status(403).json({ error: "演示账号为只读模式：可以查看全部数据，不能修改或提交" });
    }
    next();
  });

  // Feature routers must run after global logging and CSRF middleware.
  app.use('/api', createFeedbackRouter({ db, requireRole }));
  app.use("/api", createClassroomSessionRouter({ service: sessionService, requireRole, generatorOptions:options.taskChainGeneratorOptions }));
  app.use('/api',createTaskLibraryRouter({db,sessionService,requireRole}));
  app.use("/api", createAssignmentRouter({ service: assignmentService, requireRole }));
  app.use('/api', createAssignmentPhotoRouter({ db, assignments: assignmentService, bank: questionBankService, requireRole, options: options.assignmentPhotoOptions ?? {} }));
  app.use("/api", createQuestionBankRouter({ db, service: questionBankService, requireRole }));
  app.use("/api", createLearningPracticeRouter({ db, requireRole }));
  app.use("/api", createPhotoMistakeRouter({ db, requireRole }));
  app.use("/api", createCourseWorkbenchRouter({ service: courseWorkbenchService, requireRole, audit }));
  app.use("/api", createLabRunRouter({ service: labRunService, requireRole, audit }));
  app.use("/api", createCourseLabReportRouter({
    service: createCourseLabReportService({ db }),
    requireRole,
    audit,
    teacherOwnsClass: (teacherId, classId) => teacherOwnsClass(db, teacherId, classId),
  }));
  app.use("/api", createCpuPracticeRouter({ service: cpuPracticeService, requireRole, audit }));
  app.use('/api', createAssemblyPracticeRouter({ repository: createAssemblyPracticeRepository(db), requireRole }));
  app.use('/api', createTeacherAssemblyPracticeRouter({ db, requireRole }));
  app.use('/api', createLearningMeasurementRouter({ db, requireRole }));
  app.use('/api', createValueAddedEvaluationRouter({ db, requireRole }));
  app.use('/api', createGradebookRouter({ db, requireRole, teacherOwnsClass: (database, teacherId, classId) => teacherOwnsClass(database, teacherId, classId) }));
  app.use('/api', createTeacherLearningReviewRouter({ db, requireRole }));
  app.use('/api', createAssemblyPracticeRouter({ repository: createAssemblyPracticeRepository(db), requireRole, role: 'teacher' }));
  app.use('/api', createShopServiceRouter({ db, requireRole, role: 'teacher' }));
  app.use('/api', createLearningPracticeRouter({ db, requireRole, role: 'teacher' }));
  app.use('/api', createPhotoMistakeRouter({ db, requireRole, role: 'teacher' }));
  app.use("/api", createCoursewareUploadRouter({
    db,
    requireRole,
    dataDirectory: options.coursewareDirectory ?? path.resolve(path.dirname(db.name === ":memory:" ? process.cwd() : db.name), "courseware"),
  }));
  app.use("/api", createKnowledgeRouter({ db, requireRole }));
  // 教师知识库额外接入题库服务：历年真题卷可反向提取题目写入题库
  app.use('/api', createKnowledgeRouter({db,requireRole,role:'teacher',questionBankService}));
  // 考研真题刷题：面向学生（共享真题 list / 判分 / 统计）
  app.use("/api", createExamPracticeRouter({ db, requireRole }));
  app.use('/api', createMindMapRouter({db,requireRole,options:options.mindMapOptions??{}}));
  app.use('/api', createCustomCustomerRouter({db,requireRole,options:options.customCustomerOptions??{}}));
  app.use('/api', createShopServiceRouter({db,requireRole}));
  app.use('/api', createStudyAssistantRouter({db,requireRole, options:options.studyAssistantOptions??{}}));
  app.use('/api', createStudyRecommendationRouter({db,requireRole}));
  app.use('/api', createStudyEngagementRouter({db,requireRole}));
  app.use('/api', createLearningCoachRouter({db,requireRole,options:options.learningCoachOptions??{}}));
  // 小芯 V2 第二/三阶段路由：开关注入 options.xiaoxinOptions.env，未注入时读 process.env。
  app.use('/api', createXiaoxinRouter({ db, requireRole, options: options.xiaoxinOptions ?? {} }));
  app.use('/api', createXiaoxinTeacherRouter({ db, requireRole, options: options.xiaoxinOptions ?? {} }));
  app.use('/api', createStudyWorkspaceRouter({db,requireRole,options:options.studyWorkspaceOptions??{}}));

  // Deep health check
  const _startedAt = Date.now();
  const buildId = process.env.HERMES_BUILD_ID || "dev";
  app.get("/api/health", (_req, res) => {
    let dbOk = true, dbError = "", dbWrite = false;
    try {
      app.locals.db.prepare("SELECT 1").get();
      dbOk = true;
    } catch (e) { dbOk = false; dbError = e.message; }
    try {
      app.locals.db.prepare("CREATE TABLE IF NOT EXISTS _health_check (t INTEGER)").run();
      app.locals.db.prepare("DROP TABLE IF EXISTS _health_check").run();
      dbWrite = true;
    } catch {}
    const dbPath = app.locals.dbPath;
    let diskFree = null;
    try {
      const out = dbPath !== ":memory:" ? execSync(`df -k "${dbPath}" 2>/dev/null || echo "0"`, { encoding: "utf8", timeout: 2000 }).trim() : "0";
      const lines = out.split("\n").filter(Boolean);
      diskFree = lines.length > 1 ? parseInt(lines[1].split(/\s+/)[3]) * 1024 : null;
    } catch {}
    res.json({
      ok: dbOk && dbWrite,
      uptime: Math.floor((Date.now() - _startedAt) / 1000),
      db: dbOk ? (dbWrite ? "ok" : "readonly") : `error: ${dbError}`,
      dbPath: dbPath === ":memory:" ? ":memory:" : path.basename(dbPath),
      diskFree,
      version: buildId,
      memoryMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    });
  });

  // 登录限流：用户名维度拦住针对单个账号的猜解（5 次/分钟），
  // IP 维度拦住轮换用户名批量撞库（30 次/分钟）。两个维度任一命中即拒绝。
  // 仅用户名维度在失败时回传剩余次数；成功登录会同时清除两个维度，避免共享出口 IP 的
  // 教室因个别学生输错密码而被整体锁死。
  const MAX_LOGIN_FAILURES = 5;
  const MAX_LOGIN_FAILURES_PER_IP = 30;
  const LOGIN_BLOCK_SECONDS = 60;
  const loginFailures = options.loginFailureTracker ?? createLoginFailureTracker({
    maxFailures: MAX_LOGIN_FAILURES,
    windowMs: LOGIN_BLOCK_SECONDS * 1000,
  });
  const loginFailuresByIp = options.loginFailureTrackerByIp ?? createLoginFailureTracker({
    maxFailures: MAX_LOGIN_FAILURES_PER_IP,
    windowMs: LOGIN_BLOCK_SECONDS * 1000,
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const { username, password, role } = req.body ?? {};
      if (role !== undefined && !['student', 'teacher', 'admin'].includes(role)) return res.status(400).json({ error: '请选择有效的登录入口' });
      const key = String(username ?? "").trim().toLowerCase();
      const ipKey = req.ip ?? "unknown";
      // Check rate limit
      const throttle = loginFailures.check(key);
      const ipThrottle = loginFailuresByIp.check(ipKey);
      if (throttle.blocked || ipThrottle.blocked) {
        const remaining = Math.ceil(Math.max(throttle.retryAfterMs, ipThrottle.retryAfterMs) / 1000);
        return res.status(429).json({
          error: `登录尝试过多，请 ${remaining} 秒后重试`,
        });
      }

      const user = getUserByUsername(db, username ?? "");
      if (!user || user.status !== "active" || !(await verifyPassword(password ?? "", user.password_hash))) {
        const { remaining } = loginFailures.recordFailure(key);
        loginFailuresByIp.recordFailure(ipKey);
        audit(req, "login_failure", { targetType: "user", targetId: key, metadata: { reason: "bad_credentials" } });
        return res.status(401).json({
          error: remaining > 0
            ? `用户名或密码错误（还剩 ${remaining} 次尝试）`
            : "用户名或密码错误",
        });
      }

      if (role !== undefined && user.role !== role && !(role === 'teacher' && user.role === 'admin')) {
        audit(req, 'login_failure', { targetType: 'user', targetId: key, metadata: { reason: 'role_mismatch' } });
        return res.status(403).json({ error: user.role === 'admin' ? '管理员账号请从教师入口登录' : `此账号属于${{ teacher: '教师', student: '学生' }[user.role]}，请切换到对应登录入口` });
      }

      // Success: clear failures
      loginFailures.clear(key);
      loginFailuresByIp.clear(ipKey);
      deleteExpiredSessions(db);
      const token = createToken();
      const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
      createSession(db, user.id, hashToken(token, sessionSecret), expiresAt, {
        ipAddress: req.ip ?? null,
        userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null,
      });
      try {
        writeAuditLog(db, {
          actorUserId: user.id,
          actorRole: user.role,
          action: "login_success",
          targetType: "user",
          targetId: user.id,
          metadata: { username: user.username },
          ipAddress: req.ip ?? null,
        });
      } catch (error) {
        console.warn(`[AUDIT] write failed for login_success: ${error.message}`);
      }
      res.setHeader("Set-Cookie", serializeCookie(COOKIE_NAME, token, { expires: expiresAt }));
      res.json({ user: sanitizeUser(user) });
    } catch (error) { next(error); }
  });

  app.post("/api/auth/logout", requireAuth, (req, res) => {
    if (req.sessionTokenHash) deleteSession(db, req.sessionTokenHash);
    res.setHeader("Set-Cookie", serializeCookie(COOKIE_NAME, "", { maxAge: 0 }));
    res.json({ ok: true });
  });

  app.post('/api/auth/demo-login', async (req, res, next) => {
    try {
      if (!isDemoLoginEnabled(options)) return res.status(403).json({ error: '当前环境未开放演示登录，请使用正式账号' });
      const role = req.body?.role;
      if (!['student', 'teacher'].includes(role)) return res.status(400).json({ error: '请选择学生演示或教师演示' });
      const accounts = await ensureDemoAccounts(db);
      const user = accounts[role];
      const token = createToken();
      const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
      deleteExpiredSessions(db);
      createSession(db, user.id, hashToken(token, sessionSecret), expiresAt, { ipAddress: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) || null });
      audit(req, 'login_success', { targetType: 'user', targetId: user.id, metadata: { demo: true, role } });
      res.setHeader('Set-Cookie', serializeCookie(COOKIE_NAME, token, { expires: expiresAt }));
      res.json({ user: sanitizeUser(user), demo: true });
    } catch (error) { next(error); }
  });

  app.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({ user: sanitizeUser(req.user) });
  });

  app.post("/api/auth/change-password", requireAuth, async (req, res, next) => {
    try {
      const { currentPassword, nextPassword } = req.body ?? {};
      const pw = String(nextPassword ?? "");
      if (!pw) return res.status(400).json({ error: "新密码不能为空" });
      if (pw.length < 8) return res.status(400).json({ error: "新密码至少 8 位" });
      if (!/[A-Z]/.test(pw) && !/[a-z]/.test(pw)) return res.status(400).json({ error: "密码需包含字母" });
      // 连字符是随机初始口令（Zcyl-xxxx）的一部分，必须算作特殊字符，
      // 否则「把初始口令原样再设一遍」会先被字符规则拦下，而不是提示与当前密码相同。
      if (!/[0-9!@#$%^&*_.-]/.test(pw)) return res.status(400).json({ error: "密码需包含数字或特殊字符" });
      const user = getUserById(db, req.user.id);
      if (!(await verifyPassword(currentPassword ?? "", user.password_hash))) return res.status(400).json({ error: "当前密码不正确" });
      if (pw === String(currentPassword ?? "")) return res.status(400).json({ error: "新密码不能与当前密码相同" });
      if (pw === String(user.username)) return res.status(400).json({ error: "新密码不能使用学号" });
      if (req.body?.confirmPassword !== undefined && pw !== String(req.body.confirmPassword)) return res.status(400).json({ error: "两次输入的新密码不一致" });
      updateUserPassword(db, req.user.id, await hashPassword(nextPassword));
      // 口令变更后立即踢掉其他设备：否则泄露的旧会话在 7 天有效期内依然可用。
      const revokedSessions = revokeOtherSessions(db, req.user.id, req.sessionTokenHash ?? null);
      updateUserProfile(db, req.user.id, {
        profile: { mustChangePassword: false, passwordChangedAt: new Date().toISOString() },
      });
      audit(req, "change_password", { targetType: "user", targetId: req.user.id, metadata: { revokedSessions } });
      res.json({ ok: true, revokedSessions });
    } catch (error) { next(error); }
  });

  app.put('/api/auth/settings', requireAuth, async (req, res, next) => {
    try {
      const settings = validateAccountSettings(req.body, req.user.role, { username: req.user.username });
      if (!settings.ok) return res.status(400).json({ error: settings.error });
      const avatarCheck = await validateAvatarImage(settings.avatar);
      if (!avatarCheck.ok) return res.status(400).json({ error: avatarCheck.error });
      const original = getUserById(db, req.user.id);
      if (maskStudentNames && req.user.role === 'student' && settings.displayName === maskStudentName(original.display_name)) {
        settings.displayName = original.display_name;
      }
      let passwordHash = null;
      if (settings.changePassword) {
        if (!(await verifyPassword(settings.currentPassword, original.password_hash))) return res.status(400).json({ error: '当前密码不正确，资料和密码均未保存' });
        passwordHash = await hashPassword(settings.nextPassword);
      }
      const saved = db.transaction(() => {
        if (settings.changePassword && getUserById(db, req.user.id).password_hash !== original.password_hash) throw Object.assign(new Error('密码已在其他操作中更新，请重新输入当前密码'), { status: 409 });
        const profile = { ...(settings.mode !== undefined ? { mode: settings.mode } : {}), ...(settings.avatar !== undefined ? { avatar: settings.avatar } : {}), ...(settings.changePassword ? { mustChangePassword: false, passwordChangedAt: new Date().toISOString() } : {}) };
        if (passwordHash) updateUserPassword(db, req.user.id, passwordHash);
        const user = updateUserProfile(db, req.user.id, { displayName: settings.displayName, profile });
        const revokedSessions = passwordHash ? revokeOtherSessions(db, req.user.id, req.sessionTokenHash ?? null) : 0;
        return { user, revokedSessions };
      })();
      if (settings.changePassword) audit(req, 'change_password', { targetType: 'user', targetId: req.user.id, metadata: { revokedSessions: saved.revokedSessions } });
      res.json({ user: sanitizeUser(saved.user), passwordChanged: settings.changePassword, revokedSessions: saved.revokedSessions });
    } catch (error) { next(error); }
  });

  app.post("/api/classes", requireRole("teacher"), (req, res) => {
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ error: "班级名称不能为空" });
    res.status(201).json({ class: createClass(db, req.user.id, name) });
  });

  app.get("/api/teacher/classes", requireRole("teacher"), (req, res) => {
    res.json({ classes: listTeacherClasses(db, req.user.id) });
  });

  app.post("/api/teacher/classes/:id/import-students", requireRole("teacher"), async (req, res, next) => {
    try {
      if (isReadOnlyUser(req.user)) return res.status(403).json({ error: '只读演示账号不能导入学生，请使用正式教师账号' });
      const classId = Number(req.params.id);
      if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
      const csvText = typeof req.body === "string" ? req.body : String(req.body?.csv ?? "");
      const rows = parseStudentCsv(csvText);
      const passwordHashCache = new Map();
      const generatedPasswords = new Map();
      const report = { imported: 0, updated: 0, skipped: 0, errors: [], credentials: [] };
      for (const row of rows) {
        if (row.username && row.displayName && !getUserByUsername(db, row.username)) {
          // 每个新账号使用一次性随机口令（除非 CSV 显式指定），并回传给教师用于发放。
          const password = row.password || generateInitialPassword();
          passwordHashCache.set(row.username, await hashPassword(password));
          generatedPasswords.set(row.username, password);
        }
      }

      const importTx = db.transaction(() => {
        for (const row of rows) {
          if (!row.username || !row.displayName) {
            report.skipped += 1;
            report.errors.push({ line: row.line, message: "缺少学号或姓名" });
            continue;
          }
          let user = getUserByUsername(db, row.username);
          if (user && user.role !== "student") {
            report.skipped += 1;
            report.errors.push({ line: row.line, message: "账号已被教师占用" });
            continue;
          }
          const nameCheck = normalizeDisplayName(row.displayName);
          if (!nameCheck.ok) {
            report.skipped += 1;
            report.errors.push({ line: row.line, message: nameCheck.error });
            continue;
          }
          if (user) {
            // 同一名学生可能同时修多位教师的课，因此允许把已存在的学生加入本班。
            // 但不能借导入改写他班学生已有的资料，也不能复活被禁用的账号——
            // 这两点曾是“教师接管他人账号”的越权原语。
            const alreadyMember = db.prepare("SELECT 1 FROM class_members WHERE class_id = ? AND student_id = ?").get(classId, user.id);
            if (alreadyMember) {
              // 已在本班：允许修正花名册上的姓名，状态字段一律不动。
              db.prepare("UPDATE users SET display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(nameCheck.value, user.id);
            }
            report.updated += 1;
          } else {
            user = createUser(db, {
              username: row.username,
              displayName: nameCheck.value,
              role: "student",
              passwordHash: passwordHashCache.get(row.username),
              profile: {
                goal: "完成计算机概述到运算器关卡",
                mode: "强引导模式",
                // 导入账号一律要求首次登录改密：即使名册给了初始密码（通常是学号），
                // 也属于他人可知的公开信息，必须先改成学生自己的密码。
                // 头像按学号确定性地从卡通池分配，保证不同学生可区分。
                mustChangePassword: true,
                avatar: randomDefaultAvatar(row.username),
                initialPasswordIsStudentNo: Boolean(row.password) && String(row.password) === String(row.username),
                initialPasswordSource: row.password ? "roster" : "generated",
              },
            });
            report.imported += 1;
            report.credentials.push({ username: row.username, displayName: nameCheck.value, password: generatedPasswords.get(row.username) });
          }
          addStudentToClass(db, classId, user.id);
        }
      });
      importTx();
      audit(req, "import_students", { targetType: "class", targetId: classId, metadata: { imported: report.imported, updated: report.updated, skipped: report.skipped } });
      res.json(report);
    } catch (error) { next(error); }
  });

  app.get('/api/teacher/assistant-reports/:id', requireRole('teacher'), (req,res,next) => {
    try {res.setHeader('Cache-Control','no-store');res.json(readAssistantReport(db,req.user.id,Number(req.params.id)));}
    catch(error) {if(error.statusCode)return res.status(error.statusCode).json({error:error.message});next(error);}
  });

  app.get("/api/teacher/classes/:id/overview", requireRole("teacher"), (req, res) => {
    const classId = Number(req.params.id);
    if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
    res.json(getClassOverview(db, classId));
  });

  app.post("/api/teacher/classes/:id/assistant-report", requireRole("teacher"), async (req, res, next) => {
    try {
      const classId = Number(req.params.id);
      if (!teacherOwnsClass(db, req.user.id, classId)) {
        return res.status(404).json({ error: "\u73ed\u7ea7\u4e0d\u5b58\u5728" });
      }
      const report = await assistantReportGenerator(
        db,
        req.user.id,
        classId,
        assistantOptions,
      );
      audit(req, "ai_report", { targetType: "class", targetId: classId, metadata: { source: report?.source ?? "unknown" } });
      res.setHeader('Cache-Control','no-store');
      res.json(saveAssistantReport(db, req.user.id, classId, report));
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  });

  app.get("/api/teacher/classes/:id/students/:studentId", requireRole("teacher"), (req, res) => {
    const classId = Number(req.params.id);
    if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
    // 只读浏览：属主与“被授权查看该班”的协作者（只读演示教师）都能读，口径与班级概览一致。
    const detail = getTeacherStudentDetail(db, req.user.id, Number(req.params.studentId), classId, { allowSharedAccess: true });
    if (!detail || Number(detail.classId) !== classId) return res.status(404).json({ error: "学生不存在" });
    res.json({ student: {...detail,shopServiceRecords:serviceRecords(db,detail.id)} });
  });

  app.get("/api/teacher/classes/:id/export.csv", requireRole("teacher"), (req, res) => {
    const classId = Number(req.params.id);
    if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
    const overview = getClassOverview(db, classId);
    audit(req, "export_csv", { targetType: "class", targetId: classId });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename=class-${classId}-scores.csv`);
    res.send(renderScoresCsv(
      overview.students.map(student => ({ ...student, displayName: res.locals.presentStudentName(student.displayName) })),
      LEARNING_ITEMS,
      buildCourseLabExportData(db, classId),
    ));
  });

  app.get("/api/teacher/classes/:id/archive.zip", requireRole("teacher"), (req, res, next) => {
    try {
      const classId = Number(req.params.id);
      if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
      const overview = getClassOverview(db, classId);
      const klass = db.prepare("SELECT id, name FROM classes WHERE id = ?").get(classId);
      const zip = buildClassArchive({
        db,
        classId,
        className: klass?.name ?? `class-${classId}`,
        students: overview.students,
        summary: overview.summary,
      });
      audit(req, "export_archive", { targetType: "class", targetId: classId, metadata: { bytes: zip.length } });
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename=${encodeURIComponent(archiveFileName(klass?.name, classId))}`);
      res.setHeader("Content-Length", zip.length);
      res.send(zip);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/teacher/audit-logs", requireRole("teacher"), (req, res) => {
    if (isReadOnlyUser(req.user)) return res.status(403).json({ error: '只读演示账号不能查看整个平台的审计记录' });
    const { action, from, to, page, pageSize } = req.query;
    res.json(listAuditLogs(db, { action, from, to, page, pageSize }));
  });

  app.get("/api/teacher/sessions", requireAuth, (req, res) => {
    res.json({ sessions: listUserSessions(db, req.user.id) });
  });

  app.delete("/api/teacher/sessions/:id", requireAuth, (req, res) => {
    const sessionId = Number(req.params.id);
    if (req.sessionId === sessionId) {
      return res.status(400).json({ error: "不能下线当前登录的会话，请使用退出登录" });
    }
    const deleted = deleteUserSession(db, req.user.id, sessionId);
    if (!deleted) return res.status(404).json({ error: "会话不存在" });
    audit(req, "revoke_session", { targetType: "session", targetId: sessionId, metadata: { logout: true } });
    res.json({ ok: true });
  });

  app.put("/api/teacher/classes/:id/skip-locked", requireRole("teacher"), (req, res) => {
    const classId = Number(req.params.id);
    if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
    const allow = req.body?.allow === true || req.body?.allow === 1;
    const updated = setClassAllowSkipLocked(db, classId, allow);
    audit(req, "update_skip_locked", { targetType: "class", targetId: classId, metadata: { allowSkipLocked: allow } });
    res.json({ classId, allowSkipLocked: updated?.allowSkipLocked === 1 });
  });

  app.post("/api/teacher/students/:studentId/reset-password", requireRole("teacher"), async (req, res, next) => {
    try {
      const studentId = Number(req.params.studentId);
      const requested = typeof req.body?.password === "string" ? req.body.password.trim() : "";
      // 未指定时生成一次性随机口令，避免全平台共用同一个可预测的默认口令。
      const nextPassword = requested || generateInitialPassword();
      const targetBefore = getUserById(db, studentId);
      const ok = await resetStudentPassword(db, req.user.id, studentId, await hashPassword(nextPassword));
      if (!ok) return res.status(404).json({ error: "学生不存在" });
      updateUserProfile(db, studentId, { profile: {
        mustChangePassword: true,
        initialPasswordIsStudentNo: Boolean(targetBefore) && nextPassword === String(targetBefore.username),
        initialPasswordSource: "teacher_reset",
      } });
      audit(req, "reset_password", { targetType: "user", targetId: studentId });
      res.json({ ok: true, password: nextPassword });
    } catch (error) { next(error); }
  });

  app.post("/api/teacher/classes/:id/archive", requireRole("teacher"), (req, res) => {
    const classId = Number(req.params.id);
    if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
    archiveClass(db, classId);
    audit(req, "archive_class", { targetType: "class", targetId: classId, metadata: { archived: true } });
    res.json({ ok: true });
  });

  app.post("/api/teacher/classes/:id/unarchive", requireRole("teacher"), (req, res) => {
    const classId = Number(req.params.id);
    if (!teacherOwnsClass(db, req.user.id, classId)) return res.status(404).json({ error: "班级不存在" });
    unarchiveClass(db, classId);
    audit(req, "archive_class", { targetType: "class", targetId: classId, metadata: { archived: false } });
    res.json({ ok: true });
  });

  app.post("/api/teacher/students/:studentId/disable", requireRole("teacher"), (req, res, next) => {
    try {
      const detail = getTeacherStudentDetail(db, req.user.id, Number(req.params.studentId));
      if (!detail) return res.status(404).json({ error: "学生不存在" });
      disableStudent(db, Number(req.params.studentId));
      audit(req, "disable_student", { targetType: "user", targetId: req.params.studentId, metadata: { disabled: true } });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  app.post("/api/teacher/students/:studentId/enable", requireRole("teacher"), (req, res, next) => {
    try {
      const detail = getTeacherStudentDetail(db, req.user.id, Number(req.params.studentId));
      if (!detail) return res.status(404).json({ error: "学生不存在" });
      enableStudent(db, Number(req.params.studentId));
      audit(req, "enable_student", { targetType: "user", targetId: req.params.studentId, metadata: { disabled: false } });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  app.post("/api/teacher/students/:studentId/transfer", requireRole("teacher"), (req, res, next) => {
    try {
      const fromId = Number(req.body.fromClassId);
      const toId = Number(req.body.toClassId);
      if (!fromId || !toId) return res.status(400).json({ error: "缺少班级ID" });
      if (!teacherOwnsClass(db, req.user.id, fromId) || !teacherOwnsClass(db, req.user.id, toId)) {
        return res.status(404).json({ error: "班级不存在" });
      }
      if (!transferStudent(db, Number(req.params.studentId), fromId, toId)) {
        return res.status(404).json({ error: "学生不存在或不在该班级" });
      }
      audit(req, "transfer_student", { targetType: "user", targetId: req.params.studentId, metadata: { transfer: { from: fromId, to: toId } } });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  app.get("/api/student/progress", requireRole("student"), (req, res) => {
    const progress = getStudentProgress(db, req.user.id);
    const allowSkip = db.prepare(`
      SELECT c.allow_skip_locked AS allowSkip
      FROM class_members cm
      JOIN classes c ON c.id = cm.class_id
      WHERE cm.student_id = ? AND c.status = 'active' AND c.allow_skip_locked = 1
      LIMIT 1
    `).get(req.user.id)?.allowSkip === 1;
    res.json({ progress, summary: summarizeLearning(LEARNING_ITEMS, progress), user: sanitizeUser(req.user), allowSkipLocked: allowSkip });
  });

  for(const role of ['student','teacher']) {
  app.post(`/api/${role}/lab-assistant`, requireRole(role), async (req, res, next) => {
    try {
      const { challengeId, connections, inputState, feedback, realtimeDiagnostics } = req.body ?? {};
      if (typeof challengeId !== "string" || !challengeId.trim()) {
        return res.status(400).json({ error: "缺少关卡标识" });
      }
      const report = await labAssistantGenerator({
        challengeId,
        connections: Array.isArray(connections) ? connections : [],
        inputState: typeof inputState === "object" && inputState ? inputState : {},
        feedback: feedback && typeof feedback === "object" ? feedback : null,
        realtimeDiagnostics: realtimeDiagnostics && typeof realtimeDiagnostics === "object" ? realtimeDiagnostics : null,
      });
      if (role === 'student') saveAiConversation(db, {
        studentId:req.user.id, kind:'lab_hint',
        question:`请求讲解实验：${challengeId}`,
        answer:{ source:report.source, hint:report.hint },
        context:{ chapterId: CHALLENGES.find(item => item.id === challengeId)?.chapterId },
      });
      audit(req, "ai_lab_hint", { targetType: "challenge", targetId: challengeId, metadata: { source: report.source } });
      res.json(report);
    } catch (error) {
      next(error);
    }
  });
  }

  app.post("/api/student/attempts", requireRole("student"), (req, res, next) => {
    try {
      if (courseLabOf(req.body?.challengeId)) {
        return res.status(400).json({ error: "讲义实验请从工作台提交并生成报告。" });
      }
      // Classroom session: delegate to service
      if (req.body?.clientSubmissionId) {
        const result = sessionService.submitAttempt({ studentId: req.user.id, payload: req.body });
        if (result.session === null) {
          // No active classroom session — fall through to ordinary practice
        } else if (result.duplicateResult) {
          return res.status(200).json({ progress: getStudentProgress(db, req.user.id), summary: summarizeLearning(LEARNING_ITEMS, getStudentProgress(db, req.user.id)), duplicateResult: result.duplicateResult, classroomSession: result.studentState });
        } else {
          return res.status(201).json({ progress: result.progress, summary: result.summary, classroomSession: result.studentState });
        }
      }
      // Ordinary practice
      const currentProgress = getStudentProgress(db, req.user.id);
      // 跳关开关：学生所属任一班级开启则允许提交任意关卡
      const allowSkip = db.prepare(`
        SELECT c.allow_skip_locked AS allowSkip
        FROM class_members cm
        JOIN classes c ON c.id = cm.class_id
        WHERE cm.student_id = ? AND c.status = 'active' AND c.allow_skip_locked = 1
        LIMIT 1
      `).get(req.user.id)?.allowSkip === 1;
      const normalized = normalizeStudentAttemptPayload(req.body ?? {}, SUBMITTABLE_ITEMS, currentProgress, Boolean(allowSkip));
      if (!normalized.ok) return res.status(normalized.status).json({ error: normalized.error });
      const progress = recordStudentAttempt(db, req.user.id, normalized.challengeId, normalized.result);
      res.status(201).json({ progress, summary: summarizeLearning(LEARNING_ITEMS, progress) });
    } catch (error) { next(error); }
  });

  app.get("/api/student/notes", requireRole("student"), (req, res) => {
    res.json({
      notes: listNotes(db, req.user.id, {
        query: req.query.query,
        tag: req.query.tag,
        challengeId: req.query.challengeId,
      }),
    });
  });

  app.get("/api/student/mistakes", requireRole("student"), (req, res) => {
    res.json(buildUnifiedMistakeBook(db, req.user.id));
  });

  // 学习日历：按天聚合关卡尝试与课堂演示练习（学习记录页日历视图用）
  // created_at 以 UTC 存储，按 'localtime' 归日，避免早上 8 点前的活动被算到前一天。
  app.get("/api/student/activity", requireRole("student"), (req, res) => {
    res.set('Cache-Control','no-store');res.json(learningActivity(db,req.user.id));
  });

  // 课堂演示页练习成绩（独立静态页，成绩独立存储，不与关卡提交互冒充）
  app.post("/api/student/demo-attempts", requireRole("student"), (req, res, next) => {
    try {
      const normalized = normalizeDemoAttemptPayload(req.body ?? {});
      if (!normalized.ok) return res.status(normalized.status).json({ error: normalized.error });
      if (req.body.accountId !== undefined && req.body.accountId !== req.user.id) return res.status(403).json({error:'登录账号已变化，请重新打开演示'});
      const created = recordDemoAttempt(db, req.user.id, normalized.demoId, normalized.result, normalized.clientSubmissionId);
      if (!created) return res.json({ demos: summarizeDemoAttempts(db, req.user.id) });
      writeAuditLog(db, {
        actorUserId: req.user.id,
        actorRole: "student",
        action: "demo-attempt",
        targetType: "demo",
        targetId: normalized.demoId,
        metadata: { score: normalized.result.score, total: normalized.result.total, correct: normalized.result.correct },
        ipAddress: req.ip,
      });
      res.status(201).json({ demos: summarizeDemoAttempts(db, req.user.id) });
    } catch (error) { next(error); }
  });

  app.get("/api/student/demo-attempts", requireRole("student"), (req, res) => {
    const demos = summarizeDemoAttempts(db, req.user.id).map((item) => ({
      ...item,
      title: demoTitleOf(item.demoId),
    }));
    res.set('Cache-Control','no-store');res.json({ demos, events:listDemoAttempts(db,req.user.id) });
  });

  app.get("/api/student/report.md", requireRole("student"), (req, res) => {
    const progress = getStudentProgress(db, req.user.id);
    const demoAttempts = summarizeDemoAttempts(db, req.user.id).map((item) => ({
      ...item,
      title: demoTitleOf(item.demoId),
    }));
    const markdown = buildStudentMarkdownReport({
      user: { ...sanitizeUser(req.user), displayName: res.locals.presentStudentName(req.user.display_name) },
      progress,
      summary: summarizeLearning(LEARNING_ITEMS, progress),
      notes: listNotes(db, req.user.id),
      demoAttempts,
      shopServiceRecords:serviceRecords(db,req.user.id),
    });
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename=${req.user.username}-experiment-report.md`);
    res.send(markdown);
  });

  app.post("/api/student/notes", requireRole("student"), (req, res) => {
    const content = String(req.body?.content ?? "").trim();
    if (!content) return res.status(400).json({ error: "笔记内容不能为空" });
    const note = createNote(db, req.user.id, {
      title: String(req.body?.title ?? "实验复盘"),
      content,
      tag: String(req.body?.tag ?? "课堂笔记"),
      challengeId: req.body?.challengeId,
    });
    res.status(201).json({ note });
  });

  app.put("/api/student/notes/:noteId", requireRole("student"), (req, res) => {
    if (req.body?.content !== undefined && !String(req.body.content).trim()) return res.status(400).json({ error: "笔记内容不能为空" });
    const note = updateNote(db, req.user.id, Number(req.params.noteId), {
      title: req.body?.title,
      content: req.body?.content,
      tag: req.body?.tag,
      challengeId: req.body?.challengeId,
    });
    if (!note) return res.status(404).json({ error: "笔记不存在" });
    res.json({ note });
  });

  app.delete("/api/student/notes/:noteId", requireRole("student"), (req, res) => {
    if (!deleteNote(db, req.user.id, Number(req.params.noteId))) return res.status(404).json({ error: "笔记不存在" });
    res.json({ ok: true });
  });

  app.put("/api/student/profile", requireRole("student"), (req, res) => {
    const { displayName, goal, mode } = req.body ?? {};
    let nextDisplayName = displayName;
    if (displayName !== undefined) {
      const nameCheck = normalizeDisplayName(displayName);
      if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });
      nextDisplayName = nameCheck.value;
      if (maskStudentNames && nextDisplayName === maskStudentName(req.user.display_name)) nextDisplayName = req.user.display_name;
    }
    const user = updateUserProfile(db, req.user.id, { displayName: nextDisplayName, profile: { goal, mode } });
    res.json({ user: sanitizeUser(user) });
  });

  // 备份：生成整库快照供下载。
  // 必须重新输入本人口令——快照包含全部口令散列与会话摘要，不能让一个被盗的会话
  // cookie 直接拖走整库。GET 版本已移除，避免绕过这道确认。
  app.post("/api/admin/backup", requireRole("teacher"), async (req, res, next) => {
    if (isReadOnlyUser(req.user)) return res.status(403).json({ error: '只读演示账号不能下载整库备份' });
    let tempDirectory = null;
    const cleanup = () => {
      if (!tempDirectory) return;
      fs.rmSync(tempDirectory, { recursive: true, force: true });
      tempDirectory = null;
    };
    try {
      const account = getUserById(db, req.user.id);
      const confirmed = await verifyPassword(String(req.body?.password ?? ""), account?.password_hash ?? "");
      if (!confirmed) {
        audit(req, "backup_denied", { metadata: { reason: "bad_password" } });
        return res.status(403).json({ error: "口令不正确，无法下载整库备份" });
      }
      const dbPath = req.app.locals.dbPath;
      if (!dbPath || dbPath === ":memory:") {
        return res.status(400).json({ error: "内存数据库不支持备份" });
      }
      if (!fs.existsSync(dbPath)) {
        return res.status(404).json({ error: "数据库文件不存在" });
      }

      tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "zcyl-backup-"));
      const snapshotPath = path.join(tempDirectory, "classroom.sqlite");
      db.prepare("VACUUM INTO ?").run(snapshotPath);

      const stat = fs.statSync(snapshotPath);
      const filename = `classroom-backup-${new Date().toISOString().slice(0, 10)}.sqlite`;
      audit(req, "backup_download", { metadata: { bytes: stat.size, filename } });
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
      res.setHeader("Content-Length", stat.size);
      res.once("finish", cleanup);
      res.once("close", cleanup);
      const stream = fs.createReadStream(snapshotPath);
      stream.once("error", (error) => {
        cleanup();
        next(error);
      });
      stream.pipe(res);
    } catch (error) {
      cleanup();
      next(error);
    }
  });

  app.get("/api/admin/db-info", requireRole("teacher"), (req, res) => {
    if (isReadOnlyUser(req.user)) return res.status(403).json({ error: '只读演示账号不能查看平台数据库信息' });
    const dbPath = req.app.locals.dbPath ?? ":memory:";
    const isMemory = !dbPath || dbPath === ":memory:";
    const size = isMemory ? 0 : (fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0);
    res.json({
      path: isMemory ? ":memory:" : path.resolve(dbPath),
      sizeBytes: size,
      sizeMB: Math.round(size / 1024 / 1024 * 100) / 100,
    });
  });

  if (options.serveStatic !== false) {
    const distDir = options.distDir ?? path.resolve(__dirname, "../dist");
    app.use(hostedDemoMiddleware);
    app.use(staticAssets(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(distDir, "index.html")); });
  }

  app.use((error, _req, res, _next) => {
    if (error?.status && !error?.code) {
      return res.status(error.status).json({ error: { code: "ERROR", message: error.message } });
    }
    if (error?.code && error?.status) {
      return res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable === true,
          ...(typeof error.stageId==='string'?{stageId:error.stageId}:{}),
          ...(Number.isInteger(error.stageIndex)?{stageIndex:error.stageIndex}:{}),
        },
      });
    }
    if (process.env.NODE_ENV !== "test") console.error(error);
    res.status(500).json({ error: "服务器内部错误" });
  });

  return app;
}

function loadSession(db, sessionSecret = process.env.SESSION_SECRET || "development-session-secret") {
  return (req, _res, next) => {
    const cookies = parseCookies(req.headers.cookie ?? "");
    const token = cookies[COOKIE_NAME];
    if (token) {
      const tokenHash = hashToken(token, sessionSecret);
      const user = getSessionUser(db, tokenHash);
      if (user) {
        req.user = user;
        req.sessionTokenHash = tokenHash;
        req.sessionId = db.prepare("SELECT id FROM sessions WHERE token_hash = ?").get(tokenHash)?.id ?? null;
      }
    }
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "请先登录" });
  next();
}

function requireRole(role) {
  const roles = Array.isArray(role) ? role : [role];
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "请先登录" });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: "权限不足" });
    next();
  };
}

const MAX_IMPORT_ROWS = 1000;
const MAX_FIELD_LENGTH = 64;

/** 解析一行 CSV（支持带引号字段与引号内转义）。返回字段数组。 */
function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

function csvImportError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

export function parseStudentCsv(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, ""); // 剥 BOM
  const rawLines = source.split(/\r?\n/);
  const rows = [];
  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index].trim();
    if (!raw) continue;
    if (/^username\s*,/i.test(raw) || /^学号\s*,/.test(raw)) continue;
    const [username, displayName, password] = parseCsvLine(raw);
    if (!username) {
      // 空学号行：跳过（事务内计入 skipped 与 report.errors）
      rows.push({ line: index + 1, username: "", displayName, password });
      continue;
    }
    if (username.length > MAX_FIELD_LENGTH || (displayName ?? "").length > MAX_FIELD_LENGTH || (password ?? "").length > MAX_FIELD_LENGTH) {
      throw csvImportError(`第 ${index + 1} 行字段超过 ${MAX_FIELD_LENGTH} 字符上限`);
    }
    rows.push({ line: index + 1, username, displayName, password });
    if (rows.length > MAX_IMPORT_ROWS) {
      throw csvImportError(`导入行数超过上限（${MAX_IMPORT_ROWS} 行）`);
    }
  }
  return rows;
}

/** 校验并规范化显示名：限制长度与字符集，避免公式前缀与控制字符进入导出文件与 AI 载荷。 */
function normalizeDisplayName(input) {
  const value = String(input ?? "").trim();
  if (!value) return { ok: false, error: "姓名不能为空" };
  if (value.length > MAX_FIELD_LENGTH) return { ok: false, error: `姓名不能超过 ${MAX_FIELD_LENGTH} 个字符` };
  if (/[\r\n\t\u0000-\u001f]/.test(value)) return { ok: false, error: "姓名不能包含控制字符" };
  if (/^[=+\-@]/.test(value)) return { ok: false, error: "姓名不能以 = + - @ 开头" };
  return { ok: true, value };
}

/** 生成一次性初始口令（导入/重置用），避免全平台共用可预测的默认口令。 */
export function generateInitialPassword() {
  return `Zcyl-${crypto.randomBytes(6).toString("base64url")}`;
}

function parseCookies(header) {
  return String(header || "").split(";").reduce((cookies, part) => {
    const index = part.indexOf("=");
    if (index === -1) return cookies;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        // 畸形百分号编码（如 "zcyl_session=%"）不应让整个请求 500：
        // 忽略该 cookie，按未登录处理。
      }
    }
    return cookies;
  }, {});
}

function serializeCookie(name, value, options = {}) {
  const segments = [name + "=" + encodeURIComponent(value), "Path=/", "HttpOnly", "SameSite=Lax"];
  // 显式解析布尔值：COOKIE_SECURE=0 / false 不应被当成“开启”。
  // 不要在生产模式强制 Secure：教室常见的 http://<局域网IP> 部署会因此无法写入 cookie。
  const secureFlag = ["1", "true", "yes", "on"].includes(String(process.env.COOKIE_SECURE ?? "").toLowerCase());
  if (secureFlag) segments.push("Secure");
  if (options.expires) segments.push("Expires=" + options.expires.toUTCString());
  if (options.maxAge !== undefined) segments.push("Max-Age=" + options.maxAge);
  return segments.join("; " );
}



