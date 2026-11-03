import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import { useVisibilityInterval } from '../../hooks/useVisibilityInterval.js';
import './teacherLearningMeasurement.css';

const percent = value => value == null ? '—' : `${value}%`;
const score = value => value == null ? '—' : value;
const duration = value => `${Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 分钟`;

export function TeacherLearningMeasurement({ classId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true); setError('');
    try {
      const next = await apiRequest(`/api/teacher/classes/${classId}/learning-measurement`);
      if (request === sequence.current) setData(next);
    } catch (failure) {
      if (request === sequence.current) setError(failure.message);
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [classId]);
  useEffect(() => {
    setData(null);
    void refresh();
    return () => { sequence.current++; };
  }, [refresh]);
  useVisibilityInterval(refresh, 45000, Boolean(classId));

  const summary = data?.summary;
  return <section className="learning-measurement" aria-label="三类活动统一测量">
    <header className="learning-measurement-heading">
      <div><span className="eyebrow">UNIFIED LEARNING MEASUREMENT</span><h3>三类活动统一测量</h3>
        <p>按“学生 × 活动 × 一次尝试”统计；正式装机与装机练习分开，实测与预计时长分开。</p></div>
      <button type="button" className="ghost-button" disabled={loading} onClick={refresh}>{loading ? '正在同步…' : '刷新统一统计'}</button>
    </header>
    {error && <p role="alert" className="learning-measurement-error">统一统计读取失败：{error}。{data ? '下方保留上次数据。' : '请重试。'}</p>}
    {!data && !error && <p role="status">正在汇总装机、画布实验和互动演示…</p>}
    {data && <>
      <div className="learning-measurement-metrics">
        <article><span>有记录学生</span><strong>{summary.recordedStudents} / {summary.enrolledStudents}</strong><small>记录覆盖率 {percent(summary.participationRate)}</small></article>
        <article><span>记录任务完成率</span><strong>{percent(summary.completionRate)}</strong><small>{summary.completedActivities} / {summary.completionEligibleActivities} 个学生－活动</small></article>
        <article><span>首次 / 最终通过率</span><strong>{percent(summary.firstPassRate)} / {percent(summary.finalPassRate)}</strong><small>只统计有通过规则的活动</small></article>
        <article><span>首次 → 最佳均分</span><strong>{score(summary.averageFirstScore)} → {score(summary.averageBestScore)}</strong><small>平均提升 {score(summary.averageScoreImprovement)} 分</small></article>
        <article><span>有效提交</span><strong>{summary.submissionCount} 次</strong><small>失败提交率 {percent(summary.failedSubmissionRate)}</small></article>
        <article><span>实测学习时长</span><strong>{duration(summary.observedMinutes)}</strong><small>另有预计时长 {duration(summary.estimatedMinutes)}</small></article>
      </div>
      {summary.activityCount === 0 && <p className="learning-measurement-empty">当前班级暂无装机、画布实验或互动演示记录。</p>}
      {data.quality.invalidPracticeDocuments > 0 && <p role="alert" className="learning-measurement-error">已跳过 {data.quality.invalidPracticeDocuments} 份损坏的装机练习记录。</p>}
      <div className="learning-measurement-table-wrap"><table>
        <caption>公共口径分模块对比</caption>
        <thead><tr>{['模块', '有记录学生', '完成率', '首次通过率', '最终通过率', '首次 → 最佳均分', '失败提交率', '实测时长', '预计时长'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.modules.map(module => <tr key={module.key}>
          <th scope="row">{module.label}<small>{module.submissionCount} 次有效提交</small></th>
          <td>{module.recordedStudents} / {module.enrolledStudents}</td>
          <td>{percent(module.completionRate)}</td>
          <td>{percent(module.firstPassRate)}</td>
          <td>{percent(module.finalPassRate)}</td>
          <td>{score(module.averageFirstScore)} → {score(module.averageBestScore)}</td>
          <td>{percent(module.failedSubmissionRate)}</td>
          <td>{duration(module.observedMinutes)}</td>
          <td>{duration(module.estimatedMinutes)}</td>
        </tr>)}</tbody>
      </table></div>
      <details className="learning-measurement-definitions"><summary>查看统一统计口径</summary>
        <dl>{Object.entries(data.definitions).map(([key, text]) => <div key={key}><dt>{({ participation: '记录覆盖率', completion: '完成率', firstPass: '首次通过率', finalPass: '最终通过率', score: '成绩', time: '时长' })[key]}</dt><dd>{text}</dd></div>)}</dl>
        <p>“—”表示没有适用分母，不按 0 处理。互动演示和装机练习未定义通过规则时，不进入通过率及失败提交率。</p>
      </details>
    </>}
  </section>;
}
