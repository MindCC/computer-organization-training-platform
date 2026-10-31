import { LEARNING_ITEMS } from "../../platformLogic.js";
import { buildCourseRouteGroups } from "../../courseRoute.js";
import { buildTeacherQuestModel, buildTeacherSetupSteps, buildInterventionGroups } from "../../teacherQuest.js";
import { TeacherQuestOverview } from "./TeacherQuestOverview.jsx";
import { TeacherSetupChecklist } from "./TeacherSetupChecklist.jsx";
import { InterventionGroups } from "./InterventionGroups.jsx";
import { DetailOverlay } from "./DetailOverlay.jsx";
import { HOSTED_DEMOS } from "../../shared/demoNavigation.js";
import { useState } from 'react';

const ALL_SECTIONS = ["checklist", "coverage", "groups"];

/** 课程地图进度、开课准备清单与分层干预分组；sections 控制渲染哪些版块，便于拆分到不同工作区。 */
export function TeacherQuestSection({ selectedClass, students, classSummary, teacherSession, onOpenStudent, sections = ALL_SECTIONS }) {
  const routeGroups = buildCourseRouteGroups(LEARNING_ITEMS, classSummary ?? {});
  const questModel = buildTeacherQuestModel(routeGroups, students);
  const setupSteps = buildTeacherSetupSteps({
    hasClass: Boolean(selectedClass),
    studentCount: students.length,
    hasMission: Boolean(teacherSession?.viewModel?.active),
    hasStartedSession: teacherSession?.viewModel?.status === "live",
  });
  const interventionGroups = buildInterventionGroups(students);
  const [stageId,setStageId]=useState(null),[groupId,setGroupId]=useState(null);
  const [studentDetailId,setStudentDetailId]=useState(null),[detailStageId,setDetailStageId]=useState(null);
  const stage=questModel.stages.find(item=>item.id===stageId),group=interventionGroups.find(item=>item.id===groupId);
  const detailStudent=students.find(student=>student.id===studentDetailId);
  const detailStage=questModel.stages.find(item=>item.id===detailStageId);
  const selectedStudents=stage?students:group?students.filter(student=>group.students.some(member=>member.id===student.id)):[];
  const demoChapterById=Object.fromEntries(HOSTED_DEMOS.map(demo=>[demo.id,demo.chapterId]));
  const demoTitleById=Object.fromEntries(HOSTED_DEMOS.map(demo=>[demo.id,demo.title]));

  return (
    <>
      {sections.includes("checklist") && <TeacherSetupChecklist steps={setupSteps} />}
      {sections.includes("coverage") && <TeacherQuestOverview model={questModel} onSelectStage={id=>{setStageId(id);setGroupId(null);}} />}
      {sections.includes("groups") && <InterventionGroups groups={interventionGroups} onAction={id=>{setGroupId(id);setStageId(null);}} />}
      {(stage||group)&&<DetailOverlay
        onClose={()=>{setStageId(null);setGroupId(null);}}
        subtitle={stage?`${stage.completed}/${questModel.totalStudents} 人完成 · ${stage.blocker}`:'对照实际记录，确定需要跟进的学生。'}
        title={stage?`${stage.title} · 学习证据`:`${group.label} · 学生明细`}
      >
        <div className="teacher-evidence-list">{selectedStudents.map(student=>{
          const record=stage?student.progress?.[stage.id]:null;
          const status=stage?({completed:'已完成','in-progress':'进行中',locked:'未解锁',unlocked:'未开始'})[record?.status]??'未开始':`${student.summary?.totalAttempts??0} 次尝试`;
          return <div key={student.id}><strong>{student.displayName}</strong><span>{status}{stage?` · ${record?.attempts??0} 次尝试 · 最佳 ${record?.bestScore??record?.score??'—'}`:''}</span><button type="button" className="ghost-button" onClick={()=>{setStudentDetailId(student.id);setDetailStageId(stage?.id??null);setStageId(null);setGroupId(null);}}>查看学生详情</button></div>;
        })}</div>
        {selectedStudents.length===0&&<p>当前班级暂无学生。</p>}
      </DetailOverlay>}
      {detailStudent&&<DetailOverlay
        onClose={()=>{setStudentDetailId(null);setDetailStageId(null);}}
        subtitle={`${detailStudent.username??''} · ${selectedClass?.name??''}`}
        title={`学生详情 · ${detailStudent.displayName}`}
      >
        <div className="quest-detail-metrics">
          <div><span>已完成实验</span><strong>{Object.values(detailStudent.progress??{}).filter(record=>record?.status==='completed').length}</strong></div>
          <div><span>总尝试</span><strong>{detailStudent.summary?.totalAttempts??0}</strong></div>
          <div><span>平均分</span><strong>{detailStudent.summary?.averageScore??'—'}</strong></div>
          <div><span>累计耗时</span><strong>{detailStudent.summary?.totalTimeMinutes??0} 分钟</strong></div>
        </div>
        {detailStage&&<section className="section-panel"><h3>{detailStage.title}</h3><p>{({completed:'已完成','in-progress':'进行中',locked:'未解锁',unlocked:'未开始'})[detailStudent.progress?.[detailStage.id]?.status]??'未开始'} · {detailStudent.progress?.[detailStage.id]?.attempts??0} 次尝试 · 最佳 {detailStudent.progress?.[detailStage.id]?.bestScore??detailStudent.progress?.[detailStage.id]?.score??'—'}</p></section>}
        {questModel.chapters.map((chapter,chapterIndex)=>{
          const demoRows=(detailStudent.demos??[]).filter(demo=>demoChapterById[demo.demoId]===chapter.id);
          const experimentAttempts=chapter.items.reduce((sum,item)=>sum+(detailStudent.progress?.[item.id]?.attempts??0),0);
          const demoAttempts=demoRows.reduce((sum,demo)=>sum+(demo.batches??0),0);
          const scores=[...chapter.items.map(item=>detailStudent.progress?.[item.id]?.bestScore??detailStudent.progress?.[item.id]?.score),...demoRows.map(demo=>demo.bestScore)].filter(score=>Number.isFinite(score)&&score>0);
          const chapterBest=scores.length?Math.max(...scores):'—';
          return <details className="quest-student-chapter" key={chapter.id} open={chapterIndex===0}>
            <summary>{chapter.title} · 总尝试 {experimentAttempts+demoAttempts} · 最佳 {chapterBest}</summary>
            <div className="quest-detail-table">
              <div className="quest-detail-head"><span>实验 / 演示</span><span>状态</span><span>尝试</span><span>最佳成绩</span></div>
              {chapter.items.map(item=>{
                const record=detailStudent.progress?.[item.id];
                const status=({completed:'已完成','in-progress':'进行中',locked:'未解锁',unlocked:'未开始'})[record?.status]??'未开始';
                return <div className="quest-detail-row" key={item.id}><strong>{item.title}</strong><span>{status}</span><span>{record?.attempts??0} 次</span><span>{record?.bestScore??record?.score??'—'}</span></div>;
              })}
              {demoRows.map(demo=><div className="quest-detail-row" key={demo.demoId}><strong>{demoTitleById[demo.demoId]??demo.demoId}</strong><span>互动演示 · 正确率 {demo.accuracy}%</span><span>{demo.batches??0} 次</span><span>{demo.bestScore??'—'}</span></div>)}
            </div>
          </details>;
        })}
      </DetailOverlay>}
    </>
  );
}
