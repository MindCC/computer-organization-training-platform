# 芯游记小芯 V2 三阶段修复 Handoff

**给接手开发者**　按顺序修复资料授权、实验助教交互和教师策略实际生效。开发完成后交回代码、验证命令、界面证据和剩余事项，由验收方复查。

## 接手前读这里

- 工作目录为仓库根，应用在 `prototype/`。先读 [项目约定](../../../prototype/AGENTS.md)、[独立验收报告](01-三阶段独立验收.md) 和 [46 项复验清单](三阶段独立复验清单.csv)。已经合入的三阶段主实现是 `60d3a9a`，独立验收基线是 `e816eb7`。编写本报告时主线到 `da61aeb`，相关小芯服务和页面自验收以来没有提交差异。接手时再次核对 Git 状态，保留工作区里的课程实验和 CPU 轨迹改动。
- 46 项中已有 15 项通过、23 项部分验证、8 项未通过。第一阶段角色和诊断核心能运行。主要修复范围集中在第二阶段学生操作与第三阶段教师策略。原有诊断、复测判分、权限、旧存档与发布回退都需要回归。
- 使用临时 SQLite、合成师生、固定测试数据与模拟 requester。前端测试构建开启 `VITE_XIAOXIN_V2=true`，按需启用服务端开关。默认按本地规则与模拟模型验收。真实模型如纳入本次发布，按任务 6 完成联调。

|顺序|工作项|主要验收编号|
|---|---|---|
|1 · P0|资料撤回期间的答复、历史与课堂记录|S06|
|2 · P1|从实验页选资料、授权到收到可核对引用的答案|S02、S04、S05|
|3 · P1|查看当前实验的学习证据，应用讲解偏好|S07、S08|
|4 · P1|主动提示触发、关闭与定位画布|S09、S10、S12|
|5 · P1|教师发布的四个参数在新实验中生效|T11|
|6 · 复验|补齐现有脚本覆盖空白，明确规则与真实模型的验收范围|其余部分验证项、T07|

任务 1 优先合入，并作为开放班级资料问答的门槛。任务 2 的集成验收依赖任务 1。任务 3、4 可独立开发，任务 5 复用它们接好的教学与定位逻辑。

## 1　P0 · 资料撤回期间的答复、历史与课堂记录

**现场证据**　教师发布全加器资料。学生选中并授权；模拟模型进入等待后，教师撤回该资料。现有路由返回 200 和 `grounding=unavailable`，引用数组为空。合成回答仍出现在响应和历史。代码入口为 [studyAssistantRoutes.js](../../../prototype/server/studyAssistantRoutes.js)、[retrieval.js](../../../prototype/server/xiaoxin/retrieval.js) 和 [引用集成测试](../../../prototype/server/xiaoxin/phase2-references.test.mjs)。

**具体改法**

1. 模型调用前由服务端验证并保存**实际送入模型**的资料标识、版本和摘要。授权失效时可提示重新选择，或让学生主动继续公开课程问答。已授权资料的前置解析、长度和数量上限沿用既有实现。
2. 模型返回后，对那一组资料重新检查所有权、班级资格、发布状态、版本和摘要。只要其中一条失效，就丢弃这次依赖失效资料的回答。优先返回明确的资料变更提示，例如“课程资料已变更，请重新选择后再提问”，并保留学生的问题输入。
3. 将课堂阶段复查放在落库之前。对仍有效的请求，把对话记录与课堂联动写入放在同一事务里。授权失效或阶段过期时，学生响应、问答历史和课堂记录均不带前一轮模型输出。引用有效时沿用现有历史脱敏。兼容旧的无引用答疑。
4. 在现有测试中新建可控的等待点。使用唯一的合成内容标记验证响应、历史和课堂记录，覆盖撤回、退班、换版本，以及多条已用资料中仅一条失效。用有效引用、课堂切换和普通公开问答作对照。若发现已存历史有同类内容，仅汇报影响范围及处理建议，由负责人核定。

**交回标准**　测试在修复前能复现，修复后应看到清晰的资料变更反馈，合成标记在响应与历史均不可见，课堂完成状态保持原值，重新选择后可成功问答。

## 2　P1 · 从实验页选资料到收到可定位引用

**现场证据**　实验页默认同时搜索课程与班级资料，发出的请求缺 `classId`，返回 400。取消班级范围后能勾选并看到发送预览。随后“帮我诊断当前电路”只发 `challengeId`、`evidence`、`classId`、`taskId`，预览里的资料没有后续发送路径。

**涉及文件**　[LabPage.jsx](../../../prototype/src/components/LabPage.jsx)、[LearningCoachPanel.jsx](../../../prototype/src/components/LearningCoachPanel.jsx)、[SourcePicker.jsx](../../../prototype/src/components/ai/SourcePicker.jsx)、[CitationList.jsx](../../../prototype/src/components/ai/CitationList.jsx)、[XiaoxinPanel.jsx](../../../prototype/src/components/ai/XiaoxinPanel.jsx)。复用既有问答服务 `/api/student/study-assistant` 和学生端资料接口。

