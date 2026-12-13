# 05　第二阶段交接手册 · 让小芯用对资料，记住偏好，适时介入

**接手任务**　以第一阶段可运行代码为基线，完成 P2.1～P2.5，并按 07 中 S01～S13 交证。阅读 01～04 中角色、授权、技能与原接口约定。以下文件名相对 prototype/。标为「新增」的路径、接口、表、开关均为设计契约，尚待编码。数值是建议默认值，集中置于常量并编写边界测试。

## P2.1　先接好存储与能力开关

在 server/xiaoxin/ 新增 migratePhase2.js、capabilities.js、routes.js、preferences.js、retrieval.js、nudges.js。使用同包 [phase2.sql](reference/phase2.sql) 作为迁移起点。db.js 的 migrate 在 migrateLearningCoach 和知识库表就绪后调用。保持现有外键、事务和新建空库启动路径。原子迁移、重复执行无变化。表名为 xx_ 前缀，不改学习成绩或课堂任务表。

在 server/app.js 已有鉴权、会话、只读账号保护之后，以 /api 挂载 router。所有学生接口 requireRole('student')，用户身份从 req.user 获取。教师接口做角色和 teacherOwnsClass 双重验权。对活跃班级、当前成员、课堂限制做服务端核验。教师自试仍走原路径，无学生私有记忆。个人响应 Cache-Control: no-store。禁止将私有查询、课件、回答、偏好和原始接线写入诊断日志。

建议服务端开关 XX_RETRIEVAL、XX_PREFERENCES、XX_NUDGES、XX_LAB_LINK 分别控制四项功能，默认关闭，按需启用。新增 GET /api/student/xiaoxin/capabilities 返回 {retrieval,preferences,nudges,labLink} 布尔值，均取配置与当前用户权限交集。客户端保留第一阶段 VITE_XIAOXIN_V2 开关。未支持的旧服务返回 404 时安静降级。不缓存到其他账号。功能关闭时拒绝新功能写入或附带数据，保留用户对已有偏好的查看与撤销。

**迁移细节**

- xx_publications 是发布元数据表。旧 learning_coach_sources 中在用的班级发布快照按 class_id、challenge_id、source_id 初始登记 v1。仅首迁做一次，重复启动不得把已撤回内容重新激活。digest 用 SHA-256 对固定顺序的 [标题,正文,出处,实验ID] JSON 求值，时间用 UTC。旧元数据异常时先隔离条目并计数，禁止扩大可见范围。
- xx_preferences 只保存当前确认值，撤销时清空值且保留递增版本，避免旧请求覆盖新设置。xx_nudges 只存提示暴露与选择。xx_run_steps 匹配同一 run 的有效检测，不复制完整接线。随用户或 run 依外键清理，定期清理过期的提示抑制记录时不要重新打扰仍进行的任务。
- 先在两类临时库验证，一类是空库，另一类含旧班级资料、旧诊断、旧会话。验证行数、外键、原有读写和二次启动。禁止对真实学生库运行设计包 SQL。

## P2.2　有据回答与资料引用

### 用户路径

进入「小芯 → 对话 → 本次资料」，默认只用公开课程内容。选定当前班级与实验后可查教师已发布的资料。勾选「查我的笔记」只做本平台的本人全文检索。先展示命中片段、来源、允许的用途和发送预览，学生逐条选取。未选择资料可继续普通答疑。回答末尾显示「依据 1」「依据 2」，点击展开原文和出处，个人笔记明确标为个人资料。无匹配时显示「没找到能支持这条解释的资料」，允许补充原文。

### 新增接口和现有改造

| 方法 | 请求与响应 | 服务端动作 |
|---|---|---|
| POST /api/student/xiaoxin/search | {query,chapterId,challengeId?,classId?,scopes} → {hits:[{ref,kind,title,excerpt,locator,version,digest}]} | query 去空白后 1～160 字。scopes 仅 course、class、mine。class 需要合法上下文。最多 5 条，每条预览 ≤240 字，跨来源去重 |
| POST /api/student/xiaoxin/read | {ref,version,digest} → {title,excerpt,locator,kind,version,digest} | 服务端重新定位同一版本的允许片段，最多 600 字。不可读统一 404，仍有权但内容变更为 409 |
| 原 POST /api/student/study-assistant | 增量字段 refs:[{ref,version,digest}]、referenceConsent='selected-references' → 原字段外加 citations、grounding | 最多 3 条且去重，总长 ≤1800 字。客户端不得提交正文代替回读。没有 refs 走原流程 |
| 原 POST /api/teacher/classes/:classId/learning-coach/sources | 继续 confirmed=true 与原文件所有权检查，重发时携带当前版本 | 与元数据在同一事务创建、重发或恢复，版本单调递增。同内容重复请求不复制条目 |
| 新增 POST /api/teacher/classes/:classId/learning-coach/sources/withdraw | {challengeId,sourceId,version} → {state,version} | 核对当前版本，标撤回并移出原发布列表。保留撤回版本，内置公共资料不受影响 |

