/**
 * 历年真题卷（2026-10-15，老师反馈的第三个功能）
 *
 * 闭环：卷子存入知识库（分块 + FTS5，因此可检索/可溯源）
 *   → 反向提取候选题（本地确定性解析，不调用模型）
 *   → 教师逐题复核章节/知识点/答案
 *   → 写入题库（服务端生成出处与来源文档/页码，可点回原卷）
 *
 * 只对教师可见：提取结果要进的是教师题库。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { FileArrowUp, MagnifyingGlass, Warning } from "@phosphor-icons/react";
import { api } from "../apiClient.js";
import { COURSE_CHAPTERS } from "../courseChapters.js";
import { knowledgePointsByChapter } from "../knowledgePoints.js";
import "./examPaperShelf.css";

const CHAPTER_TITLE = new Map(COURSE_CHAPTERS.map((chapter) => [chapter.id, chapter.title]));
const THIS_YEAR = new Date().getFullYear();
// 年份下拉：近 20 年，便于快速选择（也可留空）
const YEAR_OPTIONS = Array.from({ length: 21 }, (_, index) => THIS_YEAR - index);

function formatTime(value) {
  if (!value) return "";
  const text = String(value).replace("T", " ");
  return text.slice(0, 16);
}

export function ExamPaperShelf() {
  const [papers, setPapers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [file, setFile] = useState(null);
  const [year, setYear] = useState(String(THIS_YEAR));
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");

  const [activePaper, setActivePaper] = useState(null);
  const [candidates, setCandidates] = useState(null);
  const [summary, setSummary] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [editing, setEditing] = useState(() => new Map());
  const [extracting, setExtracting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState(null);

  const loadPapers = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const data = await api.examPaperDocuments();
      setPapers(data.documents ?? []);
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { loadPapers(); }, [loadPapers]);

  async function handleUpload() {
    if (!file || uploading) return;
    setUploading(true); setError(""); setNotice("");
    try {
      const parsedYear = Number(year);
      const result = await api.uploadKnowledgeDocument(file, {
        paper: { year: Number.isInteger(parsedYear) ? parsedYear : undefined },
      });
      setPapers((current) => [result.document, ...current.filter((item) => item.id !== result.document.id)]);
      setNotice(`已收录真题卷：${result.document.title}`);
      setFile(null);
      const input = document.getElementById("exam-paper-file-input");
      if (input) input.value = "";
      // 上传后立刻提取，减少一次点击
      await extract(result.document);
    } catch (failure) { setError(failure.message); }
    finally { setUploading(false); }
  }

  async function extract(paper) {
    if (!paper) return;
    setExtracting(true); setError(""); setCommitResult(null);
    try {
      const data = await api.extractExamPaperQuestions(paper.id);
      setActivePaper(data.document);
      setCandidates(data.candidates ?? []);
      setSummary(data.summary ?? null);
      // 默认勾选「无需人工处理且归类成功」的题，其余留给教师判断
      const readyIds = new Set((data.candidates ?? [])
        .filter((candidate) => !candidate.needsReview && candidate.chapterId)
        .map((candidate) => candidate.number));
      setSelected(readyIds);
      const map = new Map();
      for (const candidate of data.candidates ?? []) {
        map.set(candidate.number, {
          chapterId: candidate.chapterId ?? "ch1",
          knowledgePointId: candidate.knowledgePointId ?? "",
          answer: candidate.answer ?? "",
          stem: candidate.stem ?? "",
          analysis: candidate.analysis ?? "",
        });
      }
      setEditing(map);
    } catch (failure) { setError(failure.message); }
    finally { setExtracting(false); }
  }

  function toggle(number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(number)) next.delete(number); else next.add(number);
      return next;
    });
  }

  function updateEdit(number, patch) {
    setEditing((current) => {
      const next = new Map(current);
      next.set(number, { ...(next.get(number) ?? {}), ...patch });
      return next;
    });
  }

  const reviewList = useMemo(() => {
    if (!candidates) return [];
    return candidates.filter((candidate) => candidate.needsReview || !candidate.chapterId);
  }, [candidates]);

  async function handleCommit() {
    if (!activePaper || committing) return;
    const picked = (candidates ?? []).filter((candidate) => selected.has(candidate.number));
    if (picked.length === 0) { setError("请先勾选要入库的题目"); return; }
    setCommitting(true); setError(""); setCommitResult(null);
    try {
      const payload = picked.map((candidate) => {
        const draft = editing.get(candidate.number) ?? {};
        return {
          chapterId: draft.chapterId ?? candidate.chapterId,
          knowledgePointId: draft.knowledgePointId || undefined,
          type: candidate.options.length >= 2 ? "choice" : "short_answer",
          stem: draft.stem || candidate.stem,
          options: candidate.options,
          answer: draft.answer || candidate.answer,
          analysis: draft.analysis || candidate.analysis,
          number: candidate.number,
          pageNo: candidate.pageNo,
        };
      });
      const result = await api.commitExamPaperQuestions(activePaper.id, payload);
      setCommitResult(result.result);
      // 入库成功：这些题不再重复勾选
      setSelected(new Set());
    } catch (failure) { setError(failure.message); }
    finally { setCommitting(false); }
  }

  return <section className="section-panel exam-paper-shelf" data-testid="exam-paper-shelf">
    <div className="section-heading">
      <div>
        <h2>历年真题卷</h2>
        <small>上传真题卷 → 自动提取题目 → 复核后进题库。题目会记住它出自哪张卷、哪一页，可随时回查原卷。</small>
      </div>
    </div>

    <div className="exam-paper-upload">
      <label className="exam-paper-file">
        <FileArrowUp size={17} />
        <span>{file ? file.name : "选择真题卷文件（TXT / MD / DOCX / PDF / PPTX）"}</span>
        <input id="exam-paper-file-input" type="file" accept=".txt,.md,.docx,.pdf,.pptx" aria-label="选择真题卷文件"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </label>
      <label className="exam-paper-year">年份
        <select value={year} onChange={(event) => setYear(event.target.value)} aria-label="卷子年份">
          {YEAR_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <button type="button" className="primary-button" disabled={!file || uploading} onClick={handleUpload}>
        {uploading ? "正在收录…" : "收录并提取"}
      </button>
    </div>

    {error ? <p className="kb-error" role="alert">{error}</p> : null}
    {notice ? <p className="exam-paper-notice" role="status">{notice}</p> : null}

    <div className="exam-paper-list">
      <h3>已收录的真题卷（{papers.length}）</h3>
      {loading ? <p role="status">正在加载…</p> : papers.length === 0
        ? <p className="exam-paper-empty">还没有真题卷。上传一份后即可提取题目。</p>
        : <ul>{papers.map((paper) => <li key={paper.id} className={activePaper?.id === paper.id ? "is-active" : ""}>
          <div>
            <strong>{paper.title}</strong>
            <small>{paper.paperYear ? `${paper.paperYear} 年 · ` : ""}{paper.chunkCount} 段 · {formatTime(paper.createdAt)}</small>
          </div>
          <button type="button" className="ghost-button" disabled={extracting} onClick={() => extract(paper)}>
            <MagnifyingGlass size={14} />提取题目
          </button>
        </li>)}</ul>}
    </div>

    {extracting ? <p role="status">正在解析卷子…</p> : null}

    {candidates && activePaper ? <div className="exam-paper-review" data-testid="exam-paper-review">
      <div className="exam-paper-review-head">
        <h3>{activePaper.title} · 提取结果</h3>
        <small>
          共 {summary?.total ?? candidates.length} 题；可直接入库 {summary?.ready ?? 0} 题，
          需确认 {summary?.needsReview ?? 0} 题，未归类 {summary?.unclassified ?? 0} 题。
        </small>
      </div>

      {reviewList.length > 0 ? <p className="exam-paper-warn">
        <Warning size={15} /> 有 {reviewList.length} 题需要你确认（答案没识别到、疑似多选或章节未归类），
        已在下面标出，可改章节后再入库。
      </p> : null}

      <div className="exam-paper-table-scroll">
        <table className="exam-paper-table">
          <thead><tr>
            <th>入库</th><th>题号</th><th>题干</th><th>章节</th><th>知识点</th><th>答案</th><th>出处</th>
          </tr></thead>
          <tbody>
            {candidates.map((candidate) => {
              const draft = editing.get(candidate.number) ?? {};
              const points = knowledgePointsByChapter(draft.chapterId ?? "ch1");
              const confidence = Math.round((candidate.chapterConfidence ?? 0) * 100);
              return <tr key={`${candidate.chunkIndex}-${candidate.number}`}
                className={candidate.needsReview || !candidate.chapterId ? "needs-review" : ""}>
                <td><input type="checkbox" checked={selected.has(candidate.number)} aria-label={`选择第 ${candidate.number} 题`}
                  onChange={() => toggle(candidate.number)} /></td>
                <td>{candidate.number}</td>
                <td className="exam-paper-stem">
                  <strong>{candidate.stem.slice(0, 70)}{candidate.stem.length > 70 ? "…" : ""}</strong>
                  <small>{candidate.options.join(" / ")}</small>
                  {candidate.issues.length ? <small className="exam-paper-issue">{candidate.issues.join("；")}</small> : null}
                </td>
                <td>
                  <select value={draft.chapterId ?? "ch1"} aria-label={`第 ${candidate.number} 题章节`}
                    onChange={(event) => {
                      const chapterId = event.target.value;
                      // 换章节后原知识点肯定不属于新章节，必须清空重选
                      updateEdit(candidate.number, { chapterId, knowledgePointId: "" });
                    }}>
                    {COURSE_CHAPTERS.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
                  </select>
                  {confidence > 0 && candidate.chapterId === (draft.chapterId ?? candidate.chapterId)
                    ? <small className="exam-paper-confidence">判断依据 {confidence}%</small> : null}
                </td>
                <td>
                  <select value={draft.knowledgePointId ?? ""} aria-label={`第 ${candidate.number} 题知识点`}
                    onChange={(event) => updateEdit(candidate.number, { knowledgePointId: event.target.value })}>
                    <option value="">未指定</option>
                    {points.map((point) => <option key={point.id} value={point.id}>{point.title}</option>)}
                  </select>
                </td>
                <td>
                  <input value={draft.answer ?? ""} aria-label={`第 ${candidate.number} 题答案`}
                    onChange={(event) => updateEdit(candidate.number, { answer: event.target.value })} />
                </td>
                <td className="exam-paper-origin">
                  {candidate.origin}
                  {candidate.pageNo ? <small>第 {candidate.pageNo} 页</small> : null}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>

      <div className="exam-paper-actions">
        <button type="button" className="primary-button" disabled={committing || selected.size === 0} onClick={handleCommit}>
          {committing ? "正在入库…" : `把勾选的 ${selected.size} 题存入题库`}
        </button>
        <button type="button" className="ghost-button" onClick={() => { setCandidates(null); setActivePaper(null); setCommitResult(null); }}>
          关闭复核
        </button>
        {commitResult ? <span role="status" className="exam-paper-commit-result">
          已入库 {commitResult.imported} 题{commitResult.skipped ? `，跳过重复 ${commitResult.skipped} 题` : ""}
          {commitResult.errors?.length ? `，${commitResult.errors.length} 题有误` : ""}
        </span> : null}
      </div>

      {commitResult?.errors?.length ? <ul className="exam-paper-errors">
        {commitResult.errors.map((item) => <li key={item.index}>第 {item.index + 1} 题：{item.message}</li>)}
      </ul> : null}
    </div> : null}
  </section>;
}
