# 02　从现有芯游记到小芯 V2

本文路径除交接包外均相对 prototype/。以工作区代码为准，文件可能继续变化，优先搜索导出名。示例使用当前 JavaScript、React、Express 和 SQLite。不要另起服务或安装 Agent 框架。

## 第 0 步　建立可比较的基线

从仓库根目录运行 PowerShell。

~~~powershell
git status --short
Get-Content prototype/AGENTS.md -Encoding utf8
node deliverables/xiaoxin-v2/reference/check.mjs
Set-Location prototype
node --version
rg -n 'study-mascot.webp|StudyCompanion|LearningCoachPanel|inlineAssistant' src
~~~

使用项目支持的 Node 版本，package.json 指定 ≥22。检查 node_modules 及 SQLite 本地绑定。优先沿用项目现有环境。保留所有未提交工作，特别是 App、LabPage、StudySpark、服务和脚本。先在隔离库记录「首页 → 实训 → 全加器 → AI助教」的实际基线。一次旧构建演示中从实验切至 AI 助教出现错误边界，原因尚未确认。用当前源码构建复现，记录异常和堆栈后再决定修复范围，禁止用隐藏错误或空白页绕过。

## 第 1 步　资源与公共角色组件

在 prototype/ 执行以下命令一次。若目标已存在，比较文件后再合并。

~~~powershell
$target='public/ai/xiaoxin-v2'
if (Test-Path $target) { throw '请先核对已有的 V2 素材' }
New-Item -ItemType Directory -Path $target
Get-ChildItem ../deliverables/xiaoxin-v2/assets -File | Copy-Item -Destination $target
~~~

新增 src/components/ai/XiaoxinAvatar.jsx 和 xiaoxin.css。Vite 开关建议为 import.meta.env.VITE_XIAOXIN_V2 === 'true'。关闭时使用原展示路径。首版以同包 SVG 为准，设计稿 generator 可在交接包 reference 目录用 node build-icons.mjs 重建，生产无需 generator。主图只在大尺寸展示，固定宽高避免布局跳动。

~~~jsx
const faces = new Set(['idle','listening','thinking','checking','searching',
  'attention','success','sleep','error'])
export function XiaoxinAvatar({ state='idle', hero=false, size=42, alt='' }) {
  const name = faces.has(state) ? state : 'idle'
  const file = hero ? 'xiaoxin.png' : name + '.svg'
  return <img className="xx-avatar" draggable={false} alt={alt}
    width={size} height={hero ? size : Math.round(size*84/96)}
    src={'/ai/xiaoxin-v2/'+file}
    onError={e=>{
      const img=e.currentTarget
      if (!img.src.endsWith('/ai/study-mascot.webp')) img.src='/ai/study-mascot.webp'
    }} />
}
~~~

带可见标题时 alt 留空，按钮本身提供名字。纯展示主图可写「小芯，头顶叶芽的芯片机器人」。统一替换 StudyCompanion.jsx 的触发器、标题、空状态，StudyMascot.jsx 的课堂与错题入口，LectureQuestionPanel.jsx 的讲演入口。删去 V2 对应的旧「抱着课本」描述。不要全局覆盖 img、button 或 React Flow 样式。为新容器加 .xx-shell，样式按 01 实现，避免加载整个 style.css。

## 第 2 步　把面板放到画布旁边

