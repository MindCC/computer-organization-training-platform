/**
 * 考研真题 · 学生刷题（2026-10-15，按「刷题软件」的信息架构重做）
 *
 * 结构借鉴常见备考软件：
 *   home     首页仪表盘：总进度环 + 未做题/错题数/正确率/累计练习天数 + 功能入口 + 两个二级入口
 *   papers   真题套卷：按卷（年份）折叠分组，每卷显示「已练/总数」进度
 *   topics   专项练习：按章节折叠分组，内含各知识点及其进度
 *   practice 答题：单题作答 → 判分 → 解析 → 出处 → 知识点回跳
 *
 * 安全前提（服务端保证）：列题响应里没有答案与解析，答案只在提交判分后返回；
 * 学生只能看到 is_shared=1 的真题。这里不做任何"提前拿答案"的优化。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft, ArrowRight, Bookmark, CaretDown, CheckCircle, Exam, FileText,
  Keyboard, MagnifyingGlass, Star, Target, WarningCircle, XCircle,
} from "@phosphor-icons/react";
import { api } from "../apiClient.js";
import { COURSE_CHAPTERS } from "../courseChapters.js";
import { knowledgePointsByChapter } from "../knowledgePoints.js";
import "./examPractice.css";

const TYPE_LABELS = { choice: "单选", truefalse: "判断", fill: "填空", short_answer: "简答" };
const CHAPTER_TITLE = new Map(COURSE_CHAPTERS.map((chapter) => [chapter.id, chapter.title]));

function submissionId(questionId) {
  // 幂等键：同一次作答只记一次，网络重试不会重复计数
  return `exam-${questionId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function percent(done, total) {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

/** 环形进度：进度感是这个页面的核心，所以用 SVG 画而不是进度条凑合。 */
function ProgressRing({ value = 0, size = 132, label = "已完成" }) {
  const radius = (size - 16) / 2;
  const circumference = 2 * Math.PI * radius;
  const dash = Math.max(0, Math.min(1, value / 100)) * circumference;
  return <div className="ep-ring" style={{ width: size, height: size }}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label} ${value}%`}>
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e6edf6" strokeWidth="10" />
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="url(#ep-ring-grad)" strokeWidth="10"
        strokeLinecap="round" strokeDasharray={`${dash} ${circumference}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <defs><linearGradient id="ep-ring-grad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#4f8ef7" /><stop offset="100%" stopColor="#7c5cff" />
      </linearGradient></defs>
    </svg>
    <div className="ep-ring-text"><strong>{value}%</strong><small>{label}</small></div>
  </div>;
}

