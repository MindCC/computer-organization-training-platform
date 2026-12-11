import crypto from 'node:crypto';
import { hashPassword } from './auth.js';
import { addStudentToClass, createClass, createUser, getUserById, getUserByUsername, grantClassAccess, sanitizeUser, updateUserPassword, updateUserProfile } from './db.js';
import { cloneTeacherWorkspaceToDemo } from './demoDataClone.js';

/**
 * 只读演示教师的固定密码。
 *
 * 2026-10-07 用户要求：教师取消一键登录、改用账号密码登录；演示教师改成只读。
 * 一键登录时代的演示账号是随机密码（无口令可用），教师入口取消后必须有一个
 * 可用于演示的已知口令，因此这里固定下来。这不是保密凭据（它只能看、不能改），
 * 但仍应保持可预期，便于课堂投屏与验收脚本使用。
 */
export const DEMO_TEACHER_USERNAME = 'demo-teacher';
export const DEMO_TEACHER_PASSWORD = 'Demo123!';

/** 只读账号：服务端对非 GET 请求一律拒绝（见 app.js 的全局只读闸门）。 */
export function isReadOnlyUser(user) {
  if (!user) return false;
  return sanitizeUser(user).profile?.readOnly === true;
}

/**
 * 演示学生只保留一个授课班。
 *
 * 报告提交、班级进度都按「唯一授课班」定位班级（courseLabReportService 的
 * requireSubmissionClass / getStudentContext）。同一个账号同时挂在真实班、
 * 演示班和演示副本上时 submissionClass 会算成 null，学生点提交也只会看到
 * 「账号有多个授课班级」。优先保留真实教师名下的班（播种出来的“计组一班”），
 * 其余成员关系删掉；演示副本每次启动都会重新复制成员，所以这句要放在克隆之后。
 */
function keepSingleClass(db, studentId, demoTeacherId) {
  const rows = db.prepare(`SELECT c.id, c.name, c.teacher_id AS teacherId FROM class_members cm
    JOIN classes c ON c.id = cm.class_id WHERE cm.student_id = ? AND c.status = 'active' ORDER BY c.id`).all(studentId);
  if (rows.length <= 1) return rows[0] ?? null;
  const keep = rows.find((row) => row.teacherId !== demoTeacherId) ?? rows[0];
  db.prepare('DELETE FROM class_members WHERE student_id = ? AND class_id <> ?').run(studentId, keep.id);
  return keep;
}

