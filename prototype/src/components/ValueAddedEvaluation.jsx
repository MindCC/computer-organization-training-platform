import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle, ChartLineUp, PlayCircle } from '@phosphor-icons/react';
import { apiRequest } from '../apiClient.js';
import './valueAddedEvaluation.css';

const MODULE_ID = 'instruction-system';
const ROUND_TEXT = {
  pre: { title: '入阶前测', note: '测量当前基础，不显示答案与解析。' },
  post: { title: '等值后测', note: '与前测同蓝图、不同情境，检验本阶段学习增值。' },
  transfer: { title: '新情境迁移', note: '面对未见过的指令与寻址组合，先推理再作答。' },
};
const STEPS = [['pre', '前测'], ['learning', '互动学习'], ['post', '后测'], ['transfer', '迁移'], ['completed', '评价报告']];
const statusIndex = status => Math.max(0, STEPS.findIndex(([id]) => id === status));
const score = value => value == null ? '—' : value;
const createId = () => globalThis.crypto?.randomUUID?.() ?? `value-added-${Date.now()}-${Math.random().toString(36).slice(2)}`;

function useVisibleSeconds(key) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    let elapsed = 0, last = Date.now();
    const tick = () => {
      const now = Date.now();
      if (!document.hidden) elapsed += Math.max(0, now - last);
      last = now;
      setSeconds(Math.floor(elapsed / 1000));
    };
    const interval = window.setInterval(tick, 1000);
    const visibility = () => { last = Date.now(); };
    document.addEventListener('visibilitychange', visibility);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', visibility); };
  }, [key]);
  return seconds;
}

