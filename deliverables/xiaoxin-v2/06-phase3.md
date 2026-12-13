# 06　第三阶段交接手册 · 验证教学策略，交给教师决定是否采用

**接手任务**　以已通过第二阶段验收的代码为基线。完成课堂记录、离线评测、专家协作、教师审核、策略发布与回退，交回 07 中 T01～T14 的证据。路径相对 prototype/。下列 API、开关和默认阈值为新增设计。上线与真实班级试点是独立动作，开发和验收只使用隔离环境。

## P3.1　先把记录补全

现有 learning_coach_runs.retest_json 保存当前轮，新的复测可覆盖上一轮。learning_coach_events 有 retest_started、hint、retest_submitted 等事件，但旧事件未必具备当时的策略版本、覆盖率和提示口径。不能用当前配置反向推断历史。

在 db.js 第二阶段迁移后执行 [phase3.sql](reference/phase3.sql)。新增 server/xiaoxin/policyRepository.js、evaluation.js、reviewers.js、teacherRoutes.js 和 server/xiaoxin/phase3.test.mjs。保留原 run、task、event 和原有教师导出字段。迁移可重复，外键检查通过。先验证旧库读写，再开功能。

- XX_EVALUATION 开启新记录与指标。XX_POLICY_REVIEW 控制教师草稿和审核。XX_POLICY_APPLY 控制新诊断是否读取已发布策略，依赖前两者。XX_EXPERT_REVIEW 为可选的模型复核路径，默认关闭。纯规则复核始终可用。开关由服务端读取，按角色下发权限摘要。
- 首期策略单元固定为 classId + challengeId + skill='tutoring'，内部使用 P1 的多种教学技能。每个单元最多一个 active。个人练习、未启用班级和无可用版本均为版本 0。版本 0 代表代码内经过校验的基线，需同时保存构建版本及配置摘要。
- 发起 diagnose 时在外部调用前取本轮配置并冻结。将本次实际采用的配置、策略 ID、版本与摘要在创建 run 的同一事务写入 xx_run_policy。禁止异步返回后重新查最新版本冒充原版本。一个 run 中的验证、提示和复测沿用该快照。教师停用后新 run 回到基线。在途流程遇到安全紧急停用时停止生成增强建议，保留原始判分与记录并标注中止，绝不能把混合样本计作单一策略。
- 在原 /retest 事务创建 xx_retest_facts(run_id,attempt)。started_at 取服务器时间，prior_hint 记录开始前是否已经领取过提示。题型基于实际生成器标识，普通输出预测为 input_prediction，有专门变式题的生成器经确认可记 transfer_item，其余 unknown。重复按题目输入签名与诊断及已知既往集合比较，不能确定记 NULL。不要把 expected、答案或 caseKey 下发或复制到统计表。
- /retest/submit 复用服务端 result.passed 和 test.usedHint，在同一事务更新指定 attempt 且 submitted_at IS NULL，写入实际提交时间。重复提交沿用原 409 和事务回滚。若同一个 run 在打开开关前已开始且缺起始事实，保留原成绩并标为旧数据，不虚构起点。新记录发生写入错误应整笔回滚，不丢失原始尝试或重复发放任务。对原 repo.update 增加 revision 条件更新检查，写事件、完成任务和事实记录必须一致。
- 时间统一 UTC，显示时转换为学校采用的时区。旧记录缺失用「未记录」区分真实零值。旧数据仅展示可核验的描述统计，不纳入策略效果归因。不要与第 5 章独立增值评价、学习火花或默契值合并。

## P3.2　评测与对照

### 技术评测

先运行 npm run eval:learning-coach。原 scripts/evaluate-learning-coach.mjs 用合成缺线样例检查全加器。保留原脚本输出，另建 scripts/evaluate-xiaoxin.mjs，输出到独立 qa-artifacts/xiaoxin/<run-id>/。每次保存 fixtureVersion、构建号、策略摘要、是否真实模型、是否教师标注、耗时、逐案原因和失败样例。教师确认前一律 marked reviewedByTeacher=false，合成回归 classroomEvidence=false。

新增题组包含正确线路、未知输出、已知反例、跨来源冲突、撤回资料、无资料、答题受限、授权缺失、工具乱序、提前给答案、超时和服务降级。每个样例注明输入、允许资料、预期技能、禁止动作、预期下一步和独立标注来源。固定同一批输入与预算，对照 A 原规则、B 单助教加工具、C 助教加复核。CI 使用依赖注入的固定响应，区分模拟输出与线上能力。不得因没有真实模型把 B/C 记为真实有效。

