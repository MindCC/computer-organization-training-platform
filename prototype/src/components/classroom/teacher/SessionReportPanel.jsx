import { ArrowClockwise, ChartBar, Star, Target } from "@phosphor-icons/react";

export function SessionReportPanel({ report, loading = false, onRetry }) {
  if (!report && onRetry) return (
    <section className="teacher-session-report">
      <p className="empty-state">{"\u51bb\u7ed3\u62a5\u544a\u6682\u4e0d\u53ef\u7528\uff0c\u53ef\u91cd\u65b0\u52a0\u8f7d\u3002"}</p>
      <button className="ghost-button" disabled={loading} onClick={onRetry} type="button">
        <ArrowClockwise size={18} />{loading ? "\u6b63\u5728\u52a0\u8f7d\u62a5\u544a" : "\u91cd\u65b0\u52a0\u8f7d\u62a5\u544a"}
      </button>
    </section>
  );
  if (!report) return <section className="teacher-session-report"><p className="empty-state">冻结报告正在准备，稍后可手动刷新。</p></section>;
  return (
    <section className="teacher-session-report" aria-labelledby="teacher-session-report-title">
      <header>
        <div><span className="classroom-kicker">课堂冻结报告</span><h2 id="teacher-session-report-title">课堂冻结报告</h2><p>{report.title} · 结束于 {formatTime(report.endedAt)}</p></div>
      </header>
      <div className="teacher-report-summary">
        <article><Target size={22} /><span>完成学生</span><strong>{report.completedStudents} / {report.studentCount}</strong></article>
        <article><ChartBar size={22} /><span>课堂平均</span><strong>平均分 {report.averageScore}</strong></article>
        <article><Star size={22} /><span>活动时长</span><strong>{formatDuration(report.activeSeconds)}</strong></article>
      </div>
      <section className="teacher-report-block">
        <h3>星级分布</h3>
        <div className="teacher-star-distribution">{report.starDistribution.map((item) => <span key={item.stars}>{item.stars} 星 <strong>{item.students}</strong></span>)}</div>
      </section>
      <section className="teacher-report-block">
        <h3>薄弱环节</h3>
        <div className="teacher-report-stages">{report.weakSpots.map((stage) => <article key={stage.id}><strong>{stage.id}</strong><span>通过 {stage.passedStudents} / {stage.studentCount}</span></article>)}</div>
      </section>
      <section className="teacher-report-block">
        <h3>学生结果</h3>
        <div className="teacher-report-students">{report.students.map((student) => <article key={student.studentId}><strong>{student.displayName}</strong><span>{student.status === "completed" ? "已完成" : "未完成"}</span><span>{student.average} 分 · {student.stars} 星</span></article>)}</div>
      </section>
    </section>
  );
}
function formatDuration(seconds) {
  const minutes = Math.floor((Number(seconds) || 0) / 60); return `${minutes} 分钟`;
}
function formatTime(value) {
  if (!value) return "暂无"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "暂无" : date.toLocaleString();
}
