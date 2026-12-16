import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../../apiClient.js";
import "./teacherGradebook.css";

const WEIGHT_LABEL = [["n1", "N1 课程论文 10%"], ["n2", "N2 实验报告 20%"], ["n3", "N3 平时作业 10%"], ["n4", "N4 期中 10%"], ["final", "期末综合 50%"]];

/** A22 成绩册页面：放分 → 确认 → 发布 → 撤回，缺项照实列出并阻止发布。 */
export function TeacherGradebook({ classId }) {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState({});
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      setSummary(await apiRequest(`/api/teacher/classes/${classId}/gradebook`));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }, [classId]);

  useEffect(() => { void load(); }, [load]);

  function edit(studentId, field, value) {
    setDrafts(current => ({ ...current, [studentId]: { ...current[studentId], [field]: value } }));
  }

  async function save(record) {
    const draft = drafts[record.studentId] ?? {};
    setBusy(true);
    try {
      await apiRequest(`/api/teacher/classes/${classId}/gradebook/${record.studentId}`, {
        method: "PUT",
        body: {
          n1: draft.n1 ?? record.n1, n3: draft.n3 ?? record.n3, n4: draft.n4 ?? record.n4,
          final: draft.final ?? record.final, teacherConfirmed: draft.teacherConfirmed ?? record.teacherConfirmed,
        },
      });
      setMessage("已保存。");
      await load();
    } catch (failure) {
      setMessage(`保存失败：${failure.message}`);
    } finally { setBusy(false); }
  }

  async function act(record, action) {
    setBusy(true);
    try {
      await apiRequest(`/api/teacher/classes/${classId}/gradebook/${record.studentId}/${action}`, {
        method: "POST", body: { reason },
      });
      setMessage(action === "publish" ? "已发布。" : "已撤回。");
      await load();
    } catch (failure) {
      setMessage(`${action === "publish" ? "发布" : "撤回"}失败：${failure.message}`);
    } finally { setBusy(false); }
  }

  /** 确认是发布前置条件；单独给按钮，避免教师找不到为什么发布是灰的。 */
  async function confirm(record) {
    setBusy(true);
    try {
      await apiRequest(`/api/teacher/classes/${classId}/gradebook/${record.studentId}`, {
        method: "PUT", body: { teacherConfirmed: true },
      });
      setMessage("已确认，可发布。");
      await load();
    } catch (failure) {
      setMessage(`确认失败：${failure.message}`);
    } finally { setBusy(false); }
  }

  return <section className="teacher-gradebook" aria-label="成绩册">
    <header>
      <h3>成绩册</h3>
      <p>权重：{[...WEIGHT_LABEL.map(([, label]) => label)].join("、")}。缺项照实列出，不重算比重；教师确认后才能发布，撤回会记录原因。</p>
      <button type="button" className="ghost-button" onClick={load} disabled={busy}>{busy ? "同步中…" : "刷新"}</button>
    </header>
    {error && <p role="alert">读取失败：{error}</p>}
    {message && <p role="status">{message}</p>}
    {summary && <>
      <div className="teacher-gradebook-summary">
        <span>学生 {summary.students}</span>
        <span>完整 {summary.complete}</span>
        <span>缺项 {summary.incomplete}</span>
        <span>已发布 {summary.published}</span>
        <span>完整者均分 {summary.average ?? "暂无"}</span>
      </div>
      <label>操作原因（发布/撤回时记录）<input value={reason} onChange={event => setReason(event.target.value)} placeholder="例如：补报 N2 报告" /></label>
      <table>
        <thead><tr><th>学生</th><th>N1</th><th>N2</th><th>N3</th><th>N4</th><th>期末</th><th>总分</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>{summary.records.map(record => <tr key={record.studentId} data-published={record.published ? "true" : "false"}>
          <th scope="row">{record.displayName ?? `学生 ${record.studentId}`}<small>{record.studentId}</small></th>
          <td><input aria-label={`N1 ${record.studentId}`} type="number" min={0} max={100}
            value={drafts[record.studentId]?.n1 ?? record.n1 ?? ""}
            onChange={event => edit(record.studentId, "n1", Number(event.target.value))} /></td>
          <td>{record.n2 == null ? "缺" : record.n2}{record.n2Count ? `（${record.n2Count} 份）` : ""}</td>
          <td><input aria-label={`N3 ${record.studentId}`} type="number" min={0} max={100}
            value={drafts[record.studentId]?.n3 ?? record.n3 ?? ""}
            onChange={event => edit(record.studentId, "n3", Number(event.target.value))} /></td>
          <td><input aria-label={`N4 ${record.studentId}`} type="number" min={0} max={100}
            value={drafts[record.studentId]?.n4 ?? record.n4 ?? ""}
            onChange={event => edit(record.studentId, "n4", Number(event.target.value))} /></td>
          <td><input aria-label={`期末 ${record.studentId}`} type="number" min={0} max={100}
            value={drafts[record.studentId]?.final ?? record.final ?? ""}
            onChange={event => edit(record.studentId, "final", Number(event.target.value))} /></td>
          <td>{record.total.status === "complete" ? record.total.total : `缺 ${record.total.missing.join("、")}`}</td>
          <td><span className="gradebook-status" data-state={record.published ? "published" : record.teacherConfirmed ? "confirmed" : "draft"}>{record.published ? "已发布" : record.teacherConfirmed ? "已确认" : "草稿"}</span></td>
          <td className="teacher-gradebook-actions">
            <button type="button" className="ghost-button" disabled={busy} onClick={() => save(record)}>保存</button>
            <button type="button" className="ghost-button" disabled={busy || record.published || record.teacherConfirmed}
              onClick={() => confirm(record)}>确认</button>
            <button type="button" className="ghost-button"
              disabled={busy || record.published || !record.teacherConfirmed || record.total.status !== "complete"}
              title={record.total.status !== "complete" ? "存在缺项，先补齐再发布" : record.teacherConfirmed ? "" : "先确认再发布"}
              onClick={() => act(record, "publish")}>发布</button>
            <button type="button" className="ghost-button" disabled={busy || !record.published} onClick={() => act(record, "withdraw")}>撤回</button>
          </td>
        </tr>)}</tbody>
      </table>
    </>}
  </section>;
}