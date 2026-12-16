import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../../apiClient.js";
import { recordCorrection, summarizeEntry } from "../../labs/freeform/correctionFlow.js";

/**
 * A20 就地订正：首答只读，订正作为新记录追加并落库。
 *
 * 旧实现只在组件内 new 一条链，父级仅处理跳转，离开页面再回来订正链就没了。
 * 现在每次订正都带新的 clientSubmissionId 写入 /api/student/mistakes/review，
 * 组件挂载时回读该题已有订正，刷新或返回后链条仍在。
 */
export function InlineCorrection({ item, readOnly = false, onCorrected }) {
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [chain, setChain] = useState([]);

  const questionId = item?.questionId;
  const canPersist = item?.source === "assignment" && Number.isInteger(questionId);

  /** 回读：服务端按时间返回本人在该题的订正，父级 count/lastSeen 亦源自同一批记录。 */
  const reload = useCallback(async () => {
    if (!canPersist) return;
    try {
      const response = await apiRequest(`/api/student/mistakes/review?questionId=${questionId}`, { cache: "no-store" });
      setChain(Array.isArray(response?.reviews) ? response.reviews : []);
    } catch {
      // 回读失败不阻断继续订正，界面按已提交的本地链展示
    }
  }, [canPersist, questionId]);

  useEffect(() => { void reload(); }, [reload]);

  /** 用已落库的订正还原 entry，保证首答与订正链都来自服务端事实。 */
  function persistedEntry() {
    let entry = {
      id: item?.id ?? String(questionId),
      source: item?.source ?? "assignment",
      firstAnswer: item?.studentAnswer ?? "",
      corrections: [],
    };
    for (const review of chain) {
      const next = recordCorrection(entry, { answer: review.answer, at: review.createdAt });
      if (next.ok) entry = next.entry;
    }
    return entry;
  }

  if (readOnly) return null;
  if (!item?.questionId) return null;
  if (!canPersist) {
    return <div className="mistake-inline-correction" aria-label="就地订正">
      <p><strong>首答只读</strong>：{item.studentAnswer || "（空）"}</p>
      <p role="status">该来源的订正请回到题目原页面提交，本页只做回看。</p>
    </div>;
  }

  async function submit() {
    const base = persistedEntry();
    const result = recordCorrection(base, { answer: draft });
    if (!result.ok) {
      setMessage(result.problems.join("；"));
      return;
    }
    setBusy(true);
    try {
      const clientSubmissionId = `correction-${questionId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const response = await apiRequest("/api/student/mistakes/review", {
        method: "POST",
        body: { questionId, value: draft, clientSubmissionId },
      });
      const at = new Date().toISOString();
      const correct = Boolean(response?.correct);
      setChain(current => [...current, { answer: draft, correct, createdAt: at }]);
      const entry = {
        ...base,
        corrections: [...base.corrections, { answer: draft, index: base.corrections.length + 1, at, correct }],
      };
      setSaved({ ...result.entry, corrections: entry.corrections });
      setMessage(`已订正并保存（第 ${entry.corrections.length} 次）${correct ? "，本次判定正确" : "，本次仍不正确"}。首答仍保留：${item.studentAnswer || "（空）"}`);
      setDraft("");
      onCorrected?.(entry);
    } catch (failure) {
      setMessage(`订正保存失败：${failure.message}。答案已保留在输入框，可直接重试。`);
    } finally { setBusy(false); }
  }

  const summary = summarizeEntry(persistedEntry());
  return <div className="mistake-inline-correction" aria-label="就地订正">
    <p><strong>首答只读</strong>：{item.studentAnswer || "（空）"}{summary.correctionCount > 0 ? `　已订正 ${summary.correctionCount} 次` : ""}</p>
    {chain.length > 0 && <ol className="mistake-inline-correction-chain" aria-label="订正链">
      {chain.map((review, index) => <li key={`${review.createdAt}-${index}`}>
        第 {index + 1} 次：{review.answer}（{review.correct ? "正确" : "仍错"}）
      </li>)}
    </ol>}
    <label>订正答案<input aria-label="订正答案" value={draft} onChange={event => setDraft(event.target.value)} /></label>
    <button type="button" className="ghost-button" disabled={busy} onClick={submit}>{busy ? "保存中…" : "提交订正"}</button>
    {saved && <button type="button" className="ghost-button" onClick={() => onCorrected?.({ ...saved, openKnowledge: item.knowledgePointId })}>回到知识点</button>}
    {message && <p role="status">{message}</p>}
  </div>;
}