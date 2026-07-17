import { PauseCircle } from "@phosphor-icons/react";
import { createContext } from "react";

export const ClassroomPauseContext = createContext(false);

export function MissionPauseOverlay({ paused = false, actionsDisabled = paused, children }) {
  return (
    <ClassroomPauseContext.Provider value={actionsDisabled}>
    <div className={paused ? "mission-pause-shell is-paused" : "mission-pause-shell"}>
      {children}
      {paused ? (
        <div className="mission-pause-overlay" role="status" aria-live="polite">
          <PauseCircle aria-hidden="true" size={34} weight="fill" />
          <strong>教师已暂停</strong>
          <span>工作台保持当前状态，恢复后可继续。</span>
        </div>
      ) : null}
    </div>
    </ClassroomPauseContext.Provider>
  );
}