1. 追踪 App.jsx 的 StudyCompanion 条件和 AiAssistantPage.jsx 内 embedded 版本。保持一个入口，沿用 study-companion-request、study-mascot-open、inlineAssistant、readOnly、课堂任务事件和已有页面排除逻辑。教师自试沿用现有入口，审阅学生期间不出现个人学伴。
2. 把 LearningCoachPanel.jsx 的 reload、act、runAction、answers、classId、taskId、consent、sequence、evidenceOf、fingerprint 提取为 useLearningCoach。按 challengeId 和用户生命周期管理一个实例。由 LabPage.jsx 既有诊断挂载位置持有它，通过 React Context 或同一棵树的 portal 把视图送到右侧。保留 Suspense、错误边界和离开页面清理。不要同时挂载新旧两个诊断组件。
3. 若全局 StudyCompanion 是 LabPage 的兄弟节点，在共同祖先提供一个仅供 UI 使用的面板控制器。LabPage 注册有 owner 标识的 slot，包含可渲染节点、当前实验标题、可用性与打开请求。销毁时只移除自己的 slot。完整 draft、答案和授权都留在 LabPage 范围。不要把 React 节点、回调或原始草稿塞进 currentStudyContext.js，它会 JSON 序列化。
4. 实验模式让 StudyCompanion 的对话和唯一 LearningCoach 视图进入同一面板。切换标签、收起面板时保留本轮输入，离开账号或实验则销毁。恢复 run 以服务器为准。保留原 class 和 data-testid 等稳定语义契约，如选择器确需更新，同步更新定向回归脚本并保留原行为断言。
5. 观察实际容器宽度，使用 ResizeObserver 清理观察器。侧栏动画结束后保持用户缩放和平移，不自动重排已接好的图。使用视觉视口尺寸限制拖拽，复用现有 5px 拖动阈值、方向键、Home、Esc 与焦点恢复。桌面非模态侧栏不要锁住画布焦点，移动端若用模态面板则隔离背景焦点。
6. 给「定位」提供可操作的落点。仅使用当前模型确实存在的节点 ID，调用现有画布实例的居中或选择能力。不确定节点时跳到相应检测行。不得从模型文本猜端口，更不能直接补线。保留工作台原来的三条引导提示，文案与诊断的四层提示分开。

## 第 3 步　统一决策，不混用数据

新增 src/components/ai/xiaoxinPolicy.js，可从同包 reference/policy.mjs 移入 nextStep 和 avatar 并写仓库测试。它们只控制界面推荐和表情。服务端继续独立鉴权、校验、检测和评分。策略输入直接从当前 run 和请求状态派生，禁止在第二个 store 复制一份可写 run。

| nextStep 输出 | 主操作 |
|---|---|
| blocked / wait / reload | 受限说明 / 禁用重复点击 / 重新载入服务器版本 |
| concept / clarify | 仅提供概念答疑 / 追问一个具体条件 |
| diagnose | 学生点击才提交本次诊断 |
| structure | 优先看未连端口、信号未知等第一条结构事实 |
| counterexample | 展示一条失败输入及预期、实际差异，提供下一层提示 |
| verify | 线路变化，提示重新验证，隐藏旧成功态 |
| retest / retry | 开始变式复测 / 换题再试，仍需学生操作 |
| resume | 恢复已有复测，若线路变化，提示本轮针对旧快照，不能开启新轮 |
| summary / newRun | 展示本次记录 / 保留旧记录并提示开始新诊断 |

事件处理顺序为校验当前上下文 → 选择技能 → 校验输入 → 用户授权或确认 → 调工具 → 校验结果 → 更新建议 → 等待学生。对话输入「为什么进位不对」且存在可诊断实验时，提供「检查当前电路」动作。普通概念问答走原请求。无现场时请学生说明实验或输入，遇到不确定意图允许切换。不要用正则直接决定事实或提交有副作用的操作。技能和示例见 04。

**避免竞态**　发请求前记录 account、page、challengeId、runId、revision、fingerprint 与递增序号。使用 apiClient 已支持的超时机制，卸载后忽略旧结果。用户或页面变化丢弃旧回复。仅线路变化时保留旧诊断并标注过期，依据当前草稿重新算 changed。请求成功后写入该次服务端返回的新 revision，绝不能比较新旧 revision 相等来判断有效性。复测进行中即使线路改变也不再发 verify。提交超时先读取服务器当前 run，不能盲目重放。

## 第 4 步　照现有契约接线

**课程答疑**　沿用 server/studyAssistantRoutes.js、studyAssistant.js 和 src/components/ai/StudyCompanion.jsx。普通提问 POST /api/student/study-assistant，25s 客户端超时。历史 GET 同一路径加 /history，保留 before 分页。示例只表示用户点击提问后的一次最小请求。

~~~json
{"question":"全加器为什么要有输入进位？","context":{"chapterId":"ch3"},"consent":"deepseek-public-question"}
~~~

章节 ID 实际由 COURSE_CHAPTERS 或当前页面给出。渲染 source、reason、explanation、steps、check。保留 conversationId 与 classroomAnswer 对任务节点的影响。不要将任意本地提示视作课堂答疑成功。不在已有 handler 之外再写一次历史。

