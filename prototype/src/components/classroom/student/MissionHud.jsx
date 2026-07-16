import { ClockCountdown, FloppyDisk, Flame, Lightning, Star } from "@phosphor-icons/react";

export function MissionHud({ stage, remainingSeconds = 0, saveState, xp = 0, stars = 0, streak = 0 }) {
  const instruments = [
    { id: "stage", icon: Lightning, label: "当前阶段", value: stage },
    { id: "time", icon: ClockCountdown, label: "剩余时间", value: formatMissionTime(remainingSeconds) },
    { id: "save", icon: FloppyDisk, label: "保存状态", value: saveState },
    { id: "xp", icon: Lightning, label: "XP", value: String(xp) },
    { id: "stars", icon: Star, label: "星级", value: String(stars) },
    { id: "streak", icon: Flame, label: "连胜", value: `${streak}x` },
  ];

  return (
    <section className="mission-hud" aria-label="课堂任务仪表">
      {instruments.map(({ id, icon: Icon, label, value }) => (
        <div className={`mission-hud__instrument ${id}`} key={id}>
          <Icon aria-hidden="true" size={18} weight={id === "stars" ? "fill" : "regular"} />
          <span>
            <small>{label}</small>
            <strong>{value}</strong>
          </span>
        </div>
      ))}
    </section>
  );
}

function formatMissionTime(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
