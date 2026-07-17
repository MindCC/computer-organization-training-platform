import { ArrowClockwise, CheckCircle, ClockCountdown, Pause, Play, Stop, WarningCircle } from "@phosphor-icons/react";
import { SessionStudentGrid } from "./SessionStudentGrid.jsx";
import { SessionReportPanel } from "./SessionReportPanel.jsx";

export function LiveSessionDashboard({ viewModel, loading = false, error = null, refreshOverview, startSession, pauseSession, resumeSession, endSession, loadReport }) {
  const vm = viewModel ?? {};
  const sessionId = vm.session?.id;
  async function run(action) { try { await action?.(sessionId); } catch { /* hook keeps the error visible */ } }
  async function confirmEnd() {
    const confirmed = window.confirm(`确认结束“${vm.session?.title ?? "当前课堂"}”？\n结束后不可恢复`);
    if (confirmed) await run(endSession);
  }
  return (
    <section className="teacher-command-center" aria-labelledby="teacher-command-center-title">
      <header className="teacher-command-bar">
        <div><span className="classroom-kicker">课堂指挥台</span><h2 id="teacher-command-center-title">{vm.session?.title ?? "课堂场次"}</h2></div>
        <div className="teacher-command-status" role="status"><span>{statusLabel(vm.status)}</span><strong>剩余 {formatClock(vm.remainingSeconds)}</strong><small>最后更新 {formatTime(vm.lastUpdatedAt)}</small></div>
        <div className="teacher-command-actions">
          <button className="ghost-button" disabled={loading} onClick={() => run(refreshOverview)} type="button"><ArrowClockwise size={18} />刷新</button>
          {vm.controls?.canStart ? <button className="classroom-primary-action" disabled={loading} onClick={() => run(startSession)} type="button"><Play size={18} />开始课堂</button> : null}
          {vm.controls?.canPause ? <button className="ghost-button" disabled={loading} onClick={() => run(pauseSession)} type="button"><Pause size={18} />暂停课堂</button> : null}
          {vm.controls?.canResume ? <button className="classroom-primary-action" disabled={loading} onClick={() => run(resumeSession)} type="button"><Play size={18} />恢复课堂</button> : null}
          {vm.controls?.canEnd ? <button className="teacher-end-session" disabled={loading} onClick={confirmEnd} type="button"><Stop size={18} />结束课堂</button> : null}
        </div>
      </header>
      {vm.isStale ? <p className="teacher-stale-warning" role="status"><WarningCircle size={18} />{vm.staleMessage}</p> : null}
      {error && !vm.isStale ? <p className="teacher-session-error" role="alert">课堂操作失败：{error.message ?? String(error)}</p> : null}
      {vm.status === "ended" ? <SessionReportPanel report={vm.endedReport} loading={loading} onRetry={() => run(loadReport)} /> : (
        <div className="teacher-command-content">
          <section className="teacher-command-summary" aria-label="课堂概况">
            <Summary label="学生" value={vm.summary?.studentCount ?? 0} /><Summary label="未进入" value={vm.summary?.notStarted ?? 0} />
            <Summary label="进行中" value={vm.summary?.inProgress ?? 0} /><Summary label="已完成" value={vm.summary?.completed ?? 0} />
            <Summary label="需帮助" value={vm.summary?.needsHelp ?? 0} tone="danger" />
          </section>
          <section className="teacher-stage-heatmap" aria-labelledby="teacher-stage-heatmap-title"><header><span className="classroom-kicker">阶段热力图</span><h3 id="teacher-stage-heatmap-title">阶段热力图</h3></header><div>
            {(vm.stageBuckets ?? []).map((stage, index) => <article key={stage.id}><span>0{index + 1}</span><strong>{stage.title}</strong><b>{stage.students} 人</b><small>未进入 {stage.notStarted} · 进行 {stage.inProgress} · 完成 {stage.completed} · 求助 {stage.needsHelp}</small></article>)}
          </div></section>
          <aside className="teacher-alert-rail" aria-labelledby="teacher-alert-rail-title"><header><span className="classroom-kicker">瓶颈告警</span><h3 id="teacher-alert-rail-title">瓶颈告警</h3></header>
            {(vm.alerts ?? []).map((alert) => <article className={alert.type} key={alert.id}><WarningCircle size={20} /><strong>{alert.title}</strong><span>{alert.detail}</span></article>)}
            {(vm.alerts ?? []).length === 0 ? <p className="empty-state"><CheckCircle size={18} />暂无瓶颈告警</p> : null}
          </aside>
          <SessionStudentGrid students={vm.students ?? []} stages={vm.stageBuckets ?? []} />
        </div>
      )}
    </section>
  );
}
function Summary({ label, value, tone = "normal" }) { return <article className={tone}><span>{label}</span><strong>{value}</strong></article>; }
function statusLabel(status) { return { draft: "待开始", live: "进行中", paused: "已暂停", ended: "已结束" }[status] ?? "暂无场次"; }
function formatClock(value) { const seconds = Math.max(0, Math.floor(Number(value) || 0)); return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`; }
function formatTime(value) { if (!value) return "暂无"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "暂无" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); }
