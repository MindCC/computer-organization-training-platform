import { ArrowRight } from '@phosphor-icons/react';
import { COURSE_LABS } from '../labs/labCatalog.js';
import './trainingPlatform.css';

export function CourseLabCatalogue({ onOpenLab }) {
  return <section className="training-platform" aria-labelledby="course-lab-catalogue-title">
    <header className="training-heading">
      <h1 id="course-lab-catalogue-title">讲义实验</h1>
      <p>选择实验，在工作台接线、记录实测结果并导出报告。</p>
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
  </section>;
}