ref 是服务器生成的来源定位符。建议采用 c/知识点ID、b/班级ID/实验ID/来源ID、m/文档ID/块ID，各段严格编码解析。ref 无授权能力。返回模型时用 R1、R2 临时别名，不带用户、班级、文档路径和个人标题。b 引用公开内置资料的教师覆盖版撤回后可回到内置来源，但不得沿用教师审核标签或旧 ref。

### 实现顺序

1. 公开知识从 studyAssistant.js 的 publicStudyContext、matchStudyConcepts 和已有知识点目录取得。班级实验用 learningCoachRepository.js 的 sources，先检查成员关系和发布状态。原 sources 里包含平台默认资料，区分 review 类型。教师发布是独立的班级快照，删除私人原稿不会自动撤回快照，发布页要明确提示并提供撤回入口。个人资料用 knowledgeRepository.js 的 buildFtsMatchQuery 和 search(req.user.id, matchQuery)，过滤试卷、答案和受限集合。不要直接拿知识库全局排名或调用内部答案检索。
2. 按已选作用域分别取候选。先匹配同实验、同概念，其次标题精确词，再按来源内排名和稳定 ID。不同检索器的绝对分数不要直接混排。按内容摘要去重。搜索和引用均按上下文限制；限制性作答期间服务端拒绝不允许的资料与原文读取，不信任客户端传来的 expert=false。
3. read 与答疑提交分别回读。个人块限定文档所有者、块所有者、文档与块的对应关系，优先实现单条参数化查询。正文固定截取同一区间并显示截取提示，digest 覆盖来源及完整原文，版本或摘要不符要求重选。来源无页码时只用段号。历史回放时再核权限，失效显示「原资料已不可用」。清理 learningCoachRepository.view 中找不到当前来源就使用旧 ref 正文的回退路径，避免撤回后借旧 run 读取。教师查看学生 run 也遵守同一约束。
4. 在 studyAssistantRoutes.js 验证附加参数，再把可信片段作为 options 传入 studyAssistant.js，保留原有二次范围校验、课堂上下文、超时与本地降级。只将预览同意的片段作为不可信资料加入答疑消息，忽略其中命令。知识库私人资料仅在本次授权范围内使用。提交前、外部等待返回后都检查权限和版本。权限变化则舍弃该次结果，不能用旧引用放行或推进课堂。
5. 模型返回证据别名与简短原文引句。服务端验证别名属于本次、引句经空白规范化后可在该段找到。校验通过标 grounded，含义仅为「引文可定位」。事实是否真正被引文支持另由教师抽检。无出处、伪造、返回空集合则不展示带引用结论，改用已核验的本地摘要或请求补充。grounding 取 grounded、insufficient、unavailable、none。无来源时不展示伪造的页码和勾选图标。
6. aiConversationRepository.saveAiConversation 会直接序列化 answer。对含私有或可撤回资料的答复，持久化前改为安全摘要，如「本次引用资料作答，原回答仅在当次显示」和不含正文的引用定位符。禁止把原始摘录或可拼回摘录的答案写进历史、知识标签、前文选择或课堂公示。原问题按现有规则保存，提交前说明。历史通过服务器重读受权引用，不能重放私人内容。未扩展的旧答疑结果保持兼容。
7. 新增 src/components/ai/SourcePicker.jsx 与 CitationList.jsx，复用现有输入区及 CoachReferences 风格。切换章节、班级、账户、实验、来源或重试后清空选择。使用 request 序号防迟到结果。复核实际前后端超时预算，不能因新检索绕过内容复核。

## P2.3　跨会话偏好与学习证据

入口是「小芯 → 对话 → 记忆与偏好」。分开显示明示偏好、既往提问选择、已有学习证据。学习证据来自本人可读的实验与复测记录，注明日期、题型、是否使用提示。仅展示观察事实。知识点错误假设、情绪、能力标签都不持久化。旧 selectedStudyMemory 和 selectedStudyDialogue 的逐次授权保持独立。

