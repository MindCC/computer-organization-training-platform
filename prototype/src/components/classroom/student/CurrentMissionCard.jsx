import { ClockCountdown, FloppyDisk, Play } from "@phosphor-icons/react";

export function CurrentMissionCard({
  missionTitle,
  stageTitle,
  progressLabel,
  remainingSeconds = 0,
  saveState,
  primaryActionLabel,
  onPrimaryAction,
  primaryDisabled = false,
}) {
  return (
    <section className="current-mission-card" aria-labelledby="current-mission-title">
      <div className="current-mission-card__heading">
        <span className="classroom-kicker">当前任务</span>
        <strong>{missionTitle}</strong>
      </div>
      <div className="current-mission-card__stage">
        <span id="current-mission-title">{stageTitle}</span>
        <small>{progressLabel}</small>
      </div>
      <div className="current-mission-card__instruments" aria-label="任务状态">
        <span>
          <ClockCountdown aria-hidden="true" size={18} />
          <small>剩余时间</small>
          <strong>{formatMissionTime(remainingSeconds)}</strong>
        </span>
        <span>
          <FloppyDisk aria-hidden="true" size={18} />
          <small>保存状态</small>
          <strong>{saveState}</strong>
        </span>
      </div>
      <button className="classroom-primary-action" disabled={primaryDisabled} onClick={onPrimaryAction} type="button">
        <Play aria-hidden="true" size={17} weight="fill" />
        {primaryActionLabel}
      </button>
    </section>
  );
}

function formatMissionTime(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
