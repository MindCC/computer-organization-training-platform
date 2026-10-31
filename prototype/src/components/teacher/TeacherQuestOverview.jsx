import { CaretRight, Users } from "@phosphor-icons/react";
import { useState } from "react";
import { DetailOverlay } from "./DetailOverlay.jsx";

export function TeacherQuestOverview({ model, onSelectStage }) {
  const chapters = model.chapters ?? [];
  const [detailChapterId, setDetailChapterId] = useState(null);
  const detailChapter = chapters.find((chapter) => chapter.id === detailChapterId) ?? null;
  const overall = chapters.length
    ? Math.round(chapters.reduce((sum, ch) => sum + ch.completionRate, 0) / chapters.length)
    : 0;

  return (
    <section aria-label="班级探索进度" className="teacher-quest-overview">
      <div className="teacher-quest-header">
        <Users aria-hidden="true" size={20} weight="fill" />
        <div>
          <span className="eyebrow">班级探索进度</span>
          <h2>课程路线覆盖率</h2>
        </div>
        <div className="teacher-quest-summary">
          <strong>{overall}%</strong>
          <span>全课程平均完成度 · {model.totalStudents} 名学生</span>
        </div>
      </div>
      <div className="teacher-quest-chapters">
        {chapters.map((chapter, index) => (
          <article
            className={`teacher-quest-chapter ${chapter.completionRate >= 100 ? "completed" : chapter.completionRate > 0 ? "in-progress" : ""}`}
            key={chapter.id}
          >
            <div className="teacher-quest-chapter-index" aria-hidden="true">{index + 1}</div>
            <div className="teacher-quest-chapter-main">
              <div className="teacher-quest-chapter-title">
                <strong>{chapter.title}</strong>
                <small>{chapter.experimentCount} 个实验 · {chapter.completed}/{chapter.total} 项人次完成</small>
              </div>
              <div className="teacher-quest-bar-shell">
                <div className="teacher-quest-bar-fill" style={{ width: `${chapter.completionRate}%` }} />
              </div>
              <button className="teacher-quest-detail-button" type="button" onClick={() => setDetailChapterId(chapter.id)}>
                课程明细 <CaretRight size={14} />
              </button>
            </div>
            <div className="teacher-quest-chapter-rate">
              <strong>{chapter.completionRate}%</strong>
              <span>{chapter.completionRate >= 100 ? "已完成" : chapter.completionRate > 0 ? "进行中" : "未开始"}</span>
            </div>
          </article>
        ))}
      </div>
      {detailChapter ? (
        <DetailOverlay
          onClose={() => setDetailChapterId(null)}
          subtitle={`${detailChapter.experimentCount} 个实验 · ${detailChapter.completed}/${detailChapter.total} 项人次完成 · 完成率 ${detailChapter.completionRate}%`}
          title={`${detailChapter.title} · 课程明细`}
        >
          <div className="quest-detail-metrics">
            <div><span>实验数</span><strong>{detailChapter.experimentCount}</strong></div>
            <div><span>完成人次</span><strong>{detailChapter.completed}/{detailChapter.total}</strong></div>
            <div><span>班级完成率</span><strong>{detailChapter.completionRate}%</strong></div>
            <div><span>班级人数</span><strong>{model.totalStudents}</strong></div>
          </div>
          <div className="quest-detail-table" role="table" aria-label={`${detailChapter.title}实验明细`}>
            <div className="quest-detail-head" role="row"><span>实验</span><span>已接触</span><span>已完成</span><span>完成率</span><span>学习卡点</span><span>操作</span></div>
            {detailChapter.items?.map((item) => (
              <div className="quest-detail-row" role="row" key={item.id}>
                <strong>{item.title}</strong>
                <span>{item.reached}/{model.totalStudents} 人</span>
                <span>{item.completed}/{model.totalStudents} 人</span>
                <span>{item.completionRate}%</span>
                <small>{item.blocker}</small>
                <button type="button" className="ghost-button" onClick={() => { setDetailChapterId(null); onSelectStage?.(item.id); }}>学习证据</button>
              </div>
            ))}
          </div>
        </DetailOverlay>
      ) : null}
    </section>
  );
}