export function ExamPracticePage({ onOpenChallenge, onOpenKnowledgePoint }) {
  const [view, setView] = useState("home"); // home | papers | topics | practice | wrong | history | papers-read | favorites
  const [data, setData] = useState({ questions: [], stats: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scope, setScope] = useState(null);       // {type:'paper'|'topic'|'all'|'wrong'|'favorites', ...}
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const [graded, setGraded] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [papers, setPapers] = useState([]);
  const [paperBody, setPaperBody] = useState(null);
  const [keyword, setKeyword] = useState("");

  const load = useCallback(async (params = {}, nextView) => {
    setLoading(true); setError("");
    try {
      const body = await api.examPractice(params);
      setData({ questions: body.questions ?? [], stats: body.stats ?? null });
      setIndex(0); setDraft(""); setGraded(null);
      if (nextView) setView(nextView);
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const stats = data.stats;
  const questions = data.questions;
  const current = questions[index] ?? null;
  const overall = stats ? percent(stats.answered, stats.totalAvailable) : 0;

  /**
   * 「知识点串联」入口：直接跳到知识库的课程知识图谱并定位到知识点。
   * 优先定位当前正在做的题的知识点；否则落到列表里第一个带知识点的题，
   * 再退到已练过的知识点 —— 这样点进来一定能看到图谱上有概念被高亮。
   */
  function startKnowledgePoints() {
    const fromCurrent = current?.knowledgePointId;
    const fromList = questions.find((question) => question.knowledgePointId)?.knowledgePointId;
    const fromStats = (stats?.byKnowledgePoint ?? []).find((row) => row.knowledgePointId)?.knowledgePointId;
    const target = fromCurrent || fromList || fromStats;
    if (target) { openKnowledgePoint(target); return; }
    setError("还没有可串联的知识点：先练几道真题，或让老师录入带知识点的真题。");
  }

  async function loadPapers() {
    try {
      const body = await api.examPapers();
      setPapers(body.papers ?? []);
    } catch (failure) { setError(failure.message); }
  }

  /** 进入某份卷子：服务端返回全部共享真题，这里按来源文档精确筛出该卷的题 */
  async function startPaper(paper) {
    setScope({ type: "paper", ...paper });
    setLoading(true); setError("");
    try {
      const body = await api.examPractice({});
      const list = (body.questions ?? []).filter((question) => question.sourceDocumentId === paper.documentId);
      setData({ questions: list, stats: body.stats ?? null });
      setIndex(0); setDraft(""); setGraded(null);
      setView("practice");
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }

  async function startTopic(point, chapterId) {
    setScope({ type: "topic", knowledgePointId: point.id, title: point.title, chapterId });
    await load({ knowledgePointId: point.id }, "practice");
  }

  async function startAll() {
    setScope({ type: "all" });
    await load({}, "practice");
  }

  async function startWrong() {
    setScope({ type: "wrong" });
    // 错题强化：取全部题目后只保留最近一次答错的（服务端不返回答案，只返回对错）
    const body = await api.examPractice({});
    const list = (body.questions ?? []).filter((question) => question.result && !question.result.correct);
    setData({ questions: list, stats: body.stats ?? null });
    setIndex(0); setDraft(""); setGraded(null);
    setView("practice");
  }

  /** 收藏夹：只取收藏的题（服务端按 ids 精确过滤） */
  async function startFavorites() {
    setScope({ type: "favorites" });
    setLoading(true); setError("");
    try {
      const body = await api.examFavorites();
      setData({ questions: body.questions ?? [], stats: body.stats ?? null });
      setIndex(0); setDraft(""); setGraded(null);
      setView("practice");
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }

  /** 收藏 / 取消收藏当前题（就地更新，不整页刷新） */
  async function toggleFavorite(question) {
    if (!question) return;
    try {
      const result = await api.toggleExamFavorite(question.id, !question.favorited);
      setData((prev) => ({
        ...prev,
        questions: prev.questions.map((item) => item.id === question.id ? { ...item, favorited: result.favorited } : item),
        stats: prev.stats ? { ...prev.stats, favorites: result.total } : prev.stats,
      }));
    } catch (failure) { setError(failure.message); }
  }

  /** 知识点串联：跳到知识库图谱并定位到该题的知识点 */
  function openKnowledgePoint(kpId) {
    if (!kpId || !onOpenKnowledgePoint) return;
    onOpenKnowledgePoint(kpId);
  }

  async function submit() {
    if (!current || submitting) return;
    const answer = draft.trim();
    if (!answer) { setError("请先作答再提交"); return; }
    setSubmitting(true); setError("");
    try {
      const result = await api.submitExamAnswer({ questionId: current.id, answer, clientSubmissionId: submissionId(current.id) });
      setGraded(result);
      // 只刷新统计，不动当前题目顺序（否则做着做着手里的题会跳走）
      const refreshed = await api.examPractice({});
      setData((prev) => ({ ...prev, stats: refreshed.stats ?? null }));
    } catch (failure) { setError(failure.message); }
    finally { setSubmitting(false); }
  }

  function goNext() {
    setDraft(""); setGraded(null);
    setIndex((value) => Math.min(value + 1, Math.max(questions.length - 1, 0)));
  }

  async function openPaperBody(paper) {
    try {
      const body = await api.examPaper(paper.id);
      setPaperBody(body.paper ?? null);
    } catch (failure) { setError(failure.message); }
  }

  const topicGroups = useMemo(() => COURSE_CHAPTERS.map((chapter) => ({
    chapterId: chapter.id,
    title: chapter.title,
    points: knowledgePointsByChapter(chapter.id),
  })).filter((group) => group.points.length), []);

  /** 每个章节/知识点已有的真题数：专项练习要让学生看得出哪里「有题可练」。 */
  const availability = useMemo(() => {
    const byChapter = new Map();
    const byPoint = new Map();
    for (const question of questions) {
      byChapter.set(question.chapterId, (byChapter.get(question.chapterId) ?? 0) + 1);
      if (question.knowledgePointId) byPoint.set(question.knowledgePointId, (byPoint.get(question.knowledgePointId) ?? 0) + 1);
    }
    return { byChapter, byPoint };
  }, [questions]);

  const statOfPoint = (pointId) => (stats?.byKnowledgePoint ?? []).find((row) => row.knowledgePointId === pointId);
  const statOfChapter = (chapterId) => (stats?.byChapter ?? []).find((row) => row.chapterId === chapterId);

  function toggleGroup(id) {
    setOpenGroups((current2) => {
      const next = new Set(current2);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function backHome() {
    setView("home"); setScope(null); setGraded(null); setDraft("");
    load();
  }

  /* ---------------- 首页仪表盘 ---------------- */
  if (view === "home") {
    return <div className="ep" data-testid="exam-practice">
      <header className="ep-hero">
        <div className="ep-hero-top">
          <span className="ep-subject"><Exam size={17} weight="fill" />计算机组成原理 · 408 真题</span>
          <button type="button" className="ep-reset" onClick={backHome}>刷新进度</button>
        </div>
        <div className="ep-hero-main">
          <ProgressRing value={overall} />
          <div className="ep-hero-nums">
            <p className="ep-hero-line"><strong>{stats?.answered ?? 0}</strong> / {stats?.totalAvailable ?? 0} 题<span className="ep-hero-pct">{overall}% 已完成</span></p>
            <div className="ep-hero-bar"><i style={{ width: `${overall}%` }} /></div>
          </div>
        </div>
        <div className="ep-hero-stats">
          <div><strong>{Math.max(0, (stats?.totalAvailable ?? 0) - (stats?.answered ?? 0))}</strong><small>未做题</small></div>
          <div><strong>{stats?.wrong ?? 0}</strong><small>错题数</small></div>
          <div><strong>{stats ? Math.round((stats.accuracy ?? 0) * 100) : 0}%</strong><small>正确率</small></div>
          <div><strong>{stats?.practiceDayCount ?? stats?.streakDays ?? 0}</strong><small>累计练习天数</small></div>
        </div>
      </header>

      {error ? <p className="kb-error" role="alert">{error}</p> : null}

      <nav className="ep-quick" aria-label="快捷入口">
        <button type="button" onClick={() => setView("history")}><span className="ep-quick-icon is-blue"><Keyboard size={22} /></span>做题记录</button>
        <button type="button" onClick={() => { loadPapers(); setView("papers-read"); }}><span className="ep-quick-icon is-pink"><Bookmark size={22} /></span>真题原卷</button>
        <button type="button" onClick={startFavorites}><span className="ep-quick-icon is-violet"><Star size={22} weight={stats?.favorites ? "fill" : "regular"} /></span>试题收藏{stats?.favorites ? ` · ${stats.favorites}` : ""}</button>
        <button type="button" onClick={startKnowledgePoints}><span className="ep-quick-icon is-amber">A</span>知识点串联</button>
      </nav>

      <section className="ep-tip">
        <div>
          <strong>考研真题这样练！</strong>
          <small>先按套卷刷一遍找感觉，再用专项练习补薄弱知识点。每题都标了出处与知识点，答错可以回到课程实验重做一遍。</small>
        </div>
        <button type="button" className="primary-button" onClick={startAll} disabled={(stats?.totalAvailable ?? 0) === 0}>开始练题</button>
      </section>

      <div className="ep-entries">
        <button type="button" className="ep-entry is-paper" onClick={() => { loadPapers(); setView("papers"); }}>
          <div><strong>真题套卷</strong><small>历年汇总、按卷练习</small></div>
          <span className="ep-entry-mark"><FileText size={26} /></span>
        </button>
        <button type="button" className="ep-entry is-topic" onClick={() => load({}, "topics")}>
          <div><strong>专项练习</strong><small>按章节知识点强化</small></div>
          <span className="ep-entry-mark"><Target size={26} /></span>
        </button>
      </div>
    </div>;
  }

  /* ---------------- 真题套卷 ---------------- */
  if (view === "papers") {
    // 进度来自 stats.papers（含 total/answered，服务端按来源文档聚合），
    // 不要用 /exam-papers 的文档列表——那个只有 id，没有进度，会显示成「0% ｜ /」。
    const paperProgress = stats?.papers ?? [];
    return <div className="ep" data-testid="exam-practice">
      <button type="button" className="ep-back" onClick={backHome}><ArrowLeft size={16} />返回</button>
      <h1 className="ep-title">真题套卷</h1>
      <p className="ep-subtitle">按卷练习，每卷显示已完成进度。卷子原文可在「真题原卷」中只读查看。</p>
      {paperProgress.length === 0 ? <section className="section-panel ep-empty">
        <p>还没有可练的套卷。</p>
        <p className="hint">真题卷由教师在「知识库 → 历年真题卷」上传并提取；题库专题里自编对标题不计入套卷。</p>
      </section> : <section className="section-panel ep-group">
        <header className="ep-group-head"><h2>历年真题</h2><span>{paperProgress.length} 套</span></header>
        <ul className="ep-rows">
          {paperProgress.map((paper) => {
            const done = percent(paper.answered, paper.total);
            return <li key={paper.documentId}>
              <button type="button" onClick={() => startPaper(paper)}>
                <span className="ep-row-main">
                  <strong>{paper.paperYear ? `${paper.paperYear} 年 · ` : ""}{paper.title}</strong>
                  <span className="ep-row-bar"><i style={{ width: `${done}%` }} /></span>
                  <small>{done}% ｜ {paper.answered}/{paper.total} 题</small>
                </span>
                <span className={`ep-row-tag ${paper.answered ? "is-doing" : ""}`}>{paper.answered ? "练习中" : "待练习"}</span>
                <ArrowRight size={16} className="ep-row-arrow" />
              </button>
            </li>;
          })}
        </ul>
      </section>}
    </div>;
  }

  /* ---------------- 真题原卷（只读） ---------------- */
  if (view === "papers-read") {
    return <div className="ep" data-testid="exam-practice">
      <button type="button" className="ep-back" onClick={backHome}><ArrowLeft size={16} />返回</button>
      <h1 className="ep-title">真题原卷</h1>
      <p className="ep-subtitle">只读浏览；题目就是从这些卷子里提取出来的，做题时可以对着卷子看上下文。</p>
      <section className="section-panel ep-group" data-testid="exam-papers">
        {papers.length === 0 ? <p className="hint">还没有收录真题卷。</p>
          : <ul className="ep-rows">
            {papers.map((paper) => <li key={paper.id}>
              <button type="button" className={paperBody?.id === paper.id ? "is-active" : ""} onClick={() => openPaperBody(paper)}>
                <span className="ep-row-main">
                  <strong>{paper.title}</strong>
                  <small>{paper.paperYear ? `${paper.paperYear} 年` : "年份未标注"} · {paper.chunkCount} 段</small>
                </span>
                <FileText size={16} className="ep-row-arrow" />
              </button>
            </li>)}
          </ul>}
      </section>
      {paperBody ? <section className="section-panel ep-paper-body">
        <h2>{paperBody.title}</h2>
        {(paperBody.chunks ?? []).map((chunk) => <p key={chunk.id}>
          {chunk.pageNo ? <small className="ep-page">第 {chunk.pageNo} 页</small> : null}{chunk.content}
        </p>)}
      </section> : null}
    </div>;
  }

  /* ---------------- 专项练习 ---------------- */
  if (view === "topics") {
    const totalAvailable = stats?.totalAvailable ?? questions.length;
    return <div className="ep" data-testid="exam-practice">
      <button type="button" className="ep-back" onClick={backHome}><ArrowLeft size={16} />返回</button>
      <h1 className="ep-title">专项练习</h1>
      <p className="ep-subtitle">按章节展开，选一个知识点强化。每个知识点标注已有真题数，灰色表示该知识点暂时没有题目。共 {totalAvailable} 题。</p>
      <div className="ep-topics">
        {topicGroups.map((group) => {
          const open = openGroups.has(group.chapterId);
          const chapterStat = statOfChapter(group.chapterId);
          const total = availability.byChapter.get(group.chapterId) ?? 0;
          const doneCount = chapterStat?.answered ?? 0;
          const rightCount = chapterStat?.correct ?? 0;
          const groupMeta = total === 0 ? "暂无题目" : doneCount ? `共 ${total} 题 · 已练 ${doneCount} · 正确 ${rightCount}` : `共 ${total} 题 · 未练`;
          return <section key={group.chapterId} className={`section-panel ep-group${total === 0 ? " is-empty" : ""}`}>
            <button type="button" className="ep-group-toggle" onClick={() => toggleGroup(group.chapterId)} aria-expanded={open}>
              <span className="ep-group-name">{group.title}</span>
              <span className="ep-group-meta" data-testid="ep-group-meta">{groupMeta}</span>
              <CaretDown size={16} className={open ? "is-open" : ""} />
            </button>
            {open ? <ul className="ep-rows">
              {group.points.map((point) => {
                const stat = statOfPoint(point.id);
                const total2 = availability.byPoint.get(point.id) ?? 0;
                const done = stat?.answered ?? 0;
                const accuracy = done ? Math.round((stat.correct / done) * 100) : 0;
                const empty = total2 === 0;
                return <li key={`${group.chapterId}:${point.id}`}>
                  <button type="button" disabled={empty} className={empty ? "is-empty" : ""} onClick={() => startTopic(point, group.chapterId)}>
                    <span className="ep-row-main">
                      <strong>{point.title}</strong>
                      {done ? <span className="ep-row-bar is-thin"><i style={{ width: `${accuracy}%` }} /></span> : null}
                      <small>{empty ? "该知识点暂无真题" : done ? `共 ${total2} 题 · 已练 ${done} · 正确率 ${accuracy}%` : `共 ${total2} 题 · 未练过 · 点击开始`}</small>
                    </span>
                    <span className={`ep-row-tag ${done ? "is-doing" : ""}${empty ? " is-empty" : ""}`}>{empty ? "无题" : done ? "继续" : "待练习"}</span>
                    <ArrowRight size={16} className="ep-row-arrow" />
                  </button>
                </li>;
              })}
            </ul> : null}
          </section>;
        })}
      </div>
    </div>;
  }

  /* ---------------- 做题记录 ---------------- */
  if (view === "history") {
    const done = questions.filter((question) => question.result);
    return <div className="ep" data-testid="exam-practice">
      <button type="button" className="ep-back" onClick={backHome}><ArrowLeft size={16} />返回</button>
      <h1 className="ep-title">做题记录</h1>
      <p className="ep-subtitle">已练 {stats?.answered ?? 0} 题，正确 {stats?.correct ?? 0} 题，错题 {stats?.wrong ?? 0} 题。</p>
      <section className="section-panel ep-group">
        {done.length === 0 ? <p className="hint">还没有练习记录，先去练几题吧。</p>
          : <ul className="ep-rows">
            {done.map((question) => <li key={question.id}>
              <div className="ep-row-static">
                <span className="ep-row-main">
                  <strong>{question.stem.slice(0, 48)}{question.stem.length > 48 ? "…" : ""}</strong>
                  <small>{question.chapterTitle}{question.knowledgePointTitle ? ` · ${question.knowledgePointTitle}` : ""} · {question.origin}</small>
                </span>
                {question.result.correct
                  ? <CheckCircle size={18} weight="fill" className="is-right" />
                  : <XCircle size={18} weight="fill" className="is-wrong" />}
              </div>
            </li>)}
          </ul>}
      </section>
    </div>;
  }

  /* ---------------- 答题 ---------------- */
  const scopeTitle = scope?.type === "paper" ? scope.title
    : scope?.type === "topic" ? scope.title
      : scope?.type === "wrong" ? "错题强化"
        : scope?.type === "favorites" ? "试题收藏" : "全部真题";

  const emptyText = scope?.type === "wrong" ? "目前没有错题，保持住。"
    : scope?.type === "favorites" ? "还没有收藏的题目。做题时点右上角「收藏」，之后就能在这里集中复习。"
      : "当前条件下没有可练的真题。";

  return <div className="ep" data-testid="exam-practice">
    <div className="ep-practice-head">
      <button type="button" className="ep-back" onClick={backHome}><ArrowLeft size={16} />返回</button>
      <span className="ep-scope">{scopeTitle}</span>
      <span className="ep-position">{questions.length ? `${index + 1} / ${questions.length}` : "0 / 0"}</span>
    </div>

    {loading ? <p className="section-panel" role="status">正在加载题目…</p>
      : questions.length === 0 ? <section className="section-panel ep-empty">
        <p>{emptyText}</p>
        <button type="button" className="ghost-button" onClick={backHome}>返回首页</button>
      </section>
        : <div className="ep-practice-grid">
          <aside className="section-panel ep-practice-list" aria-label="题目列表">
            <div className="ep-list-search">
              <MagnifyingGlass size={15} />
              <input value={keyword} placeholder="在本次练习中筛选题干"
                onChange={(event) => setKeyword(event.target.value)} aria-label="筛选题干" />
            </div>
            <ol>
              {/* 先过滤再 map：让每个渲染出的子元素都带上稳定 key（不要在 map 里返回 null） */}
              {questions
                .map((question, position) => ({ question, position }))
                .filter(({ question }) => !keyword || question.stem.includes(keyword))
                .map(({ question, position }) => <li key={question.id}>
                  <button type="button" className={position === index ? "is-active" : ""}
                    aria-current={position === index ? "true" : undefined}
                    onClick={() => { setIndex(position); setDraft(""); setGraded(null); }}>
                    <span className="ep-no">{position + 1}</span>
                    <span className="ep-brief">{question.stem.slice(0, 28)}{question.stem.length > 28 ? "…" : ""}
                      <small>{CHAPTER_TITLE.get(question.chapterId) ?? question.chapterId}</small></span>
                    {question.result ? (question.result.correct
                      ? <CheckCircle size={16} weight="fill" className="is-right" />
                      : <XCircle size={16} weight="fill" className="is-wrong" />) : null}
                  </button>
                </li>)}
            </ol>
          </aside>

          <article className="section-panel ep-question">
            {current ? <>
              <div className="ep-meta">
                <span className="ep-chip">{TYPE_LABELS[current.type] ?? current.type}</span>
                <span className="ep-chip">{current.chapterTitle}</span>
                {current.knowledgePointTitle
                  ? <button type="button" className="ep-chip is-point is-link" title="在知识图谱中查看这个知识点"
                    onClick={() => openKnowledgePoint(current.knowledgePointId)}>{current.knowledgePointTitle} ↗</button>
                  : null}
                <span className="ep-origin">{current.origin}</span>
                <button type="button" className="ep-star" aria-pressed={Boolean(current.favorited)}
                  title={current.favorited ? "取消收藏" : "收藏这道题"}
                  onClick={() => toggleFavorite(current)}>
                  <Star size={16} weight={current.favorited ? "fill" : "regular"} />
                  {current.favorited ? "已收藏" : "收藏"}
                </button>
              </div>
              <h2 className="ep-stem">{current.stem}</h2>

              {current.type === "choice" ? <div className="ep-options" role="group" aria-label="选择答案">
                {current.options.map((option) => <button key={option} type="button"
                  className={draft === option ? "is-picked" : ""} aria-pressed={draft === option}
                  disabled={Boolean(graded)} onClick={() => setDraft(option)}>{option}</button>)}
              </div> : current.type === "truefalse" ? <div className="ep-options">
                {["正确", "错误"].map((option) => <button key={option} type="button"
                  className={draft === option ? "is-picked" : ""} aria-pressed={draft === option}
                  disabled={Boolean(graded)} onClick={() => setDraft(option)}>{option}</button>)}
              </div> : <textarea className="ep-input" rows={3} value={draft} aria-label="作答"
                placeholder="写下你的答案" disabled={Boolean(graded)}
                onChange={(event) => setDraft(event.target.value)} />}

              <div className="ep-actions">
                {graded ? <button type="button" className="primary-button" onClick={goNext}
                  disabled={index >= questions.length - 1}>下一题<ArrowRight size={15} /></button>
                  : <button type="button" className="primary-button" disabled={!draft.trim() || submitting} onClick={submit}>
                    {submitting ? "正在判分…" : "提交答案"}</button>}
              </div>

              {graded ? <div className={`ep-result ${graded.correct ? "is-right" : "is-wrong"}`} role="status">
                <strong>{graded.correct ? `回答正确（+${graded.earned} 分）` : `回答错误（得 ${graded.earned}/${graded.max} 分）`}</strong>
                <p><b>参考答案：</b>{graded.referenceAnswer}</p>
                {graded.analysis ? <p><b>解析：</b>{graded.analysis}</p> : null}
                <p className="ep-source">出处：{graded.origin}</p>
                {graded.knowledgePointTitle ? <p className="ep-next">
                  <WarningCircle size={15} />这道题考的是「{graded.knowledgePointTitle}」。
                  {!graded.correct && graded.challengeIds?.length && onOpenChallenge
                    ? <button type="button" className="inline-link" onClick={() => onOpenChallenge(graded.challengeIds[0])}>
                      回到相关实验补一遍<ArrowRight size={13} /></button>
                    : null}
                </p> : null}
              </div> : null}
            </> : <p>请从左侧选择一道题。</p>}
          </article>
        </div>}
  </div>;
}