- 让实验的诊断入口和资料检索共享当前班级、任务和实验上下文，以服务端成员关系校验为准。多班学生用当前明确选择的班级，游客、个人练习或未选班级时可直接使用公开搜索。
- 在同一小芯面板提供清楚的“用所选资料提问”路径。在发问前给出预览并让学生确认。实际问答请求包含 `referenceConsent: 'selected-references'` 与当前勾选的 `{ref,version,digest}`。服务端回读原文。在真实电路诊断按钮旁说明用途，让诊断仍基于实验事实。
- 把“已选资料”与“回答引用”分开展示。用服务端返回的 citations 和 grounding 渲染回答。引句失效、无法定位或无页码时给出相应反馈，无页码用段号。切换账号、班级、实验或资料版本时清空临时选择并丢弃迟到结果。
- 浏览器走完整路径。建两个合成班，确认默认搜索有合法班级上下文；分别验证本人笔记、跨班拒绝、未授权、选中授权、撤回后重选。检查网络请求与可见答复，导出的证据只保留字段名、状态码和合成引用别名。

## 3　P1 · 学习证据与讲解偏好

**现场证据**　实验页传了实验名称，未将实验 ID 带入学习证据查询。以课程范围打开偏好页时，`GET /api/student/xiaoxin/evidence` 收到空实验 ID，返回 400。真实页面可保存 `example_first`，讲解服务未消费该偏好。

**涉及文件**　[偏好面板](../../../prototype/src/components/ai/XiaoxinPreferences.jsx)、[偏好服务](../../../prototype/server/xiaoxin/preferences.js)、[学生路由](../../../prototype/server/xiaoxin/routes.js)、[答疑路由](../../../prototype/server/studyAssistantRoutes.js) 和 [实验教学服务](../../../prototype/server/learningCoach.js)。

- 给偏好界面分别传课程或实验的偏好范围，以及学习证据使用的 `challengeId`。有实验时显示本人最多三条服务端观察事实；无实验时提示进入实验查看。读取失败给出可重试的状态，空结果表达当前暂无记录。
- 复用服务端的 `effective()` 解析已确认的偏好。实验偏好优先于课程偏好，撤销后回到有效的上一层。统一课内讲解的优先级，先满足受限模式、结构事实和复测规则，再使用学生表达偏好、教师策略和系统默认。提示详略仅改变文案。
- 支持规格中的偏好确认、版本冲突提示和撤销。若把偏好用于外部问答，按已同意的本轮范围重新验证后只传固定教学指令。确认、冲突与撤销仍由已有偏好接口处理。

**交回标准**　同一个全加器事实在“先给例子”和“先提问”两种已确认偏好下，首段和引导顺序可辨认。精简提示仍保留关键证据。刷新或重新登录保留偏好，撤销后恢复；当前实验的学习证据请求含合法实验 ID，无 400。

## 4　P1 · 主动提示与画布定位

**现场证据**　同一次真实诊断中，三个不同草稿都记为 `structure`，服务只识别 `wiring`、`sum`、`carry`，返回 `offered=false, reason=steps`。已有开启偏好时，提示卡的关闭按钮固定用版本 0，得到 409。点击“看看”的产品回调为空。

**涉及文件**　[检测记录](../../../prototype/server/xiaoxin/hooks.js)、[提示服务](../../../prototype/server/xiaoxin/nudges.js)、[实验页](../../../prototype/src/components/LabPage.jsx)、[提示卡](../../../prototype/src/components/ai/XiaoxinNudge.jsx)、[定位校验](../../../prototype/src/components/ai/labFocus.js)。

1. 对齐真实检测信号与提示连续性规则。结构缺线、和位与进位分别使用对应文案。保持相同信号、不同草稿、有效班级与任务范围、同任务一次、十分钟冷却。通过、异类、未知原因、正在复测或受限场景应打断或抑制。诊断或复验返回新 revision 后再申请提示；按学生、实验、run 和 revision 管理提示状态。
2. 构造关闭操作时先读当前有效偏好的来源范围和版本。服务端成功保存后再更新前端状态。409 显示刷新反馈，并使下一次操作使用正确版本。测试实验级开启覆盖课程级设置的情形。
3. 将“看看”接到当前画布。仅从已有检测事实生成定位目标，校验 run、revision、草稿指纹以及当前节点或端口。定位目标不可用时显示首个失败行。窄屏先收起面板，再定位。同步清除过期高亮，保留焦点与减少动态效果支持。
4. 用一张真实电路逐次触发、复核提示原因、点击定位，再在草稿变化后检查过期反馈。比较操作前后的连线摘要。另测双标签申领、关闭、重新打开面板和受限模式。纯函数测试继续负责无合法节点与非法目标边界。

## 5　P1 · 教师策略参数生效与实验版本冻结

