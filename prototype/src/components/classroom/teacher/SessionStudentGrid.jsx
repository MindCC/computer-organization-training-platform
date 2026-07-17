import { useMemo, useState } from "react";
import { CaretRight, X } from "@phosphor-icons/react";

export function SessionStudentGrid({ students = [], stages = [] }) {
  const [stageFilter, setStageFilter] = useState("all");
  const [helpFilter, setHelpFilter] = useState("all");
  const [activityFilter, setActivityFilter] = useState("all");
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const filteredStudents = useMemo(() => students.filter((student) => {
    if (stageFilter !== "all" && student.stageId !== stageFilter) return false;
    if (helpFilter === "needs_help" && student.group !== "needs_help") return false;
    if (helpFilter === "no_help" && student.group === "needs_help") return false;
    if (activityFilter === "inactive" && !student.inactive) return false;
    if (activityFilter === "active" && (student.inactive || !student.lastActivityAt)) return false;
    return true;
  }), [activityFilter, helpFilter, stageFilter, students]);
  const selectedStudent = students.find((student) => student.studentId === selectedStudentId) ?? null;

  return (
    <section className="teacher-student-queue" aria-labelledby="teacher-student-queue-title">
      <header>
        <div>
          <span className="classroom-kicker">学生队列</span>
          <h3 id="teacher-student-queue-title">课堂处理队列</h3>
        </div>
        <div className="teacher-queue-filters">
          <label><span>阶段</span><select aria-label="阶段" value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}>
            <option value="all">全部阶段</option>
            {stages.map((stage) => <option value={stage.id} key={stage.id}>{stage.title}</option>)}
          </select></label>
          <label><span>帮助状态</span><select aria-label="帮助状态" value={helpFilter} onChange={(event) => setHelpFilter(event.target.value)}>
            <option value="all">全部状态</option><option value="needs_help">只看需帮助</option><option value="no_help">无需帮助</option>
          </select></label>
          <label><span>最后活动</span><select aria-label="最后活动" value={activityFilter} onChange={(event) => setActivityFilter(event.target.value)}>
            <option value="all">全部活动</option><option value="active">最近有活动</option><option value="inactive">15 分钟无活动</option>
          </select></label>
        </div>
      </header>
      <div className="teacher-student-queue__body">
        <div className="teacher-student-queue__rows">
          <div className="teacher-student-row teacher-student-row--heading" aria-hidden="true">
            <span>学生</span><span>阶段</span><span>状态</span><span>最后活动</span><span>重复错误</span><span />
          </div>
          {filteredStudents.map((student) => (
            <button className={`teacher-student-row ${student.group}`} key={student.studentId} onClick={() => setSelectedStudentId(student.studentId)} type="button" aria-label={`查看${student.displayName}课堂详情`}>
              <strong>{student.displayName}</strong>
              <span>{student.stageTitle ?? "暂无"}</span>
              <span className="teacher-student-state">{student.stateText}</span>
              <span>{formatActivity(student.lastActivityAt)}</span>
              <span>{student.repeatedErrorCount > 0 ? student.repeatedErrorText : "无"}</span>
              <CaretRight size={18} />
            </button>
          ))}
          {filteredStudents.length === 0 ? <p className="empty-state">当前筛选条件下暂无学生。</p> : null}
        </div>
        {selectedStudent ? (
          <aside className="teacher-student-detail" role="complementary" aria-label={`${selectedStudent.displayName}课堂详情`}>
            <header><div><span className="classroom-kicker">就地查看</span><h4>{selectedStudent.displayName}</h4></div><button aria-label="关闭学生课堂详情" onClick={() => setSelectedStudentId(null)} type="button"><X size={18} /></button></header>
            <dl>
              <Detail label="事件轨迹" value={formatDetail(selectedStudent.detail?.eventTrail)} />
              <Detail label="首次错误类型" value={formatDetail(selectedStudent.detail?.firstError)} />
              <Detail label="提示层级" value={formatDetail(selectedStudent.detail?.hintLevel)} />
              <Detail label="最近提交" value={formatDetail(selectedStudent.detail?.latestSubmission)} />
            </dl>
            <p>当前接口未提供的课堂细节以“暂无”标记，不推测学生操作。</p>
          </aside>
        ) : null}
      </div>
    </section>
  );
}

function Detail({ label, value }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}
function formatDetail(value) {
  if (value == null || value === "") return "暂无";
  if (Array.isArray(value)) return value.length ? value.join(" · ") : "暂无";
  return String(value);
}
function formatActivity(value) {
  if (!value) return "尚无活动";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "暂无" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
