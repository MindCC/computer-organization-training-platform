/**
 * 考研真题 · 学生刷题页（2026-10-15）
 *
 * 老师原话是「题库里做一个考研真题的部分，串联知识点」——使用者是**学生**，
 * 所以这是学生侧的刷题页：按章节/知识点挑题、作答、即时看对错与解析，
 * 错了可以点回对应的课程实验补课，也能翻原卷看上下文。
 *
 * 安全前提（服务端保证）：列题响应里没有答案与解析，答案只在提交后返回。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle, Exam, FileText, MagnifyingGlass, WarningCircle, XCircle } from "@phosphor-icons/react";
import { api } from "../apiClient.js";
import { COURSE_CHAPTERS } from "../courseChapters.js";
import { knowledgePointsByChapter } from "../knowledgePoints.js";
import "./examPractice.css";

const TYPE_LABELS = { choice: "单选", truefalse: "判断", fill: "填空", short_answer: "简答" };

function submissionId(questionId) {
  // 幂等键：同一题的同一次作答只记一次，重试不会重复计数
  return `exam-${questionId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function ExamPracticePage({ onOpenChallenge }) {
  const [data, setData] = useState({ questions: [], stats: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ chapterId: "", knowledgePointId: "", keyword: "" });
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const [graded, setGraded] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [paper, setPaper] = useState(null);
  const [papers, setPapers] = useState([]);
  const [papersOpen, setPapersOpen] = useState(false);

  const load = useCallback(async (next = filters) => {
    setLoading(true); setError("");
    try {
      const body = await api.examPractice(next);
      setData({ questions: body.questions ?? [], stats: body.stats ?? null });
      setIndex(0); setDraft(""); setGraded(null);
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [filters]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const questions = data.questions;
  const current = questions[index] ?? null;
  const stats = data.stats;

  // 知识点下拉只列出当前筛选章节下的知识点（未选章节则列全部）
  const pointOptions = useMemo(() => {
    if (filters.chapterId) return knowledgePointsByChapter(filters.chapterId);
    return COURSE_CHAPTERS.flatMap((chapter) => knowledgePointsByChapter(chapter.id));
  }, [filters.chapterId]);

  async function submit() {
    if (!current || submitting) return;
    const answer = draft.trim();
    if (!answer) { setError("请先作答再提交"); return; }
    setSubmitting(true); setError("");
    try {
      const result = await api.submitExamAnswer({
        questionId: current.id, answer, clientSubmissionId: submissionId(current.id),
      });
      setGraded(result);
      // 刷新统计数据（答对/答错都会变）
      const refreshed = await api.examPractice(filters);
      setData({ questions: refreshed.questions ?? [], stats: refreshed.stats ?? null });
    } catch (failure) { setError(failure.message); }
    finally { setSubmitting(false); }
  }

  function goNext() {
    setDraft(""); setGraded(null);
    setIndex((value) => Math.min(value + 1, Math.max(questions.length - 1, 0)));
  }

  async function openPapers() {
    setPapersOpen(true);
    if (papers.length) return;
    try {
      const body = await api.examPapers();
      setPapers(body.papers ?? []);
    } catch (failure) { setError(failure.message); }
  }

  async function openPaper(id) {
    try {
      const body = await api.examPaper(id);
      setPaper(body.paper ?? null);
    } catch (failure) { setError(failure.message); }
  }

  return <div className="exam-practice" data-testid="exam-practice">
    <header className="section-panel exam-practice-head">
      <div>
        <span className="eyebrow">POSTGRADUATE EXAM / 408</span>
        <h1><Exam size={25} />考研真题</h1>
        <p>按章节或知识点挑题练习，提交后立即看对错与解析；每题都标注它出自哪张卷、对应哪个知识点，错了可以直接回到课程实验补一遍。</p>
      </div>
      <div className="exam-practice-kpis">
        <div><small>可练题数</small><strong>{stats?.totalAvailable ?? 0}</strong></div>
        <div><small>已练</small><strong>{stats?.answered ?? 0}</strong></div>
        <div><small>正确率</small><strong>{stats ? Math.round((stats.accuracy ?? 0) * 100) : 0}%</strong></div>
        <button type="button" className="ghost-button" onClick={openPapers}><FileText size={16} />看原卷</button>
      </div>
    </header>

    <section className="section-panel exam-practice-filters" aria-label="真题筛选">
      <label>章节<select value={filters.chapterId} onChange={(event) => {
        const chapterId = event.target.value;
        const next = { chapterId, knowledgePointId: "", keyword: filters.keyword };
        setFilters(next); load(next);
      }}>
        <option value="">全部章节</option>
        {COURSE_CHAPTERS.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
      </select></label>
      <label>知识点<select value={filters.knowledgePointId} onChange={(event) => {
        const next = { ...filters, knowledgePointId: event.target.value };
        setFilters(next); load(next);
      }}>
        <option value="">全部知识点</option>
        {pointOptions.map((point) => <option key={point.id} value={point.id}>{point.title}</option>)}
      </select></label>
      <label>关键词<input value={filters.keyword} placeholder="题干包含…"
        onChange={(event) => setFilters({ ...filters, keyword: event.target.value })}
        onKeyDown={(event) => { if (event.key === "Enter") load(filters); }} /></label>
      <button type="button" className="primary-button" onClick={() => load(filters)}><MagnifyingGlass size={16} />筛选</button>
    </section>

    {error ? <p className="kb-error" role="alert">{error}</p> : null}

    {loading ? <p className="section-panel" role="status">正在加载题目…</p>
      : questions.length === 0 ? <section className="section-panel exam-practice-empty">
        <p>当前条件下没有可练的真题。</p>
        <p className="hint">真题由教师在「知识库 → 历年真题卷」中提取并公开；如果这里是空的，说明还没有公开的真题。</p>
      </section>
        : <div className="exam-practice-workspace">
          <aside className="section-panel exam-practice-list" aria-label="题目列表">
            <h2>题目（{questions.length}）</h2>
            <ol>
              {questions.map((question, position) => <li key={question.id}>
                <button type="button" className={position === index ? "is-active" : ""}
                  aria-current={position === index ? "true" : undefined}
                  onClick={() => { setIndex(position); setDraft(""); setGraded(null); }}>
                  <span className="exam-practice-no">{position + 1}</span>
                  <span className="exam-practice-brief">
                    {question.stem.slice(0, 34)}{question.stem.length > 34 ? "…" : ""}
                    <small>{question.chapterTitle}{question.knowledgePointTitle ? ` · ${question.knowledgePointTitle}` : ""}</small>
                  </span>
                  {question.result ? (question.result.correct
                    ? <CheckCircle size={17} className="is-right" weight="fill" />
                    : <XCircle size={17} className="is-wrong" weight="fill" />) : null}
                </button>
              </li>)}
            </ol>
          </aside>

          <article className="section-panel exam-practice-question">
            {current ? <>
              <div className="exam-practice-meta">
                <span className="exam-practice-chip">{TYPE_LABELS[current.type] ?? current.type}</span>
                <span className="exam-practice-chip">{current.chapterTitle}</span>
                {current.knowledgePointTitle ? <span className="exam-practice-chip is-point">{current.knowledgePointTitle}</span> : null}
                <span className="exam-practice-origin">{current.origin}</span>
              </div>
              <h2 className="exam-practice-stem">{current.stem}</h2>

              {current.type === "choice" ? <div className="exam-practice-options" role="group" aria-label="选择答案">
                {current.options.map((option) => <button key={option} type="button"
                  className={draft === option ? "is-picked" : ""}
                  aria-pressed={draft === option}
                  disabled={Boolean(graded)}
                  onClick={() => setDraft(option)}>{option}</button>)}
              </div> : current.type === "truefalse" ? <div className="exam-practice-options">
                {["正确", "错误"].map((option) => <button key={option} type="button"
                  className={draft === option ? "is-picked" : ""}
                  aria-pressed={draft === option}
                  disabled={Boolean(graded)}
                  onClick={() => setDraft(option)}>{option}</button>)}
              </div> : <textarea className="exam-practice-input" rows={3} value={draft}
                aria-label="作答" placeholder="写下你的答案" disabled={Boolean(graded)}
                onChange={(event) => setDraft(event.target.value)} />}

              <div className="exam-practice-actions">
                {graded ? <button type="button" className="primary-button" onClick={goNext}
                  disabled={index >= questions.length - 1}>下一题<ArrowRight size={15} /></button>
                  : <button type="button" className="primary-button" disabled={!draft.trim() || submitting} onClick={submit}>
                    {submitting ? "正在判分…" : "提交答案"}</button>}
              </div>

              {graded ? <div className={`exam-practice-result ${graded.correct ? "is-right" : "is-wrong"}`} role="status">
                <strong>{graded.correct ? `回答正确（+${graded.earned} 分）` : `回答错误（得 ${graded.earned}/${graded.max} 分）`}</strong>
                <p><b>参考答案：</b>{graded.referenceAnswer}</p>
                {graded.analysis ? <p><b>解析：</b>{graded.analysis}</p> : null}
                <p className="exam-practice-source">出处：{graded.origin}</p>
                {graded.knowledgePointTitle ? <p className="exam-practice-next">
                  <WarningCircle size={15} /> 这道题考的是「{graded.knowledgePointTitle}」。
                  {!graded.correct && graded.challengeIds?.length && onOpenChallenge
                    ? <button type="button" className="inline-link" onClick={() => onOpenChallenge(graded.challengeIds[0])}>
                      回到相关实验补一遍<ArrowRight size={13} /></button>
                    : null}
                </p> : null}
              </div> : null}
            </> : <p>请从左侧选择一道题。</p>}
          </article>
        </div>}

    {papersOpen ? <section className="section-panel exam-practice-papers" data-testid="exam-papers">
      <div className="section-heading">
        <div><h2>历年真题原卷</h2><small>只读浏览；题目就是从这些卷子里提取出来的。</small></div>
        <button type="button" className="ghost-button" onClick={() => { setPapersOpen(false); setPaper(null); }}>收起</button>
      </div>
      {papers.length === 0 ? <p className="hint">还没有收录真题卷。</p>
        : <ul className="exam-practice-paper-list">
          {papers.map((item) => <li key={item.id}>
            <button type="button" className={paper?.id === item.id ? "is-active" : ""} onClick={() => openPaper(item.id)}>
              <FileText size={16} />
              <span>{item.title}</span>
              <small>{item.paperYear ? `${item.paperYear} 年` : "年份未标注"} · {item.chunkCount} 段</small>
            </button>
          </li>)}
        </ul>}
      {paper ? <div className="exam-practice-paper-body">
        <h3>{paper.title}</h3>
        {(paper.chunks ?? []).map((chunk) => <p key={chunk.id}>
          {chunk.pageNo ? <small className="exam-practice-page">第 {chunk.pageNo} 页</small> : null}
          {chunk.content}
        </p>)}
      </div> : null}
    </section> : null}
  </div>;
}