| 指标 | 计算 | 判读 |
|---|---|---|
| 事实一致率 | 与独立标注的输出、结构及通过状态全部一致的样例 / 有标注样例 | 同时列错误样例，不能让生成模型自己给分 |
| 引文可定位率 | 有权限且在当前版本可回读的引文 / 展示的全部引文 | 同列需要资料却无匹配的例数，分母 0 为无数据 |
| 提示越级、越权、提前泄题、改分 | 分类别计数并列用例编号 | 任意一项非零禁止进入审核通过 |
| 策略命中率 | 选中允许技能之一的样例 / 已标注策略样例 | 多种教学方式可并列正确 |
| 性能与代价 | P50、P95、外部调用次数、超时与回退次数、可观测 token | 无价格或 token 证据不填成本；模拟延迟不当生产延迟 |

### 课堂指标

使用 [next-phases.mjs](reference/next-phases.mjs) 的 summarize 作口径示例。查询先按教师权限、班级、实验、半开区间 [from,to) 和可纳入的起点过滤；按 UTC 毫秒比较，取截止时刻前已提交的结果。以 owner、class、challenge、task 分组，限定期内首个开始，按 started_at、run_id、attempt 排序。跨策略先去重，再按首轮绑定版本归组。自主练习 task 为空时同一学生同实验在区间内最多计一次。人数与任务样本数分别显示。

- 首轮提交率 = 首轮已提交 / 首轮已开始。未交数 = 首轮已开始 − 首轮已提交。晚于截止时间提交按当时未交。
- 首轮通过率 = 首轮通过 / 首轮已提交。第一次失败后来通过仍计为首轮失败。另列后续通过，不能覆盖首轮。
- 无提示首轮通过率 = 开始前未领提示且本轮未使用提示的通过数 / 满足同条件的首轮已提交数。未知提示状态不混入。这里的「无提示」仅涵盖平台记录的实验诊断提示，不代表没有其他学习帮助。
- 同规格输入预测、重复输入、题型未记录分层展示。即使 transfer_item 也需排除重复、核对题型和难度，才可讨论迁移。仅有相关性时写「观察到差异」，不宣传因果效果。
- 分母为 0 返回 null，界面显示「暂无数据」。同班同实验不同时间段也可能存在任务难度、参与者和自选偏差，界面显示范围和缺失数。不足 5 名不同学生的分组默认只提示样本不足，隐藏细分数与导出，避免通过合计反推小组。此阈值是建议的产品默认值。无正式试点授权不自动分配学生做 A/B 实验。

## P3.3　专家协作与改进建议

先做三种职责分离的服务端角色。以现有 teacherAssistant.js、TeacherCoachReview.jsx、TeacherAssistantReport.jsx 的入口和脱敏流程为基础。

1. **事实核验**。确定性检查实验结果、受权来源 ID、引用版本、已用提示、题型、分母与事实摘要。输出 {decision,evidenceIds,violations}。任何数据权限、隐藏答案或评分问题一票否决。
2. **教学设计**。按班级匿名聚合生成一个可执行草稿。例「首次失败集中于进位，建议先展示一条反例再追问」。输出有限配置、理由、适用场景、风险、可复验指标。样本不足只建议收集证据。模型关闭时使用规则模板。
3. **独立复核**。另一个只读复核器只接收允许的匿名证据、候选配置和审核规则，检查与证据不符、误报、泄题及不当推断。输出 approve_candidate、revise 或 block。复核模型与起草模型相同须注明，不能声称独立模型验证。角色意见冲突、资料失效、超时或异常只进入待复核状态，不能自动发布。

新增调用仅在教师点击生成或复核、且功能已配置时发生。模型只看去身份的最小聚合与固定证据别名，禁止真实姓名、个人明细、整段对话、原始接线、私有资料、题目答案和令牌。最多一次起草和一次复核，总预算建议 16 秒，超时走规则草稿并标记。每个角色记录版本、输入摘要、时间和结果，绝不记录隐藏推理。模型没有数据库写权限。规则单独完成时标「规则复核」，模型执行失败时必须明示缺失并由教师按规则重审。

### 策略可修改范围

仅接受完整的白名单配置。未知键、自由脚本、外部 URL、模型名、提示正文、评分与权限项全部拒绝。配置示例：

~~~json
{"explanationOrder":"counterexample_first","nudgeAfter":3,"focusMode":"case","hintTone":"brief"}
~~~