| 可选内容 | 参数 | 规则 |
|---|---|---|
| 最小现场 | context.circuit 或 context.assembly 与 stateConsent='current-task-state' | 本次预览后勾选。沿用 safeCircuitSnapshot / safeAssemblySnapshot。专家模式不提供 |
| 既往课程问题 | memoryIds 与 memoryConsent='selected-course-questions' | 限本人明确选择，后端重新读取，沿用数量限制 |
| 当前对话 | dialogueIds 与 dialogueConsent='current-course-dialogue' | 最近最多三轮符合条件的对话，单独选择 |
| 课件原文 | lectureExcerpt 与 materialConsent | 严格沿用 LectureQuestionPanel 现有协议，不自动读取讲稿 |

提交时先捕获本次 payload，立即取消一次性附带选项。异常后保留输入，重新发送要重新确认附带数据。课堂字段沿用原调用。未授权项必须从请求省略。模型只看允许的投影，输入、知识块和历史均视为数据，保留服务端输入输出课程范围检查。

**实验诊断**　保留 LearningCoachPanel 的 BASE=/api/student/learning-coach。当前请求超时 24s。以下均为相对 BASE 的路径，写请求返回 {run}。

| 方法及路径 | 输入与注意事项 |
|---|---|
| GET ?challengeId=… | latest、classes、tasks、aiEnabled，过滤到当前实验 |
| POST /diagnose | challengeId、evidence、classId、taskId。个人练习后两项为 null。外部工具助教另选 consent='selected-circuit-evidence' |
| GET /runs/:runId | 按所有权刷新单条诊断 |
| POST /runs/:runId/hint | revision、level=hintLevel+1。最多四层，不跨层 |
| POST /runs/:runId/verify | revision、challengeId、最新 evidence。由服务器重算 |
| POST /runs/:runId/retest | revision。已通过、未修正或复测进行中不可新开 |
| POST /runs/:runId/retest/submit | revision、answers，复用 CoachRetest 及服务端判分 |

evidence 取 mode、circuitEdges=draft.edges，自由拼装另取 circuitNodes=draft.model.nodes。只交给本平台检测接口。外部模型获授权后仅用既有受限数据与课程依据。无密钥或拒绝外部调用时仍可使用本地规则诊断，诊断仍会发送到平台服务器并按原规则保存，不能写成完全离线。只读账号保持既有限制。

事实来自 run.diagnosis 的 summary、issues、cases、outputFindings，建议来自 run.plan.explanation。复用 CoachReferences、plan.trace、events、hintLevel、hints、retest 和 repaired。复测题目不得带 expected 或 caseKey。仅通过服务器返回的状态识别完成，不能由模型改分或跳过课堂步骤。

## 第 5 步　后端技能接入

沿用 server/learningCoach.js 中 inspectExperiment、planCoachIntervention、lookupCoachSources 和降级处理。新增 server/xiaoxin/skills.js，纯函数 selectSkill 对受支持的 report 返回有限枚举，服务端依据该枚举挑选短引导语和建议动作。具体规则见 04。不要给模型任意函数执行权限。

建议在 learningCoachRepository.js 的 view 中由已保存 diagnosis 和 status 派生可选的 teaching 字段，避免改表。示例为 {skill:'counterexample',version:1,caseIndex:3,action:'compare'}。caseIndex 是当前 cases 的零基索引，必须指向实际失败行，无反例用 null。前端按枚举本地映射按钮。返回前复核权限，不能泄露未领取的提示、未提交复测的答案或其他人的证据。旧响应缺字段则前端按既有 facts 保底。不写入旧报告冒充历史决策，回放时注明「按当前规则推荐」。

不扩展原模型工具权限。首次检测仍允许最多两次受限模型请求。每次按现有限额最长 8 秒，建议新增共享总截止时间 17 秒，剩余不足直接本地降级。普通问答使用原有独立超时和范围校验。未收到事件时只显示「正在检查电路」，结束后按真实 trace 展示过程。严禁定时伪装检索进度。

## 第 6 步　交付与回退

在隔离环境启用 VITE_XIAOXIN_V2=true 重新构建，按 03 核验。现有 SQLite 表足够首版使用。新字段只增不删，保留旧组件路径和旧资源。回退时关闭构建开关并重新构建，验证旧入口恢复和历史诊断可读。不要删库、重置他人文件或擅自发布。
