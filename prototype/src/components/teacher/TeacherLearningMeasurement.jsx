import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import { useVisibilityInterval } from '../../hooks/useVisibilityInterval.js';
import { DetailOverlay } from './DetailOverlay.jsx';
import './teacherLearningMeasurement.css';

const formatPercent = metric => !metric || metric.value == null ? '暂无' : `${metric.value}%`;
const ratioDetail = metric => !metric ? '' : `${metric.numerator} / ${metric.denominator} ${metric.unit}`;
const ratioTitle = metric => !metric ? '' : `${metric.scope}；分母 ${metric.denominator} ${metric.unit}，缺失/未达成 ${metric.missingCount}`;
const score = value => value == null ? '暂无' : value;
const duration = value => `${Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 分钟`;

function RateButton({ metric, onDrilldown, label }) {
  return <button
    type="button"
    className="learning-metric-trigger"
    title={ratioTitle(metric)}
    onClick={onDrilldown}
    aria-label={`${label ?? ''}${formatPercent(metric)}，查看名单`}
  >{formatPercent(metric)}</button>;
}

export function TeacherLearningMeasurement({ classId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [drilldown, setDrilldown] = useState(null);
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
    setDrilldown(null);
    void refresh();
    return () => { sequence.current++; };
  }, [refresh]);
  useVisibilityInterval(refresh, 45000, Boolean(classId));

  const summary = data?.summary;
  const roster = data?.students ?? [];
  const drilldownContent = useMemo(() => {
    if (!drilldown || !data) return null;
    const titles = {
      recorded: '有记录学生名单',
      completion: '按已记录活动完成名单',
      wholeCourse: '全课程应完成人次名单',
      personPass: '按人达标名单',
      goalScore: '课程目标得分名单',
      failed: '有效提交与失败尝试名单',
      courseLab: '讲义实验报告名单',
    };
    const scope = {
      recorded: `记录覆盖率 ${formatPercent(summary?.participationRate)}（${ratioDetail(summary?.participationRate)}）`,
      completion: `按已记录活动完成 ${formatPercent(summary?.completionRate)}（${ratioDetail(summary?.completionRate)}）`,
      wholeCourse: `全课程应完成人次 ${formatPercent(summary?.wholeCourseCompletionRate)}（${ratioDetail(summary?.wholeCourseCompletionRate)}）`,
      personPass: `按人达标 ${formatPercent(summary?.personPassRate)}（${ratioDetail(summary?.personPassRate)}）`,
      goalScore: `课程目标得分 ${score(summary?.courseGoalScore?.value)} 分（样本 ${summary?.courseGoalScore?.denominator ?? 0} 项）`,
      failed: `有效提交 ${summary?.submissionCount ?? 0} 次 · 失败提交率 ${formatPercent(summary?.failedSubmissionRate)}（${ratioDetail(summary?.failedSubmissionRate)}）`,
      courseLab: `讲义实验报告活动 ${data.courseLab?.activityCount ?? 0} 项 · 尝试 ${data.courseLab?.attemptCount ?? 0} 次 · 修订版 ${data.courseLab?.revisionCount ?? 0}`,
    };
    return { title: titles[drilldown], scope: scope[drilldown] };
  }, [drilldown, data, summary]);

  return <section className="learning-measurement" aria-label="三类活动统一测量">
    <header className="learning-measurement-heading">
      <div><span className="eyebrow">UNIFIED LEARNING MEASUREMENT</span><h3>三类活动统一测量</h3>
        <p>口径版本 v{data?.version ?? 2}（{data?.definitionsVersion ?? 'A05/A06'}）；按“学生 × 活动 × 一次尝试”统计，每个百分比同时给出分子、分母与单位；讲义实验报告另列。</p></div>
      <button type="button" className="ghost-button" disabled={loading} onClick={refresh}>{loading ? '正在同步…' : '刷新统一统计'}</button>
    </header>
    {error && <p role="alert" className="learning-measurement-error">统一统计读取失败：{error}。{data ? '下方保留上次数据。' : '请重试。'}</p>}
    {!data && !error && <p role="status">正在汇总装机、画布实验、讲义报告和互动演示…</p>}
    {data && <>
      {/* 当前记录：把来源、范围与分母写清楚，与全课程、讲义实验报告分页呈现 */}
      <section className="learning-measurement-tier" data-measurement-tier="current" aria-label="当前记录统计">
        <div className="learning-measurement-tier-heading"><h4>当前记录</h4><span>范围：{data.scope?.classLabel ?? '当前班级'} · 全课程 {data.scope?.courseItemCount ?? 36} 项 · 讲义实验报告另列 · 口径版本 v{data.version ?? 2}</span></div>
        <div className="learning-measurement-metrics">
        <article>
          <span>有记录学生</span>
          <strong>{summary.recordedStudents} / {summary.enrolledStudents}</strong>
          <small>记录覆盖率 <RateButton metric={summary.participationRate} label="记录覆盖率" onDrilldown={() => setDrilldown('recorded')} />（{ratioDetail(summary.participationRate)}，单位：人）</small>
        </article>
        <article>
          <span>按已记录活动完成</span>
          <strong><RateButton metric={summary.completionRate} label="按已记录活动完成" onDrilldown={() => setDrilldown('completion')} /></strong>
          <small>{summary.completedActivities} / {summary.completionEligibleActivities} 项已记录学生－活动</small>
        </article>
        <article>
          <span>全课程应完成人次</span>
          <strong><RateButton metric={summary.wholeCourseCompletionRate} label="全课程应完成人次" onDrilldown={() => setDrilldown('wholeCourse')} /></strong>
          <small>{summary.wholeCourseCompletedPersonTimes ?? 0} / {summary.wholeCourseRequiredPersonTimes ?? 0} 人次（全课程 {summary.courseItemCount ?? 0} 项 × {summary.enrolledStudents} 人，讲义报告另列）</small>
        </article>
        <article>
          <span>按人达标</span>
          <strong><RateButton metric={summary.personPassRate} label="按人达标" onDrilldown={() => setDrilldown('personPass')} /></strong>
          <small>{summary.passedStudents ?? 0} / {summary.passEligibleStudents ?? 0} 人全部可判定活动均曾达标</small>
        </article>
        <article>
          <span>课程目标得分</span>
          <strong><button type="button" className="learning-metric-trigger" onClick={() => setDrilldown('goalScore')} aria-label="课程目标得分，查看名单">{score(summary.courseGoalScore?.value)}</button></strong>
          <small>样本 {summary.courseGoalScore?.denominator ?? 0} 项 · 单位：分 · 计分项最佳分等权平均</small>
        </article>
        <article>
          <span>首次 → 最近 → 最佳均分</span>
          <strong>{score(summary.averageFirstScore)} → {score(summary.averageLatestScore)} → {score(summary.averageBestScore)}</strong>
          <small>平均提升 {score(summary.averageScoreImprovement)} 分 · 首次/最终通过率 {formatPercent(summary.firstPassRate)} / {formatPercent(summary.finalPassRate)}</small>
        </article>
        <article>
          <span>有效提交与尝试</span>
          <strong>{summary.submissionCount} 次</strong>
          <small>尝试 {summary.attemptCount} 次 · 报告版本 {summary.reportCount} 份 · 修订版 {summary.revisionCount}；失败提交率 <RateButton metric={summary.failedSubmissionRate} label="失败提交率" onDrilldown={() => setDrilldown('failed')} />（{ratioDetail(summary.failedSubmissionRate)}）</small>
        </article>
        <article>
          <span>实测学习时长</span>
          <strong>{duration(summary.observedMinutes)}</strong>
          <small>另有预计时长 {duration(summary.estimatedMinutes)}</small>
        </article>
        </div>
      </section>
      {summary.activityCount === 0 && <p className="learning-measurement-empty">当前班级暂无装机、画布实验、讲义报告或互动演示记录。</p>}
      {data.quality.invalidPracticeDocuments > 0 && <p role="alert" className="learning-measurement-error">已跳过 {data.quality.invalidPracticeDocuments} 份损坏的装机练习记录。</p>}
      {data.quality.missingClassAttempts > 0 && <p role="status" className="learning-measurement-note">有 {data.quality.missingClassAttempts} 次讲义实验旧记录缺少提交班级，已保留并标记“班级缺失”，不计入提交时班级核对。</p>}
      {/* 全课程：分母固定为全课程项数 × 班级人数，与“当前记录”和“讲义报告”分开算 */}
      <section className="learning-measurement-tier" data-measurement-tier="whole-course" aria-label="全课程分模块统计">
      <div className="learning-measurement-tier-heading"><h4>全课程</h4><span>分母：全课程 {data.scope?.courseItemCount ?? 36} 项 × {summary.enrolledStudents} 人 = {summary.wholeCourseRequiredPersonTimes ?? 0} 人次；讲义实验报告不计入</span></div>
      <div className="learning-measurement-table-wrap learning-measurement-modules"><table>
        <caption>公共口径分模块对比（正式装机、练习、画布、讲义报告、演示分列）</caption>
        <thead><tr>{['模块', '有记录学生', '完成率', '首次通过率', '最近通过率', '最终通过率', '首次 → 最佳均分', '失败提交率', '尝试 / 修订版', '实测时长', '预计时长'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.modules.map(module => <tr key={module.key}>
          <th scope="row">{module.label}<small>{module.submissionCount} 次有效提交</small></th>
          <td>{module.recordedStudents} / {module.enrolledStudents}</td>
          <td title={ratioTitle(module.completionRate)}>{formatPercent(module.completionRate)}<small>{ratioDetail(module.completionRate)}</small></td>
          <td title={ratioTitle(module.firstPassRate)}>{formatPercent(module.firstPassRate)}<small>{ratioDetail(module.firstPassRate)}</small></td>
          <td title={ratioTitle(module.latestPassRate)}>{formatPercent(module.latestPassRate)}<small>{ratioDetail(module.latestPassRate)}</small></td>
          <td title={ratioTitle(module.finalPassRate)}>{formatPercent(module.finalPassRate)}<small>{ratioDetail(module.finalPassRate)}</small></td>
          <td>{score(module.averageFirstScore)} → {score(module.averageBestScore)}</td>
          <td title={ratioTitle(module.failedSubmissionRate)}>{formatPercent(module.failedSubmissionRate)}<small>{ratioDetail(module.failedSubmissionRate)}</small></td>
          <td>{module.attemptCount} 次{module.key === 'course-lab' ? <small>报告 {module.reportCount} 份 · 修订版 {module.revisionCount}</small> : null}</td>
          <td>{duration(module.observedMinutes)}</td>
          <td>{duration(module.estimatedMinutes)}</td>
        </tr>)}</tbody>
      </table></div>
      </section>
      {/* 讲义实验报告：单独一层，分母与全课程 36 项互不混算 */}
      <section className="learning-measurement-tier learning-measurement-courselab" data-measurement-tier="course-lab" aria-label="讲义实验报告统计">
        <div className="learning-measurement-tier-heading"><h4>讲义实验报告</h4><span>另列一层：四份报告独立成批（{data.courseLab.activityCount ?? 0} 项活动 · {data.courseLab.attemptCount ?? 0} 次尝试），不并入全课程 {data.scope?.courseItemCount ?? 36} 项分母</span></div>
        <div className="learning-measurement-subheading">
          <div>
            <h4>讲义实验报告（另列，不计入全课程 {data.scope?.courseItemCount ?? 36} 项）</h4>
            <p>报告与 challenge_attempts 按 attempt_id 对齐；提交班级按提交时记录核对，修订版与尝试次数分开显示。</p>
          </div>
          <button type="button" className="ghost-button" onClick={() => setDrilldown('courseLab')}>查看实验报告名单</button>
        </div>
        <div className="learning-measurement-table-wrap"><table>
          <caption>四项讲义实验报告统计</caption>
          <thead><tr>{['实验', '活动数', '尝试次数', '报告版本', '修订版', '曾达标', '首次均分', '最近均分', '缺班级'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.courseLab.items.map(item => <tr key={item.labId}>
            <th scope="row">{item.reportTitle}<small>{item.shortTitle}</small></th>
            <td>{item.activityCount}</td>
            <td>{item.attemptCount}</td>
            <td>{item.reportCount}</td>
            <td>{item.revisionCount}</td>
            <td>{item.everPassedActivities} / {item.activityCount}</td>
            <td>{score(item.averageFirstScore)}</td>
            <td>{score(item.averageLatestScore)}</td>
            <td>{item.missingClassCount}</td>
          </tr>)}</tbody>
        </table></div>
      </section>
      {data.pendingMapping && data.pendingMapping.activityCount > 0 && <div className="learning-measurement-pending">
        <h4>待映射历史记录（{data.pendingMapping.activityCount} 项活动，不归入画布）</h4>
        <p>未注册的活动 ID：{data.pendingMapping.activityIds.join('、')}；共 {data.pendingMapping.submissionCount} 次提交，等待映射后再纳入课程口径。</p>
      </div>}
      <details className="learning-measurement-definitions"><summary>查看统一统计口径与版本标签</summary>
        <dl>{Object.entries(data.definitions).map(([key, text]) => <div key={key}><dt>{({
          participation: '记录覆盖率', completion: '按已记录活动完成', wholeCourse: '全课程应完成人次',
          firstPass: '首次通过率', finalPass: '最终与最近通过率', personPass: '按人达标', score: '成绩与课程目标得分',
          time: '时长', courseLab: '讲义实验报告', unmapped: '待映射', missingCount: '百分比分母与缺失',
        })[key] ?? key}</dt><dd>{text}</dd></div>)}</dl>
        <p>“暂无”表示分母为 0，不按 0 处理；零分照常显示 0。口径版本：新 v{data.version} 与旧 v{data.legacy?.version ?? 1}（{data.legacy?.label}）并行计算；旧口径下仅讲义实验时画布活动数为 {data.legacy?.modules?.find(module => module.key === 'canvas')?.activityCount ?? 0}，新口径为 {data.modules.find(module => module.key === 'canvas')?.activityCount ?? 0}。</p>
      </details>

      {drilldown && drilldownContent ? <DetailOverlay
        title={drilldownContent.title}
        subtitle={`${drilldownContent.scope} · 与导出 CSV 同口径`}
        onClose={() => setDrilldown(null)}
      >
        <div className="learning-measurement-drilldown">
          <div className="learning-measurement-drilldown-actions">
            <a className="ghost-button" href={`/api/teacher/classes/${classId}/export.csv`}>导出 CSV 核对</a>
            <span>共 {roster.length} 名在册学生</span>
          </div>
          {drilldown === 'recorded' && <table>
            <thead><tr><th>学号</th><th>姓名</th><th>学习记录</th><th>有效提交</th></tr></thead>
            <tbody>{roster.map(student => <tr key={student.studentId}>
              <td>{student.username}</td><td>{student.displayName}</td>
              <td>{student.recorded ? '有记录' : '无记录'}</td><td>{student.summary.submissionCount} 次</td>
            </tr>)}</tbody>
          </table>}
          {drilldown === 'completion' && <table>
            <thead><tr><th>学号</th><th>姓名</th><th>已完成 / 已记录活动</th><th>完成率</th></tr></thead>
            <tbody>{roster.map(student => <tr key={student.studentId}>
              <td>{student.username}</td><td>{student.displayName}</td>
              <td>{student.summary.completedActivities} / {student.summary.completionEligibleActivities} 项</td>
              <td>{formatPercent(student.summary.completionRate)}</td>
            </tr>)}</tbody>
          </table>}
          {drilldown === 'wholeCourse' && <table>
            <thead><tr><th>学号</th><th>姓名</th><th>已完成 / 全课程项数</th><th>全课程完成率</th><th>平均分</th><th>尝试次数</th></tr></thead>
            <tbody>{roster.map(student => <tr key={student.studentId}>
              <td>{student.username}</td><td>{student.displayName}</td>
              <td>{student.course.completedItems} / {student.course.totalItems} 项</td>
              <td>{student.course.completionRate}%</td>
              <td>{student.course.averageScore}</td>
              <td>{student.course.totalAttempts}</td>
            </tr>)}</tbody>
          </table>}
          {drilldown === 'personPass' && <table>
            <thead><tr><th>学号</th><th>姓名</th><th>可判定活动</th><th>曾达标活动</th><th>按人达标</th></tr></thead>
            <tbody>{roster.map(student => {
              const rate = student.summary.personPassRate;
              return <tr key={student.studentId}>
                <td>{student.username}</td><td>{student.displayName}</td>
                <td>{student.summary.passEligibleActivities} 项</td>
                <td>{student.summary.finalPassedActivities} 项</td>
                <td>{rate.value == null ? '暂无' : rate.value === 100 ? '达标' : '未达标（' + formatPercent(rate) + '）'}</td>
              </tr>;
            })}</tbody>
          </table>}
          {drilldown === 'goalScore' && <table>
            <thead><tr><th>学号</th><th>姓名</th><th>课程目标得分</th><th>计分项</th><th>首次均分</th></tr></thead>
            <tbody>{roster.map(student => <tr key={student.studentId}>
              <td>{student.username}</td><td>{student.displayName}</td>
              <td>{score(student.summary.averageBestScore)} 分</td>
              <td>{student.summary.scoredActivities} 项</td>
              <td>{score(student.summary.averageFirstScore)} 分</td>
            </tr>)}</tbody>
          </table>}
          {drilldown === 'failed' && <table>
            <thead><tr><th>学号</th><th>姓名</th><th>有效提交</th><th>失败尝试</th><th>失败提交率</th></tr></thead>
            <tbody>{roster.map(student => <tr key={student.studentId}>
              <td>{student.username}</td><td>{student.displayName}</td>
              <td>{student.summary.submissionCount} 次</td>
              <td>{student.summary.failedSubmissions} 次</td>
              <td>{formatPercent(student.summary.failedSubmissionRate)}</td>
            </tr>)}</tbody>
          </table>}
          {drilldown === 'courseLab' && <table>
            <thead><tr><th>学号</th><th>姓名</th>{data.courseLab.items.map(item => <th key={item.labId}>{item.shortTitle}</th>)}</tr></thead>
            <tbody>{roster.map(student => <tr key={student.studentId}>
              <td>{student.username}</td><td>{student.displayName}</td>
              {data.courseLab.items.map(item => {
                const entry = student.courseLab?.[item.labId];
                return <td key={item.labId}>{entry
                  ? `${entry.everPassed ? '已达标' : '未达标'} · 首次 ${score(entry.firstScore)} · 最近 ${score(entry.latestScore)} · 尝试 ${entry.attempts} · 修订 ${entry.revisionCount}${entry.classMissing ? ' · 缺班级' : ''}`
                  : '无记录'}</td>;
              })}
            </tr>)}</tbody>
          </table>}
        </div>
      </DetailOverlay> : null}
    </>}
  </section>;
}