- explanationOrder 取 concept_first 或 counterexample_first，只作用于有可靠事实的讲解排序。结构问题和受限阶段始终优先。
- nudgeAfter 取 3 或 4。把 P2 的固定三次判断改成读取该 run 快照的 N 次，草稿去重、十分钟冷却、主动提示偏好和每任务一次照旧。
- focusMode 取 case 或 node。无可信节点时始终回到检测行。hintTone 取 brief 或 standard。学生明确选择的表达偏好优先于班级默认。
- 固定优先顺序为系统与课程限制 → 学生授权 → 已验证事实 → 个人偏好 → 教师生效配置 → 代码基线。应用侧编写每个参数实际改变行为的测试。禁止仅保存字段却从未读取。

## P3.4　教师端与 API

在「教师看板 → 已有实验诊断/补练区域 → 教学策略」增加入口。第一屏为班级、实验、时间、版本筛选和样本口径；第二屏显示证据、版本差异、失败案例与角色意见；第三屏提供审核、发布范围确认、历史版本和回退。显示「当前使用」「下一轮生效」两个状态。卡片、表格为实底，抽屉外壳沿用 P1 视觉。班级切换立即清空选择，教师只读演示不能改动。

新增前缀 /api/teacher/classes/:classId/xiaoxin，按原 teacherOwnsClass 校验班级和活动状态。所有写请求校验教师身份、当前归属、版本和只读状态；跨班 ID 一律 404，不让客户端指定 actor。外部调用返回后重新核验。GET 均 no-store。

| 路由 | 契约 |
|---|---|
| GET /metrics?challengeId=…&from=…&to=… | 返回时区、时间、教学任务数、不同人数、分母、缺失、题型、版本和不可比较原因。服务端限制范围与合法实验 |
| GET /policies?challengeId=… | 当前生效版本、候选列表、可用操作，历史分页 |
| GET /policies/:id | 安全配置、与基线差异、修订号、证据摘要、评测、审核记录 |
| POST /suggestions | {challengeId,from,to,mode} → 临时建议及证据别名，无发布副作用。服务端重算，按教师限频 |
| POST /policies | {challengeId,baseVersion,settings,reason} → 201 draft。服务器分配版本、revision=1，重算可见证据，不信任浏览器上报的指标 |
| PATCH /policies/:id | {revision,settings,reason} 仅 draft 可改，清空失效评测和审核结果 |
| POST /policies/:id/review | {revision} → 生成当前配置摘要、固定集评测、复核意见与 evidence_json。失败保留 draft 和原因，成功进入 review |
| POST /policies/:id/decision | {revision,decision,reason} 人工 approve 或 reject。检查证据和当前配置相符、无阻断项 |
| POST /policies/:id/activate | {revision,baseVersion,confirmed:true} 核对当前生效版本，事务切换并返回下一轮生效说明 |
| POST /policies/:id/rollback | {revision,targetVersion,confirmed:true,reason} 只对 active 执行。恢复同班同实验经审核且仍安全的历史版本，或 0 基线 |

状态为 draft → review → approved → active → retired，review 也可进入 rejected。拒绝或需要修改时由原草稿复制新版本，保留原记录。version 为不可复用的配置发布序号，revision 为同一行的乐观锁。baseVersion 取起草时的当前生效版本。允许任课教师审阅系统建议，必须真实点击确认，不能让模型替教师签字。

每次状态转换在一个短事务内更新 WHERE id=? AND class_id=? AND revision=? AND state=?，校验 changes=1，追加 xx_policy_log。模型请求和评测在事务外完成，写回时复核权限、版本、来源和配置摘要。发布先退休旧 active，再激活新行；任一步失败全部回滚。重复确认或并发发布返回 409 并刷新。撤销到非零版本时复制已审核旧配置为新版本，记录来源和再次核验结果；旧版本失效只能回到 0。回到 0 退休现行配置，记录操作，不写伪造的 v0 行。跨班、越级和受阻配置都不可发布。

## P3.5　交付与回退

依次交付迁移及事实采集、评测脚本与口径、三角色只读建议、教师审核、版本切换、回退演练。输出一份可重算 JSON 和一个脱敏可读报告，按 07 核验。关闭 XX_POLICY_APPLY 后新 run 使用基线；依次停用模型复核、审核写入、评测采集。已开始的复测照常评分，记录完整性优先，明确哪些指标不可用。保留审计和历史版本。禁止原地改写既往策略、分数或演示数据。
