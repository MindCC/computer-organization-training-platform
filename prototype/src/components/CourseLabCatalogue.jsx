import { ArrowRight } from '@phosphor-icons/react';
import { COURSE_LABS } from '../labs/labCatalog.js';
import { CourseLabReview } from './CourseLabReview.jsx';
import './trainingPlatform.css';

export function CourseLabCatalogue({ onOpenLab, role, classId, teacherClasses = [], onClassChange }) {
  const teacher = role === 'teacher';
  return <section className="training-platform" aria-labelledby="course-lab-catalogue-title">
    <header className="training-heading">
      <h1 id="course-lab-catalogue-title">讲义实验</h1>
      <p>{teacher
        ? '选择实验进入工作台批阅，或在此查看全班四项实验的接线、填报进度与已提交报告。'
        : '选择实验，在工作台接线、记录实测结果并导出报告。'}</p>
    </header>
    <div className="training-chapters">
      {COURSE_LABS.map((lab, index) => <button key={lab.id} type="button" className="training-experiment training-course-lab"
        aria-label={`进入${lab.reportTitle}`} onClick={() => onOpenLab(lab.id)}>
        <span>
          <small>实验 {index + 1} · 约 {lab.estimatedMinutes} 分钟</small>
          <strong>{lab.reportTitle}</strong>
          <span className="training-course-lab-description">{lab.goal}</span>
        </span>
        <ArrowRight size={20} aria-hidden="true" />
      </button>)}
    </div>
    {teacher ? <section className="training-course-lab-review" aria-label="全班讲义实验进度">
      {teacherClasses.length > 1 ? <div className="training-course-lab-review-class">
        <label>查看班级
          <select value={classId ?? ''} onChange={event => onClassChange?.(Number(event.target.value))}>
            {teacherClasses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div> : null}
      <CourseLabReview key={classId} classId={classId} />
    </section> : null}
  </section>;
}
