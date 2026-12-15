import { useState } from "react";
import { recordCorrection } from "../../labs/freeform/correctionFlow.js";

/**
 * A20 就地订正：保留首答只读，订正作为新记录追加，可回到知识点再回来。
 */
export function InlineCorrection({ item, readOnly = false, onCorrected }) {
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(null);

  if (readOnly || !item?.questionId) return null;

  function submit() {
    const base = { id: item.id ?? item.questionId, source: item.source ?? "practice", firstAnswer: item.studentAnswer ?? "" };
    const result = recordCorrection(base, { answer: draft });
    if (!result.ok) {
      setMessage(result.problems.join("；"));
      return;
    }
    setSaved(result.entry);
    setMessage(`已订正（第 ${result.entry.corrections.length} 次）。首答仍保留：${item.studentAnswer || "（空）"}`);
    onCorrected?.(result.entry);
  }

  return <div className="mistake-inline-correction" aria-label="就地订正">
    <p><strong>首答只读</strong>：{item.studentAnswer || "（空）"}</p>
    <label>订正答案<input aria-label="订正答案" value={draft} onChange={event => setDraft(event.target.value)} /></label>
    <button type="button" className="ghost-button" onClick={submit}>提交订正</button>
    {saved && <button type="button" className="ghost-button" onClick={() => onCorrected?.({ ...saved, openKnowledge: item.knowledgePointId })}>回到知识点</button>}
    {message && <p role="status">{message}</p>}
  </div>;
}