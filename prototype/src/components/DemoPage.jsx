import { useEffect, useState } from "react";
import { ArrowLeft, BookOpen, Notebook } from "@phosphor-icons/react";
import { hostedDemoOf } from "../shared/demoNavigation.js";
import { COURSE_CHAPTERS } from "../courseChapters.js";
import { parameterExperimentForChapter } from "../parameterExperiments.js";
import { ParameterPlayground } from "./ParameterPlayground.jsx";
import { ValueAddedEvaluation } from './ValueAddedEvaluation.jsx';
import { useCurrentStudyContext } from './ai/currentStudyContext.js';
import "./demoPage.css";

export function DemoPage({ demoId, changeView, openStudyTarget, role }) {
  const demo = hostedDemoOf(demoId);
  const [loaded,setLoaded] = useState(false);
  const [activeMode, setActiveMode] = useState("principles");
  const evaluationAvailable = role === 'student' && demo?.chapterId === 'ch5';
  useCurrentStudyContext({kind:'demo',title:demo?.title??'课程互动演示',publicContext:{chapterId:demo?.chapterId},summary:`当前是${activeMode==='parameters'?'性能参数实验':activeMode==='evaluation'?'第5章增值评价':'原理演示'}，可围绕本章概念和观察到的现象提问。`});
  useEffect(() => { setLoaded(false); setActiveMode("principles"); }, [demoId]);
  const parentView = demoId === "courseware" ? "courseware" : "demos";
  const backLabel = parentView === "demos" ? "返回互动演示" : "返回AI讲演";
  if (!demo) return <section className="section-panel"><h1>演示页面不存在</h1><button type="button" className="primary-button" onClick={() => changeView(parentView)}>{backLabel}</button></section>;
  const chapter = COURSE_CHAPTERS.find(item => item.id === demo.chapterId);
  const parameterExperiment = parameterExperimentForChapter(demo.chapterId);
  return <section className="hosted-demo" aria-label="课程互动演示">
    <header className="hosted-demo-context">
      <button type="button" className="ghost-button" onClick={() => changeView(parentView)}><ArrowLeft size={17} /> {backLabel}</button>
      <div className="hosted-demo-title"><span>{chapter ? `第${chapter.number}章 · 课堂互动演示` : "AI讲演"}</span><h1>{demo.title}</h1>{(parameterExperiment || evaluationAvailable) && <nav className="hosted-demo-modes" role="tablist" aria-label="本章演示内容">
        <button type="button" role="tab" id="demo-principles-tab" aria-controls="demo-principles-panel" aria-selected={activeMode === "principles"} onClick={() => setActiveMode("principles")}>原理演示</button>
        {parameterExperiment && <button type="button" role="tab" id="demo-parameters-tab" aria-controls="demo-parameters-panel" aria-selected={activeMode === "parameters"} onClick={() => setActiveMode("parameters")}>性能参数实验</button>}
        {evaluationAvailable && <button type="button" role="tab" id="demo-evaluation-tab" aria-controls="demo-evaluation-panel" aria-selected={activeMode === "evaluation"} onClick={() => setActiveMode("evaluation")}>增值评价</button>}
      </nav>}</div>
      <div className="hosted-demo-actions"><button type="button" className="ghost-button" onClick={() => changeView("home")}><BookOpen size={17} /> 课程首页</button>{role === "student" && demo.chapterId ? <button type="button" className="primary-button" onClick={() => openStudyTarget({source:"practice",chapterId:demo.chapterId})}><Notebook size={17} /> 本章练习</button> : null}</div>
    </header>
    <div id="demo-principles-panel" className="hosted-demo-principles" hidden={activeMode !== "principles"} role={(parameterExperiment || evaluationAvailable) ? "tabpanel" : undefined} aria-labelledby={(parameterExperiment || evaluationAvailable) ? "demo-principles-tab" : undefined}>
    {!loaded ? <p className="hosted-demo-loading" role="status">正在加载互动演示…</p> : null}
    <iframe key={demo.id} className="hosted-demo-frame" title={demo.title} src={`${demo.path}?embedded=1`} onLoad={() => setLoaded(true)} allow="fullscreen" />
    </div>
    {parameterExperiment && <div id="demo-parameters-panel" className="hosted-demo-parameters" hidden={activeMode !== "parameters"} role="tabpanel" aria-labelledby="demo-parameters-tab">
      <div className="hosted-demo-parameter-content">
        <header className="hosted-demo-parameter-heading"><span>第{chapter.number}章 · {demo.title}</span><h2>{parameterExperiment.title}</h2><p>{parameterExperiment.question}</p></header>
        <ParameterPlayground key={demo.id} chapterId={demo.chapterId} chapterOnly />
      </div>
    </div>}
    {evaluationAvailable && <div id="demo-evaluation-panel" className="hosted-demo-evaluation" hidden={activeMode !== "evaluation"} role="tabpanel" aria-labelledby="demo-evaluation-tab"><ValueAddedEvaluation key={demo.id} /></div>}
  </section>;
}