export function ValueAddedEvaluation() {
  const [evaluation, setEvaluation] = useState(undefined);
  const [answers, setAnswers] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);
  const submissionIds = useRef(new Map());
  const load = useCallback(async () => {
    const request = ++requestSequence.current;
    setError('');
    try {
      const body = await apiRequest(`/api/student/value-added/evaluations/current?moduleId=${MODULE_ID}`);
      if (request === requestSequence.current) setEvaluation(body.evaluation);
    } catch (failure) { if (request === requestSequence.current) setError(failure.message); }
  }, []);
  useEffect(() => { void load(); return () => { requestSequence.current++; }; }, [load]);
  useEffect(() => { setAnswers({}); }, [evaluation?.id, evaluation?.currentRound]);
  const visibleSeconds = useVisibleSeconds(`${evaluation?.id ?? 'none'}:${evaluation?.status ?? 'none'}`);

  async function run(action) {
    setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const start = () => run(async () => {
    const body = await apiRequest('/api/student/value-added/evaluations', { method: 'POST', body: JSON.stringify({ moduleId: MODULE_ID }) });
    setEvaluation(body.evaluation);
  });
  const openAttempt = id => run(async () => {
    const body = await apiRequest(`/api/student/value-added/evaluations/${id}`);
    setEvaluation(body.evaluation);
  });
  const finishLearning = () => run(async () => {
    const body = await apiRequest(`/api/student/value-added/evaluations/${evaluation.id}/learning`, {
      method: 'POST', body: JSON.stringify({ learningSeconds: Math.min(visibleSeconds, 14400) }),
    });
    setEvaluation(body.evaluation);
  });
  const submitRound = event => {
    event.preventDefault();
    const round = evaluation.currentRound;
    if (evaluation.questions.some(question => answers[question.id] === undefined || answers[question.id] === '')) {
      setError('请完成本卷全部题目后再提交。'); return;
    }
    const submissionKey = `${evaluation.id}:${round}`;
    if (!submissionIds.current.has(submissionKey)) submissionIds.current.set(submissionKey, createId());
    void run(async () => {
      const body = await apiRequest(`/api/student/value-added/evaluations/${evaluation.id}/rounds/${round}`, {
        method: 'POST',
        body: JSON.stringify({ answers, elapsedSeconds: Math.min(visibleSeconds, 7200), clientSubmissionId: submissionIds.current.get(submissionKey) }),
      });
      setEvaluation(body.evaluation);
    });
  };

  return <section className="value-added-evaluation" aria-label="第5章增值评价">
    <header className="value-added-hero">
      <div><span className="value-added-kicker">CHAPTER 5 · VALUE-ADDED EVALUATION</span><h2>指令系统与寻址方式 · 增值评价</h2>
        <p>同一评价蓝图、A/B 等值任务，以首次正式作答衡量变化，再用新情境检验迁移。</p></div>
      <ChartLineUp size={42} weight="duotone" />
    </header>
    {evaluation && <div className="value-added-attempt">第 {evaluation.attemptNumber} 次增值评价 · 每名学生最多 10 次</div>}
    {evaluation?.attempts?.length > 0 && <EvaluationHistory evaluation={evaluation} onOpenAttempt={openAttempt} busy={busy} />}
    {error && <p className="value-added-error" role="alert">{error}<button type="button" className="ghost-button" onClick={load}>重新读取</button></p>}
    {evaluation === undefined && !error && <p role="status" className="value-added-loading">正在读取你的评价进度…</p>}
    {evaluation === null && <section className="value-added-start">
      <h3>你将完成四个阶段</h3>
      <ol><li><strong>入阶前测 · 10 题</strong><span>覆盖指令结构与寻址计算，不提供即时解析。</span></li><li><strong>互动学习</strong><span>在指令系统演示中操作、观察和验证。</span></li><li><strong>等值后测 · 10 题</strong><span>相同能力结构与分值，全新题目情境。</span></li><li><strong>新情境迁移 · 4 题</strong><span>判断能否应用到未见过的指令组合。</span></li></ol>
      <p>正式前后测每轮仅允许提交一次；普通演示练习不会计入本次评价成绩。</p>
      <button type="button" className="primary-button" disabled={busy} onClick={start}><PlayCircle size={19} />{busy ? '正在创建…' : '开始增值评价'}</button>
    </section>}
    {evaluation && <>
      <ol className="value-added-steps" aria-label="评价进度">{STEPS.map(([id, label], index) => <li key={id} data-active={index === statusIndex(evaluation.status)} data-complete={index < statusIndex(evaluation.status)}><span>{index < statusIndex(evaluation.status) ? <CheckCircle size={17} weight="fill" /> : index + 1}</span>{label}</li>)}</ol>
      {['pre', 'post', 'transfer'].includes(evaluation.status) && <form className="value-added-form" onSubmit={submitRound}>
        <header><span>{evaluation.currentRound === 'pre' ? 'BASELINE' : evaluation.currentRound === 'post' ? 'EQUIVALENT POST-TEST' : 'TRANSFER'}</span><h3>{ROUND_TEXT[evaluation.currentRound].title}</h3><p>{ROUND_TEXT[evaluation.currentRound].note} 本卷仅首次提交计分，提交后不能修改。</p></header>
        {evaluation.questions.map((question, index) => <fieldset className="value-added-question" key={question.id} data-question-id={question.id}>
          <legend><span>第 {index + 1} 题 · {question.section} · {question.points} 分</span>{question.stem}</legend>
          {question.type === 'choice' ? <div className="value-added-options">{question.options.map((option, optionIndex) => <label key={optionIndex}><input type="radio" name={question.id} value={optionIndex} checked={answers[question.id] === optionIndex} onChange={() => setAnswers(current => ({ ...current, [question.id]: optionIndex }))} /> <span>{option}</span></label>)}</div>
            : <label className="value-added-number"><span>填写数值答案</span><input type="number" step="any" required value={answers[question.id] ?? ''} onChange={event => setAnswers(current => ({ ...current, [question.id]: event.target.value === '' ? '' : Number(event.target.value) }))} /></label>}
        </fieldset>)}
        <div className="value-added-submit"><span>已作答 {Object.keys(answers).filter(key => answers[key] !== '').length} / {evaluation.questions.length} 题 · 页面可见计时 {visibleSeconds} 秒</span><button type="submit" className="primary-button" disabled={busy}>{busy ? '正在判分…' : `提交${ROUND_TEXT[evaluation.currentRound].title}`}</button></div>
      </form>}
      {evaluation.status === 'learning' && <section className="value-added-learning">
        <header><span>GUIDED INTERACTION</span><h3>互动学习：指令系统与寻址方式</h3><p>请切换指令字段和寻址方式，观察有效地址与操作数如何形成。本阶段用于学习，不改变前后测成绩。</p></header>
        <iframe title="指令系统与寻址方式互动学习" src="/demos/addressing.html?embedded=1" allow="fullscreen" />
        <div className="value-added-learning-actions"><span>本阶段页面可见计时 {visibleSeconds} 秒</span><button type="button" className="primary-button" disabled={busy} onClick={finishLearning}>{busy ? '正在保存…' : '完成互动学习，进入等值后测'}</button></div>
      </section>}
      {evaluation.status === 'completed' && <>
        <EvaluationReport evaluation={evaluation} />
        <section className="value-added-next-attempt">
          {evaluation.attempts.length < 10
            ? <><h3>继续下一次增值评价</h3><p>新一轮使用独立的 A/B 等值前后测，本次及此前记录都会保留。</p><button type="button" className="primary-button" disabled={busy} onClick={start}>{busy ? '正在创建…' : `开始第 ${evaluation.attempts.length + 1} 次增值评价`}</button></>
            : <p>已完成 10 次正式增值评价。全部历史记录仍可查看。</p>}
        </section>
      </>}
    </>}
  </section>;
}