/** The two one-click demonstration identities share one classroom. */
export async function ensureDemoAccounts(db) {
  async function dedicated(username, role, displayName, profile = {}) {
    const existing = getUserByUsername(db, username);
    if (existing) {
      if (existing.role !== role || existing.status !== 'active') {
        throw Object.assign(new Error('演示账号名称已被其他账号使用，请联系维护人员'), { status: 409 });
      }
      return existing;
    }
    const passwordHash = await hashPassword(crypto.randomBytes(32).toString('base64url'));
    const raced = getUserByUsername(db, username);
    if (raced) return dedicated(username, role, displayName, profile);
    return createUser(db, { username, role, displayName, passwordHash, profile: { demoAccount: false, readOnly: false, mode: '适中提示模式', ...profile } });
  }
  // 演示教师 = 与正式教师一样可读可写可编辑的账号；启动时把正式教师数据复制为独立副本。
  const teacherExisted = Boolean(getUserByUsername(db, DEMO_TEACHER_USERNAME));
  const teacher = await dedicated(DEMO_TEACHER_USERNAME, 'teacher', '演示教师', { readOnly: false, demoAccount: false });
  // 历史只读账号全部自愈为可写；密码只在首次创建或显式 FORCE_REFRESH_DEMO=1 时重设。
  updateUserProfile(db, teacher.id, {
    displayName: teacher.display_name,
    profile: { ...sanitizeUser(teacher).profile, demoAccount: undefined, readOnly: undefined },
  });
  if (!teacherExisted || process.env.FORCE_REFRESH_DEMO === '1') {
    updateUserPassword(db, teacher.id, await hashPassword(DEMO_TEACHER_PASSWORD));
  }
  const legacy = getUserByUsername(db, 'demo2026001');
  const isLegacyDemo = legacy?.role === 'student' && legacy.status === 'active' && legacy.display_name === '演示学生1' && sanitizeUser(legacy).profile?.seeded === true;
  const student = isLegacyDemo ? legacy : await dedicated('demo-student', 'student', '演示学生');
  // 演示学生必须是**可操作**的：只读闸门会让「接受任务 / 提交练习 / 交作业」全部 403，
  // 演示课上就点不动任何东西。只读保护只保留给演示教师（它看到的是真实教师的班级数据）。
  // 这里同时清掉 demoAccount（闸门依据）与 readOnly（语义标记），并对历史账号自愈。
  {
    const studentProfile = sanitizeUser(student).profile ?? {};
    if (studentProfile.demoAccount !== undefined || studentProfile.readOnly !== undefined) {
      updateUserProfile(db, student.id, {
        displayName: student.display_name,
        profile: { ...studentProfile, demoAccount: undefined, readOnly: undefined },
      });
    }
  }
  const className = '计算机组成原理1班';
  let classroom = db.prepare('SELECT * FROM classes WHERE teacher_id = ? AND name = ?').get(teacher.id, className);
  if (!classroom) {
    classroom = db.prepare('SELECT * FROM classes WHERE teacher_id = ? AND name = ?').get(teacher.id, '芯游记 · 演示教学班');
    if (classroom) {
      db.prepare('UPDATE classes SET name = ? WHERE id = ?').run(className, classroom.id);
      classroom = { ...classroom, name: className };
    } else {
      classroom = createClass(db, teacher.id, className);
    }
  }
  // 演示账号只显示自己名下的演示副本，不再同时显示主账号原班，避免「原班 + 副本」重复感。
  // 主账号原班与其学情数据完全不动；这里只清理对演示账号的原班授权。
  db.prepare('DELETE FROM class_teacher_access WHERE teacher_id = ? AND class_id IN (SELECT id FROM classes WHERE teacher_id <> ?)').run(teacher.id, teacher.id);
  // 反向授权保留：正式教师仍可查看演示教师名下的演示班与既往演示学情。
  const formalTeachers = db.prepare("SELECT id FROM users WHERE role = 'teacher' AND id <> ? AND status = 'active'").all(teacher.id);
  // 必须遍历全部演示班而不是只处理 classroom：新增的演示班（如「计算机组成原理2班」）
  // 也要在服务启动时自动获得同一组授权。
  const demoClasses = db.prepare('SELECT id FROM classes WHERE teacher_id = ?').all(teacher.id);
  for (const owner of formalTeachers) {
    for (const row of demoClasses) grantClassAccess(db, row.id, owner.id);
  }
  // Only remove classmates from the retired synthetic seed. Keep intentionally
  // provisioned student accounts in this shared teaching class across logins.
  const members = db.prepare(`SELECT u.id, u.username, u.display_name, u.profile_json
    FROM class_members cm JOIN users u ON u.id = cm.student_id
    WHERE cm.class_id = ? AND u.id <> ?`).all(classroom.id, student.id);
  for (const member of members) {
    const match = /^demo2026(\d{3})$/.exec(member.username);
    const index = match ? Number(match[1]) : 0;
    if (index >= 1 && index <= 40 && member.display_name === `演示学生${index}`
      && sanitizeUser(member).profile?.seeded === true) {
      db.prepare('DELETE FROM class_members WHERE class_id = ? AND student_id = ?').run(classroom.id, member.id);
    }
  }
  addStudentToClass(db, classroom.id, student.id);
  // 主教师数据复制为演示教师可写副本（只新增，幂等，不改主账号源数据）。
  cloneTeacherWorkspaceToDemo(db, teacher.id);
  // 副本生成后，同样反向授权给正式教师，保证正式账号可查看演示副本。
  for (const owner of formalTeachers) {
    for (const row of db.prepare('SELECT id FROM classes WHERE teacher_id = ?').all(teacher.id)) {
      grantClassAccess(db, row.id, owner.id);
    }
  }
  // 最后收口：演示学生只留一个班。克隆会把“计组一班”的成员带进“计组一班（演示副本）”，
  // 加上播种时的真实班与演示班，同一账号会挂三个班，报告就提交不了。
  keepSingleClass(db, student.id, teacher.id);
  // 返回刷新后的身份对象，避免调用方读到更新前的只读 profile。
  return { teacher: getUserById(db, teacher.id), student: getUserById(db, student.id), classroom };
}

export function isDemoLoginEnabled(options = {}, env = process.env) {
  if (typeof options.demoLoginEnabled === 'boolean') return options.demoLoginEnabled;
  if (env.ENABLE_DEMO_LOGIN !== undefined) return ['1', 'true'].includes(env.ENABLE_DEMO_LOGIN.toLowerCase());
  return env.NODE_ENV !== 'production';
}

/**
 * 演示账号（demo-teacher / demo-student）是只读身份。
 * 数据库行（profile_json 字符串）与 sanitizeUser 结果（profile 对象）都接受。
 */
export function isDemoAccount(user) {
  if (!user) return false;
  try {
    const profile = typeof user.profile_json === 'string'
      ? JSON.parse(user.profile_json || '{}')
      : (user.profile ?? {});
    return profile?.demoAccount === true;
  } catch {
    return false;
  }
}

// 只读守卫：登录、退出与一切读取放行；其余写操作统一 403 并写审计日志。
// 这样演示环境可以安全开放浏览，真实教学数据不会被演示操作改动。
const DEMO_WRITE_ALLOWLIST = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/demo-login']);
export function createDemoReadOnlyGuard({ audit } = {}) {
  return (req, res, next) => {
    if (!isDemoAccount(req.user)) return next();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (DEMO_WRITE_ALLOWLIST.has(req.path)) return next();
    audit?.(req, 'demo_readonly_blocked', {
      targetType: 'route',
      targetId: `${req.method} ${req.path}`,
      metadata: { method: req.method },
    });
    res.status(403).json({
      error: { code: 'DEMO_READ_ONLY', message: '演示账号为只读账号，数据仅供浏览，不能修改。' },
    });
  };
}
