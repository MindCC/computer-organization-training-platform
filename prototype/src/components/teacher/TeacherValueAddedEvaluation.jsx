import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import { useVisibilityInterval } from '../../hooks/useVisibilityInterval.js';
import './teacherValueAddedEvaluation.css';

const number = value => value == null ? '—' : value;
const percent = value => value == null ? '—' : `${value}%`;
const gain = value => value == null ? '—' : `${value > 0 ? '+' : ''}${value}`;
const STATUS = { 'not-started': '未开始', pre: '前测中', learning: '互动学习中', post: '后测中', transfer: '迁移中', completed: '已完成' };
const BAND = { low: '< 60', medium: '60–79', high: '≥ 80' };
const day = value => (value ? String(value).slice(0, 10) : '—');
/** 来源文案：第 N 次 / 某日；缺失时明确写“无”。 */
const sourceText = source => source ? `第 ${source.attemptNumber} 次 · ${day(source.date)}` : '暂无';
const attemptList = numbers => (numbers?.length ? `第 ${numbers.join('、')} 次` : '—');

export function TeacherValueAddedEvaluation({ classId }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true); setError('');
    try {
      const next = await apiRequest(`/api/teacher/classes/${classId}/value-added-evaluation?moduleId=instruction-system`);
      if (request === sequence.current) setData(next);
    } catch (failure) { if (request === sequence.current) setError(failure.message); }
    finally { if (request === sequence.current) setLoading(false); }
  }, [classId]);
  useEffect(() => { setData(null); void refresh(); return () => { sequence.current++; }; }, [refresh]);
  useVisibilityInterval(refresh, 45000, Boolean(classId));
  const summary = data?.summary;
  return <section className="teacher-value-added" aria-label="第5章班级增值评价">
    <header><div><span className="eyebrow">CHAPTER 5 · VALUE-ADDED EVALUATION</span><h3>指令系统与寻址方式 · 班级增值报告</h3><p>每名学生最多 10 次独立评价，逐次保存；班级汇总按学生使用最近一次有效前后测，分别观察总体增值、前测基础分组和新情境迁移。</p></div><button type="button" className="ghost-button" disabled={loading} onClick={refresh}>{loading ? '正在同步…' : '刷新评价报告'}</button></header>
    {error && <p role="alert" className="teacher-value-added-error">评价报告读取失败：{error}。{data ? '下方保留上次数据。' : '请重试。'}</p>}
    {!data && !error && <p role="status">正在汇总班级增值数据…</p>}
    {data && <>
      <div className="teacher-value-added-metrics">
        <article><span>有效前后测</span><strong>{summary.count} / {summary.enrolledStudents}</strong><small>{summary.startedStudents} 人已开始 · {summary.completedStudents} 人有完成记录 · 共 {summary.totalAttempts} 次评价</small></article>
        <article><span>前测 → 后测均分</span><strong>{number(summary.averagePreScore)} → {number(summary.averagePostScore)}</strong><small>同一学生等值首次成绩</small></article>
        <article className={summary.averageGain > 0 ? 'is-positive' : ''}><span>平均增值</span><strong>{gain(summary.averageGain)}</strong><small>后测 − 前测</small></article>
        <article><span>增值中位数</span><strong>{gain(summary.medianGain)}</strong><small>降低极端分数影响</small></article>
        <article><span>正向增值学生</span><strong>{percent(summary.positiveGainRate)}</strong><small>{summary.positiveGainStudents} / {summary.count} 人</small></article>
        <article><span>迁移达成率</span><strong>{percent(summary.transferAchievementRate)}</strong><small>迁移均分 {number(summary.averageTransferScore)} · 80 分达成</small></article>
      </div>
      {summary.count === 0 && <p className="teacher-value-added-empty">当前班级还没有形成有效的前后测配对。学生可在“互动演示 → 第五章 → 增值评价”开始。</p>}
      {summary.sources && <section className="teacher-value-added-sources" aria-label="班级汇总来源">
        <h4>汇总来源（前后测与迁移分别标注）</h4>
        <p>增值与迁移可能取自不同次评价，下面两行分别写明来源的评价次数与日期，不合并成同一次。</p>
        <div className="teacher-value-added-table"><table>
          <thead><tr>{['汇总指标', '口径', '覆盖学生', '来源评价次数', '来源日期', '最近一条'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>
            <tr data-source="pre-post">
              <th scope="row">前测 → 后测（增值）</th>
              <td>{summary.sources.prePost.label}</td>
              <td>{summary.sources.prePost.students} 人</td>
              <td>{attemptList(summary.sources.prePost.attemptNumbers)}</td>
              <td>{summary.sources.prePost.dates.length ? summary.sources.prePost.dates.join('、') : '—'}</td>
              <td>{sourceText(summary.sources.prePost.latest)}</td>
            </tr>
            <tr data-source="transfer">
              <th scope="row">迁移成绩</th>
              <td>{summary.sources.transfer.label}</td>
              <td>{summary.sources.transfer.students} 人</td>
              <td>{attemptList(summary.sources.transfer.attemptNumbers)}</td>
              <td>{summary.sources.transfer.dates.length ? summary.sources.transfer.dates.join('、') : '—'}</td>
              <td>{sourceText(summary.sources.transfer.latest)}</td>
            </tr>
          </tbody>
        </table></div>
        <p className={summary.sources.splitSources ? 'teacher-value-added-split is-warning' : 'teacher-value-added-split'} role="status">
          {summary.sources.splitSources
            ? `注意：本班增值与迁移分属两次评价（共 ${summary.sources.distinctAttempts} 个来源），两个数字不来自同一次。`
            : `本班增值与迁移均取自同一次评价（共 ${summary.sources.distinctAttempts} 个来源）。`}
        </p>
      </section>}
      <section className="teacher-value-added-bands"><h4>按前测基础观察增值</h4><p>避免高前测学生的天花板效应和低基础学生的提升空间差异掩盖真实变化。</p><div className="teacher-value-added-table"><table><thead><tr>{['前测基础', '人数', '前测均分', '后测均分', '平均增值', '增值中位数', '正向增值率'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{data.baselineGroups.map(group => <tr key={group.key}><th scope="row">{group.label}</th><td>{group.count}</td><td>{number(group.averagePreScore)}</td><td>{number(group.averagePostScore)}</td><td>{gain(group.averageGain)}</td><td>{gain(group.medianGain)}</td><td>{percent(group.positiveGainRate)}</td></tr>)}</tbody></table></div></section>
      <details className="teacher-value-added-definitions"><summary>查看评价设计与解释边界</summary><dl>{Object.entries(data.definitions).map(([key, text]) => <div key={key}><dt>{({ design: '等值测量', gain: '增值口径', transfer: '迁移与高基础', sources: '来源标注' })[key] ?? key}</dt><dd>{text}</dd></div>)}</dl></details>
      <section className="teacher-value-added-students"><h4>学生评价明细</h4><div className="teacher-value-added-table"><table><thead><tr>{['学生', '当前阶段', '前测基础', '前测', '后测', '增值', '迁移', '来源', '学习计时', '历次记录'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{data.students.map(student => <tr key={student.studentId}><th scope="row">{student.displayName}<small>{student.username}</small></th><td>{STATUS[student.status] ?? student.status}</td><td>{BAND[student.baselineBand] ?? '—'}</td><td>{number(student.preScore)}</td><td>{number(student.postScore)}</td><td className={student.gain > 0 ? 'positive-gain' : ''}>{gain(student.gain)}</td><td>{number(student.transferScore)}</td><td className="teacher-value-added-source-cell">{student.preScore == null && student.transferScore == null ? '—' : <span className={student.sameSource ? '' : 'is-split'}>
          <small>前后测 {sourceText(student.pairSource)}</small>
          <small>迁移 {sourceText(student.transferSource)}{student.sameSource ? '' : '（分属另一次）'}</small>
        </span>}</td><td>{Math.round(student.learningSeconds / 60)} 分钟</td><td>{student.attemptCount > 0 ? <details className="teacher-value-added-attempts"><summary>{student.attemptCount} 次</summary><ol>{student.attempts.map(attempt => <li key={attempt.id}>第 {attempt.attemptNumber} 次：{number(attempt.preScore)} → {number(attempt.postScore)}，增值 {gain(attempt.gain)}，迁移 {number(attempt.transferScore)}</li>)}</ol></details> : '—'}</td></tr>)}</tbody></table></div></section>
    </>}
  </section>;
}
