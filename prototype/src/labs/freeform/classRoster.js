/**
 * A23 · 班级名单与配置的判定纯函数（不改服务端导入与权限实现）。
 *
 * 覆盖验收口径：重复学号逐行反馈、空班不建档、多班并存、归档后只读、
 * 切班时清空上一班的选择与详情、姓名保护（导出与展示都走脱敏）。
 */
import { maskStudentName } from "../../../server/studentNamePrivacy.js";

export const CLASS_STATES = Object.freeze({ active: "active", archived: "archived" });

/** 校验一份名单：逐行给出可读反馈，不因单行失败而丢弃其它行。 */
export function validateRosterRows(rows = []) {
  const seen = new Map();
  const results = rows.map((row, index) => {
    const username = String(row?.username ?? "").trim();
    const displayName = String(row?.displayName ?? "").trim();
    const problems = [];
    if (!/^\d{1,64}$/.test(username)) problems.push("学号须为不超过 64 位的数字");
    if (!displayName) problems.push("缺少姓名");
    if (displayName && /^[=+\-@]/.test(displayName)) problems.push("姓名不能以公式符号开头");
    if (problems.length === 0 && seen.has(username)) {
      problems.push(`学号与第 ${seen.get(username) + 1} 行重复`);
    }
    if (problems.length === 0) seen.set(username, index);
    return { row: index + 1, username, displayName, problems, ok: problems.length === 0 };
  });
  return {
    rows: results,
    accepted: results.filter(row => row.ok).length,
    rejected: results.filter(row => !row.ok).length,
    hasFailure: results.some(row => !row.ok),
  };
}

/** 空班不建档：0 名学生时不给创建入口，避免产生无法使用的空班级。 */
export function canCreateClass(students = []) {
  if (!Array.isArray(students) || students.length === 0) return { ok: false, reason: "空班不建档，请先导入学生" };
  return { ok: true, reason: "" };
}

/** 多班并存：同一学生可属于多个班，但当前操作必须显式指定班级。 */
export function resolveActiveClass(classes = [], requestedId = null) {
  const list = classes.filter(item => item && item.state !== CLASS_STATES.archived);
  if (!list.length) return { ok: false, reason: "没有可用的班级" };
  if (requestedId == null) {
    if (list.length > 1) return { ok: false, reason: `账号同时在 ${list.length} 个班级，请先指定使用哪个班` };
    return { ok: true, class: list[0] };
  }
  const found = list.find(item => String(item.id) === String(requestedId));
  if (!found) return { ok: false, reason: "指定班级不可用或已归档" };
  return { ok: true, class: found };
}

/** 归档后只读：禁止写入，但可读历史。 */
export function classWriteGate(classroom = {}) {
  if (classroom.state === CLASS_STATES.archived) return { ok: false, reason: "已归档班级只读，不能新增或修改", readable: true };
  return { ok: true, reason: "", readable: true };
}

/** 切班：清空上一班的选择、详情与草稿，避免串班。 */
export function switchClassState(previousId, nextId) {
  if (String(previousId) === String(nextId)) return { changed: false, clears: [] };
  return { changed: true, clears: ["selectedStudents", "studentDetail", "taskSelection", "draftSelection"] };
}

/** 姓名保护：展示与导出都脱敏，数据库保留真名。 */
export function protectRosterRows(rows = [], { masked = true } = {}) {
  return rows.map(row => ({ ...row, displayName: masked ? maskStudentName(row.displayName) : row.displayName }));
}

export function rosterCsv(rows = [], { masked = true } = {}) {
  const safe = protectRosterRows(rows, { masked });
  const escape = value => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [["学号", "姓名"], ...safe.map(row => [row.username, row.displayName])].map(line => line.map(escape).join(",")).join("\n");
}