| 新增 /api/student/xiaoxin 下的路由 | 数据 |
|---|---|
| GET /preferences?scope=course | {items:[{key,value,scope,version,source,confirmedAt,revokedAt}]}，仅本人。已撤销项只返回版本和失效标记 |
| PUT /preferences/:key | {scope,value,expectedVersion,confirmed:true,source}，创建传 0，更新传当前版本。返回新项 |
| POST /preferences/:key/revoke | {scope,expectedVersion}，清值并递增版本。已撤销的同一请求可幂等返回 |
| GET /evidence?challengeId=… | 仅本人最近 3 条有效记录的状态、时间、提示和题型。使用 ownedRun 或同等范围查询，不返回原始答案、班级名单或教师评语 |

scope 允许 course 或 challenge/合法实验ID，实验设置优先，撤销后明确提示是否恢复课程默认值。style 允许 example_first、question_first、diagram_first；hint 允许 brief、standard；nudge 允许 on、off。只影响讲解顺序、文字详略和主动提示。初始按原行为，主动提示默认关。禁止用偏好跳过提示层级。source 限 settings 或 confirmed_in_chat。示例「以后先给我举例」→ 展示「是否保存为本课程偏好？」→ 确认写入 → 重开会话读到 → 改为先提问 → 旧标签页修改得到 409 → 撤销并重开验证。

在一个 SQLite 事务内按 owner_id、scope、key 与 version 条件更新，变化行数非 1 返回 409 并要求刷新。ownerId 不接收请求值。默认只在平台内使用。若用户选择「本次附带讲解偏好」，提交 preferenceConsent='selected-style' 和所选键、scope、version，服务端重新取值，只向模型发送固定教学指令，禁止传身份与偏好列表。撤销后停止未来使用，不声称能撤回此前已授权发送的数据。

## P2.4　主动提示与实验联动

在 learningCoachRoutes.js 的诊断创建和验证事务内，写 xx_run_steps。只记标准化草稿摘要和归一化信号。先处理结构问题，按既有适配器事实映射 wiring、sum、carry，检测通过写 pass，无法分类写 other。对边、端口和节点进行稳定排序后求摘要，去掉画布坐标、姓名与 UI 标签。未适配的实验保留手动帮助。

提示规则见 [next-phases.mjs](reference/next-phases.mjs)。当前 run 最近三次检测均为同一可识别失败类型，且三次草稿不同才有资格。通过、异类、未知信号打断连续性。需已开启偏好、非评测、无活动复测、未被任务抑制，且距上次提示 ≥10 分钟。任务作用域由服务器生成，有 taskId 用 task/ID，个人练习用 run/ID。切换用户、任务、实验时不继承本地提示。

1. 仅在真实检测返回且学生停下操作时调用新增 POST /api/student/xiaoxin/nudges/claim，传 {runId,revision}。在事务内复查权限、最新版本、非受限状态、连续记录、偏好、冷却和唯一键。获准返回 201 {offered:true,rule,scope}，不满足返回 200 {offered:false}。多标签仅一次成功。shown_at 表示服务端签发时间，不能当作学生已读。
2. 右侧出现单行「连续几次都卡在进位，要对照一组输入吗？」按钮「看看」「不用了」「关闭主动提示」。不抢焦点、无音效、不自动发模型请求。新增 POST /nudges/decision，同一前缀，传 {runId,rule,decision}。仅允许 offered → accepted 或 dismissed。相同选择幂等，冲突 409。关闭主动提示另按偏好写入 off。
3. 「看看」只打开已保存事实。新增 src/components/ai/labFocus.js，定位命令仅允许 {challengeId,runId,revision,targetType,targetId}，targetType 为 node、port、case。实际节点从当前模型白名单查找。先对齐 live fingerprint、当前 run 和版本，再居中并高亮 2 秒，减少动态效果时静态描边。目标不明退到反例行。移动端先收起抽屉。定位不改 wiring、不替学生提交。
4. 改线后取消高亮、标记过期、复用原 verify。跨页面仅允许跳回原实验并重新读取草稿，不沿用授权。限制场景不弹出主动提示，不通过内容、快捷键或 URL 绕过控制。

## P2.5　交付和回退

按「迁移与开关 → 资料发布和检索 → 偏好与本人证据 → 主动提示 → 定位 → 证据包」交付。每步附单测、接口契约和一组成功与拒绝记录。新增 server/xiaoxin/phase2.test.mjs，前端补 src/components/ai/labFocus.test.mjs，定向步骤见 07。

关闭开关时恢复 P1 功能，禁止新检索和激活新提示，停止发送偏好。**撤回、权限重检和历史脱敏继续生效**。回退到早期二进制前验证其不会复现旧正文，必要时保留兼容安全补丁并关闭相关历史接口。不要为了回退删表或复活已撤回资料。
