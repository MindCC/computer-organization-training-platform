import { CheckCircle, Crosshair, LockKey, PlayCircle } from "@phosphor-icons/react";
import { formatEstimatedMinutes } from "../courseRoute.js";
import { CurrentMissionCard } from "./classroom/student/CurrentMissionCard.jsx";

const routeStatus = {
  completed: { icon: CheckCircle, label: "已完成" },
  current: { icon: Crosshair, label: "当前任务" },
  available: { icon: PlayCircle, label: "可开始" },
  locked: { icon: LockKey, label: "未解锁" },
};

export function StudentHome({ progress, routeGroups, nextRecommendedChallenge, navigateToChallenge, navigateToClassroomChallenge, summary, notes, classroom }) {
  const sortedGroups = routeGroups.map((group) => ({
    ...group,
    completedCount: group.items.filter((item) => item.status === "completed").length,
  }));
  const orderedItems = sortedGroups.flatMap((group) => group.items);
  const itemIndex = new Map(orderedItems.map((item, index) => [item.id, index]));
  const chapterRegions = sortedGroups.map((group, chapterIndex) => (
    <section className="mission-chapter-region" key={group.id} aria-labelledby={`chapter-${group.id}`}>
      <header>
        <span>CH-{String(chapterIndex + 1).padStart(2, "0")}</span>
        <div><h2 id={`chapter-${group.id}`}>{group.title}</h2><p>{group.description}</p></div>
        <strong>{group.completedCount} / {group.items.length}</strong>
      </header>
      <div className="mission-route-track">
        {group.items.map((item) => {
          const status = normalizeRouteStatus(item.status);
          const statusMeta = routeStatus[status];
          const StatusIcon = statusMeta.icon;
          const index = itemIndex.get(item.id) ?? 0;
          const previous = orderedItems[index - 1];
          const prerequisite = status === "locked" ? `完成“${previous?.title ?? "上一任务"}”后解锁` : null;
          return (
            <button className={`mission-route-node ${item.id === "program-flow" ? "route-card " : ""}${status}`} disabled={status === "locked"} key={item.id} onClick={() => navigateToChallenge(item.id)} type="button">
              <span className="mission-route-node__status"><StatusIcon aria-hidden="true" size={18} weight="fill" />{statusMeta.label}</span>
              <strong>{item.title}</strong>
              <p>{item.description}</p>
              <span className="mission-route-node__meta"><small>{formatEstimatedMinutes(item.estimatedMinutes)}</small><small>{item.bestScore} 分 · {item.attempts} 次</small></span>
              {prerequisite ? <small className="mission-route-node__prerequisite">{prerequisite}</small> : null}
            </button>
          );
        })}
      </div>
    </section>
  ));
  const missionCard = buildMissionCard({ classroom, nextRecommendedChallenge, progress, navigateToChallenge, navigateToClassroomChallenge });

  return (
    <main className="mission-home">
      <section className="mission-route-board" aria-label="课程电路路线">
        <header className="mission-channel-bar">
          <div><span className="classroom-kicker">COURSE SIGNAL ROUTE</span><h1>课程路线地图</h1></div>
          <div className="mission-channel-bar__metrics" aria-label="课程统计">
            <span><small>完成率</small><strong>{summary.completionRate}%</strong></span>
            <span><small>平均分</small><strong>{summary.averageScore}</strong></span>
            <span><small>学习时间</small><strong>{summary.totalStudyMinutes} min</strong></span>
          </div>
        </header>
        <div className="mission-route-canvas">{chapterRegions}</div>
      </section>
      <aside className="mission-brief-panel">
        <CurrentMissionCard {...missionCard} />
        <section className="mission-brief-panel__section"><span className="classroom-kicker">学习状态</span><strong>{summary.weakSpot}</strong><small>累计尝试 {summary.totalAttempts} 次</small></section>
        <section className="mission-brief-panel__section">
          <span className="classroom-kicker">最近笔记</span>
          {notes.length > 0 ? notes.slice(0, 2).map((note) => <article className="mission-brief-note" key={note.id}><strong>{note.title}</strong><p>{note.content}</p></article>) : <p className="empty-state">暂无笔记</p>}
        </section>
      </aside>
    </main>
  );
}

function normalizeRouteStatus(status) {
  if (status === "completed") return "completed";
  if (status === "in-progress") return "current";
  if (status === "locked") return "locked";
  return "available";
}

function buildMissionCard({ classroom, nextRecommendedChallenge, progress, navigateToChallenge, navigateToClassroomChallenge }) {
  if (!classroom?.hasSession) {
    const recommended = nextRecommendedChallenge;
    return {
      missionTitle: "自主训练",
      stageTitle: recommended?.title ?? "课程路线已完成",
      progressLabel: recommended ? formatEstimatedMinutes(recommended.estimatedMinutes) : "100%",
      remainingSeconds: 0,
      saveState: "学习进度已同步",
      primaryActionLabel: recommended ? (progress[recommended.id]?.status === "in-progress" ? "继续任务" : "开始任务") : "全部完成",
      primaryDisabled: !recommended,
      onPrimaryAction: () => recommended && navigateToChallenge(recommended.id),
    };
  }
  const stages = classroom.routeStages ?? [];
  const stage = classroom.currentStage ?? stages.at(-1);
  const ended = classroom.status === "ended";
  const paused = classroom.status === "paused";
  const notStarted = classroom.studentState?.status === "not_started";
  const saveState = classroom.isSubmitting ? "保存中" : classroom.pendingSubmission ? "待同步" : classroom.error ? "同步异常" : "已同步";
  let primaryActionLabel = "继续当前阶段";
  if (notStarted) primaryActionLabel = "进入课堂任务";
  if (paused && !notStarted) primaryActionLabel = "课堂已暂停";
  if (ended) primaryActionLabel = "查看任务结算";
  return {
    missionTitle: classroom.mission?.title ?? "课堂任务",
    stageTitle: classroom.currentMission?.stageTitle ?? (ended ? "课堂任务已结束" : stage?.title),
    progressLabel: `阶段 ${Math.min((classroom.currentStageIndex ?? 0) + 1, stages.length)} / ${stages.length}`,
    remainingSeconds: classroom.remainingSeconds,
    saveState,
    primaryActionLabel,
    primaryDisabled: paused && !notStarted,
    onPrimaryAction: async () => {
      if (notStarted) {
        try {
          const entered = await classroom.enter();
          if (!entered) return;
          if (stage?.challengeId) navigateToClassroomChallenge(stage.challengeId);
        } catch {}
        return;
      }
      if (stage?.challengeId) navigateToClassroomChallenge(stage.challengeId);
    },
  };
}