function EvaluationHistory({ evaluation, onOpenAttempt, busy }) {
  const statusText = { pre: '前测中', learning: '互动学习中', post: '后测中', transfer: '迁移中', completed: '已完成' };
  return <details className="value-added-history">
    <summary>历次评价记录 · 已保存 {evaluation.attempts.length} / 10 次</summary>
    <ol>{evaluation.attempts.map(attempt => <li key={attempt.id}>
      <button type="button" disabled={busy || attempt.id === evaluation.id} onClick={() => onOpenAttempt(attempt.id)} aria-current={attempt.id === evaluation.id ? 'true' : undefined}>
        <strong>第 {attempt.attemptNumber} 次 · {statusText[attempt.status] ?? attempt.status}</strong>
        <span>前测 {score(attempt.preScore)} · 后测 {score(attempt.postScore)} · 增值 {attempt.gain > 0 ? '+' : ''}{score(attempt.gain)} · 迁移 {score(attempt.transferScore)}</span>
      </button>
    </li>)}</ol>
  </details>;
}

function EvaluationReport({ evaluation }) {
  const { report } = evaluation;
  const baseline = { low: '基础巩固组', medium: '稳步发展组', high: '高基础迁移组' }[report.baselineBand];
  return <section className="value-added-report">
    <header><span>PERSONAL VALUE-ADDED REPORT</span><h3>第 {evaluation.attemptNumber} 次增值评价报告</h3><p>{report.interpretation}</p></header>
    <div className="value-added-report-metrics">
      <article><span>前测</span><strong>{score(report.preScore)}</strong><small>{baseline}</small></article>
      <article><span>后测</span><strong>{score(report.postScore)}</strong><small>等值首次正式作答</small></article>
      <article className={report.gain > 0 ? 'is-positive' : ''}><span>阶段增值</span><strong>{report.gain > 0 ? '+' : ''}{score(report.gain)}</strong><small>后测 − 前测</small></article>
      <article><span>迁移</span><strong>{score(report.transferScore)}</strong><small>{report.transferAchieved ? '达到迁移标准' : '继续巩固新情境应用'}</small></article>
    </div>
    <p className="value-added-report-note">高前测时不以“必须涨分”为唯一目标，应重点查看迁移任务；建议一周后再进行非正式保持练习。</p>
    {['pre', 'post', 'transfer'].map(round => <details className="value-added-review" key={round}>
      <summary>{ROUND_TEXT[round].title} · {evaluation.rounds[round]?.score} 分 · 查看分题反馈</summary>
      <ol>{(evaluation.rounds[round]?.results ?? []).map(result => <li key={result.questionId} className={result.correct ? 'is-correct' : 'is-wrong'}><strong>{result.correct ? '回答正确' : '需要巩固'} · {result.earned}/{result.points} 分</strong><p>{result.explanation}</p></li>)}</ol>
    </details>)}
  </section>;
}