**现场证据**　原 run 版本为 0，发布后新 run 保存版本 1 和四项配置。新旧报告的讲解和第一层提示相同。在 `nudgeAfter=4` 的新 run 中，三条合成同类记录已获得 201 提示。现有 `diagnose` 先等待规划结果，随后才读取策略版本。

**涉及文件**　[诊断路由](../../../prototype/server/learningCoachRoutes.js)、[策略快照](../../../prototype/server/xiaoxin/hooks.js)、[策略仓库](../../../prototype/server/xiaoxin/policyRepository.js)、[提示服务](../../../prototype/server/xiaoxin/nudges.js)、[教师策略页](../../../prototype/src/components/TeacherXiaoxinPolicy.jsx)。沿用 [第三阶段参数定义](../06-phase3.md)。

- 在首次异步规划前取出本轮策略和摘要。用同一份快照生成教学计划，并在创建 run 的事务内保存它。随后验证、提示和复测继续从该 run 读配置。旧 run 缺少快照时按既有兼容口径处理，保留缺失标记。普通发布和回退只影响后续 run，现有停用保护与在途复测要回归。
- 四个参数逐个做行为断言，使用同一个有确定结果的全加器夹具。课堂正式计分和答题限制仍由既有服务裁决。

|参数|最小可观察结果|
|---|---|
|explanationOrder|有可信反例时，`counterexample_first` 首先展示反例，`concept_first` 先给相关概念。结构错误优先。|
|nudgeAfter|阈值 3 在第三次符合条件时签发。阈值 4 在第三次不签发，第四次签发。关闭偏好、冷却和受限模式仍生效。|
|focusMode|`case` 聚焦失败行，`node` 在目标可核对时聚焦当前元件；目标缺失回到失败行。|
|hintTone|`brief` 与 `standard` 给出可辨认的长短差异，并且第一到第四层的内容边界保持一致。|

**交回标准**　提供旧版本、新发布版本和回退到 0 的测试。增加一个在模型等待中发布新策略的测试，证明在途 run 的配置、输出和保存版本一致；之后新开的 run 接到已发布版本。保留已通过的审批、并发发布、审计日志失败回滚和课堂计分检查。

## 6　复验与交回

从 `prototype/` 执行。首次建立隔离运行环境时先确认浏览器依赖可用。运行器为浏览器检查创建临时账号和数据库。

~~~powershell
$env:DEEPSEEK_API_KEY=''
$env:MINDMAP_API_KEY=''
$xiaoxinTests = Get-ChildItem server/xiaoxin -Filter *.test.mjs | ForEach-Object FullName
node --test --test-concurrency=3 @xiaoxinTests src/components/ai/xiaoxinPolicy.test.mjs src/components/ai/labFocus.test.mjs server/learningCoachRoutes.test.mjs server/learningCoachRepository.test.mjs server/studyAssistantRoutes.test.mjs server/studyAssistant.test.mjs server/studyEngagementRoutes.test.mjs server/teacherAssistant.test.mjs
node scripts/evaluate-xiaoxin.mjs --mode=fixture
$env:VITE_XIAOXIN_V2='true'
npm run build -- --manifest
node scripts/run-browser-qa.mjs scripts/verify-xiaoxin-v2.mjs --production --seed-demo
~~~

- **补真实页面断言。** 扩展现有浏览器脚本或增加正式登记的专项脚本。覆盖资料选中至答案、主动提示至画布、偏好至讲解、教师发布后学生实际行为。通过的测试名称应对应实际执行步骤。鼠标、键盘和窄屏各至少走一次受影响主流程。
- **区分验收范围。** 本轮基线是 136 项自动化和 9 项浏览器检查通过，仍有 23 项部分验证。优先补真机软键盘、关闭开关后重建、断网和 5xx、跨账号或班级切换，以及受限模式走查。在 46 项清单副本里填写实际结果与证据。真实设备和线上场景需注明实际覆盖。
- **T07 专家复核。** 规则复核可以独立交付。真实模型专家若纳入本次交付，须接通运行时 requester，验证去标识化输入、预算、超时、分歧和人工审批。离线数据保持 `mockMode=true`，规则审核和模型审核照实显示。
- **提交内容。** 提交所有改动文件、复现前后结果、成功与拒绝截图、测试命令与退出码、46 项清单更新、开关和回退验证说明。证据可保存在 `qa-artifacts/xiaoxin/<run-id>/`。复验通过后再请验收方签收，涉及资料撤回、越权、错误计分或策略失效的缺口优先处理。

## 可直接派给接手者

> 请在芯游记工作区按本报告完成小芯 V2 的三阶段修复。先取当前 Git 状态并保护在途修改。按任务 1 至 5 提交可运行改动，先复现 P0，修好授权失效时的答复、历史和课堂写入，再接通资料、偏好、提示与定位，最后验证教师四项策略真的改变学生端行为。按任务 6 复测并更新 46 项清单，提供合成环境的验收证据和回退说明。真实模型专家如果暂未验收，请记录实际状态。修改完成后交回本次代码与证据进行独立复验。
