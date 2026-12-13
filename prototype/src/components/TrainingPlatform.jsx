import { useEffect, useState } from 'react';
import { ArrowRight, Cpu, Circuitry, CheckCircle, CaretDown, CaretRight } from '@phosphor-icons/react';
import { ExperimentThumbnail } from './ExperimentThumbnail.jsx';
import { COURSE_LABS } from '../labs/labCatalog.js';
import './trainingPlatform.css';

// 章节实验列表的展开/收起状态记在本标签页的 sessionStorage（与 viewSession 同一约定），
// 刷新后保持；换标签页或关闭即失效，不会影响机房下一位使用者。
const COLLAPSED_STORAGE_KEY = 'zcyl:training-collapsed-chapters';

function readCollapsedChapters() {
  try {
    const raw = globalThis.sessionStorage?.getItem(COLLAPSED_STORAGE_KEY);
    const parsed = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function TrainingPlatform({ routeGroups, navigateToChallenge, onOpenHardware, onOpenCourseLab }) {
  const chapters = routeGroups.map(group => ({ ...group, items: group.items.filter(item => !item.id.startsWith('game-')) }));
  const experiments = chapters.flatMap(group => group.items);
  const completed = experiments.filter(item => item.status === 'completed').length;
  const hardware = routeGroups.flatMap(group => group.items).filter(item => item.id.startsWith('game-'));
  const [collapsedChapters, setCollapsedChapters] = useState(readCollapsedChapters);
  useEffect(() => {
    try {
      globalThis.sessionStorage?.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify([...collapsedChapters]));
    } catch {
      // 隐私模式或配额不足时静默降级为“不记忆”
    }
  }, [collapsedChapters]);
  const toggleChapter = (chapterId) => setCollapsedChapters(prev => {
    const next = new Set(prev);
    if (next.has(chapterId)) next.delete(chapterId); else next.add(chapterId);
    return next;
  });
  const allCollapsed = chapters.length > 0 && chapters.every(chapter => collapsedChapters.has(chapter.id));
  const toggleAllChapters = () => setCollapsedChapters(allCollapsed ? new Set() : new Set(chapters.map(chapter => chapter.id)));
  return <div className="training-platform">
    <header className="training-heading">
      <span className="eyebrow">计算机组成原理 · 动手实践</span>
      <h1>实训平台</h1>
      <p>从整机装配到电路与数据通路，选择实训项目，在操作中验证所学原理。</p>
    </header>
    <section className="training-hardware" aria-labelledby="training-hardware-title">
      <div className="training-hardware-image"><ExperimentThumbnail challengeId="game-student-pc" /></div>
      <div className="training-hardware-content">
        <span className="eyebrow"><Cpu size={18} /> 硬件实训</span>
        <h2 id="training-hardware-title">硬件互动装机</h2>
        <p>走进装机店，分析客户需求、选择配置，完成 3D 装配、接线和开机自检。</p>
        <small>配置挑战已完成 {hardware.filter(item => item.status === 'completed').length} / {hardware.length}</small>
        <button type="button" className="primary-button" onClick={onOpenHardware}>进入硬件互动装机 <ArrowRight size={18} /></button>
      </div>
    </section>
    <section className="training-course-labs" aria-labelledby="training-course-labs-title">
      <header className="training-section-heading">
        <h2 id="training-course-labs-title"><Circuitry size={22} /> 讲义实验</h2>
      </header>
      <div className="training-chapters">
        {COURSE_LABS.map((lab, index) => (
          <button key={lab.id} type="button" className="training-course-link ghost-button" onClick={() => onOpenCourseLab(lab.id)}>
            <span>实验{index + 1} · {lab.reportTitle}</span>
            <ArrowRight size={18} />
          </button>
        ))}
      </div>
    </section>
    <section aria-labelledby="training-experiments-title">
      <header className="training-section-heading">
        <h2 id="training-experiments-title"><Circuitry size={22} /> 章节实验</h2>
        <div className="training-section-actions">
          <button type="button" className="ghost-button training-collapse-all" aria-expanded={!allCollapsed} onClick={toggleAllChapters}>{allCollapsed ? '全部展开' : '全部收起'}</button>
          <span>已完成 {completed} / {experiments.length}</span>
        </div>
      </header>
      <div className="training-chapters">
        {chapters.map(chapter => {
          const isCollapsed = collapsedChapters.has(chapter.id);
          const bodyId = `training-chapter-body-${chapter.id}`;
          return <article className={`training-chapter${isCollapsed ? ' is-collapsed' : ''}`} key={chapter.id}>
            <header>
              <h3>
                <button type="button" className="training-chapter-toggle" aria-expanded={!isCollapsed} aria-controls={bodyId} onClick={() => toggleChapter(chapter.id)}>
                  {isCollapsed ? <CaretRight size={16} /> : <CaretDown size={16} />}{chapter.title}
                </button>
              </h3>
              <span>{chapter.items.filter(item => item.status === 'completed').length} / {chapter.items.length}</span>
            </header>
            <div className="training-chapter-body" id={bodyId} hidden={isCollapsed}>
              <p>{chapter.description}</p>
              <div className="training-experiments">{chapter.items.map(item => <button type="button" className="training-experiment" key={item.id} onClick={() => navigateToChallenge(item.id)}>
                <ExperimentThumbnail challengeId={item.id} />
                <span><strong>{item.title}</strong><small>{item.estimatedLabel} · {item.statusLabel}{item.scored ? ` · ${item.scoreLabel}` : ''}</small></span>
                {item.status === 'completed' ? <CheckCircle size={20} className="training-completed" /> : <ArrowRight size={18} />}
              </button>)}</div>
            </div>
          </article>;
        })}
      </div>
    </section>
  </div>;
}
