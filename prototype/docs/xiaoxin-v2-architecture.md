# 小芯 V2 三阶段实现契约（本次开发基线）

本文件是 `deliverables/xiaoxin-v2/01～07` 的可执行落地契约。路径均相对 `prototype/`。
所有模块遵循同一原则：**服务端独立鉴权 + 真实数据 + 明确降级**，前端只做展示与枚举映射。

## 0. 全局约定

- Node ≥22（本机 v24.13.1），Express 5，SQLite（better-sqlite3），React 19，Vite 6。
- 表名前缀 `xx_`；迁移只增不删、可重复执行、不写伪历史。
- 所有响应带 `Cache-Control: no-store`（个人数据）。
- 错误形态：`{error:'中文说明', code?}`；状态码 400/403/404/409/429/503。
- 身份只取自 `req.user`（`{id, role, username, displayName, profile}`）。
- 服务端开关一律读 `options.env ?? process.env`，默认全关，`1/true/yes/on` 为开。
- 禁止：真实账号写操作、正式库、付费模型、部署。

## 1. 文件划分（写作用域）

| 阶段 | 文件 | 负责人 |
|---|---|---|
| P1 | `server/xiaoxin/capabilities.js`、`server/xiaoxin/skills.js`、`server/xiaoxin/hooks.js` | Lead |
| P1 | `src/components/ai/XiaoxinAvatar.jsx`、`xiaoxin.css`、`xiaoxinPolicy.js`(+test)、`XiaoxinPanel.jsx` | UI-A |
| P2 | `server/xiaoxin/migratePhase2.js`、`retrieval.js`、`preferences.js`、`nudges.js`、`routes.js`、`phase2.test.mjs` | S2 |
| P2 | `src/components/ai/SourcePicker.jsx`、`CitationList.jsx`、`labFocus.js`(+test)、`XiaoxinPreferences.jsx`、`XiaoxinNudge.jsx` | UI-A（由 S2 交付契约） |
| P3 | `server/xiaoxin/migratePhase3.js`、`policyRepository.js`、`evaluation.js`、`reviewers.js`、`teacherRoutes.js`、`phase3.test.mjs`、`scripts/evaluate-xiaoxin.mjs` | S3 |
| P3 | `src/components/TeacherXiaoxinPolicy.jsx`(+css) | UI-B |
| 共享（仅 Lead 改） | `server/db.js`、`server/app.js`、`server/learningCoachRoutes.js`、`server/learningCoachRepository.js`、`src/App.jsx`、`src/components/LabPage.jsx`、`src/components/LearningCoachPanel.jsx`、`package.json`、`scripts/run-browser-qa.mjs` | Lead |

共享文件改动必须先与 Lead 对齐，其他成员只读。

## 2. 开关（服务端）

`readXiaoxinConfig(env)` → `{retrieval, preferences, nudges, labLink, evaluation, policyReview, policyApply, expertReview}`

| 变量 | 含义 | 依赖 |
|---|---|---|
| `XX_RETRIEVAL` | 资料检索 / 引用 | — |
| `XX_PREFERENCES` | 跨会话偏好 | — |
| `XX_NUDGES` | 主动提示 | `XX_PREFERENCES`（偏好关时不同时开启） |
| `XX_LAB_LINK` | 定位联动 | — |
| `XX_EVALUATION` | 课堂记录与指标 | — |
| `XX_POLICY_REVIEW` | 教师草稿与审核 | `XX_EVALUATION` |
| `XX_POLICY_APPLY` | 新诊断读取已发布策略 | 上两者 |
| `XX_EXPERT_REVIEW` | 模型复核（默认关，可用规则复核） | — |

## 3. P1 服务端

### 3.1 `capabilities.js`
```js
export const CAPABILITY_KEYS = ['retrieval','preferences','nudges','labLink'];
export const CONFIG_KEYS = [...CAPABILITY_KEYS,'evaluation','policyReview','policyApply','expertReview'];
export function readXiaoxinConfig(env = process.env): Record<CONFIG_KEYS, boolean>
export function studentCapabilities(env): {retrieval,preferences,nudges,labLink}   // 只读当前用户可见键
export function teacherCapabilities(env): {evaluation,policyReview,policyApply,expertReview}
```
`nudges` 需与 `preferences` 求交（偏好关 → 主动提示关）。

### 3.2 `skills.js`（教学技能注册表，纯函数）
```js
export const SKILLS = ['restricted','resume','review','transfer','structure','counterexample','concept','clarify'];
export const SKILL_VERSION = 1;
export function selectSkill({report=null, run=null, restricted=false, stale=false, unsupported=false}={})
// → {skill, version, caseIndex: number|null, action}
```
顺序严格按 04：restricted → resume(status==='retesting') → review(status==='retest_passed') → transfer(repaired) → structure(issues 或 actual==='unknown') → counterexample(存在 passed===false 行) → concept(无 report) → clarify。
`caseIndex` 必须指向 `report.cases` 中第一条 `passed===false` 的零基索引，否则 `null`。
`action` 映射：restricted:`limited`、resume:`answer`、review:`summary`、transfer:`retest`、structure:`inspect`、counterexample:`compare`、concept:`explain`、clarify:`ask`。

### 3.3 挂载点
- `learningCoachRepository.view(row)` 增加 `teaching` 字段：由已保存 `diagnosis_json`、`status`、`repaired` 派生 `selectSkill`。
- `learningCoachRoutes` 在 diagnose/verify/retest/retest-submit 事务内调用 `hooks.onX()`（见 3.4）。
- `app.js`：`app.use('/api', createXiaoxinRouter({db, requireRole, options: options.xiaoxinOptions ?? {}}))`，位置在 `createLearningCoachRouter` 之后。

### 3.4 `hooks.js`（阶段 2/3 写点统一入口）
```js
export function createXiaoxinHooks({db, env = process.env, now = () => Date.now()})
```
方法（全部同步、无外部调用、可重复执行）：
- `policyFor({classId, challengeId})` → `{policyId, version, settings, digest}`；`XX_POLICY_APPLY` 关或无 active 版本 → `{policyId:null, version:0, settings: DEFAULTS, digest}`。`DEFAULTS = {explanationOrder:'concept_first', nudgeAfter:3, focusMode:'case', hintTone:'standard'}`。
- `onDiagnose({runId, ownerId, classId, challengeId, report, revision})` → `{config}`：写 `xx_run_policy`（冻结本 run 配置）+ `xx_run_steps`（kind='diagnosed'）。
- `onVerify({runId, ownerId, report, revision})` → 写 `xx_run_steps`（kind='verified'）。
- `onRetestStart({runId, attempt, priorHint})` → 写 `xx_retest_facts`（started_at=服务器 UTC ISO）。
- `onRetestSubmit({runId, attempt, result, usedHint, coverage, repeated})` → 只更新 `submitted_at IS NULL` 的行。
- `runPolicy(runId)` → 读取冻结配置（无则 DEFAULTS + version 0）。

步骤信号归一：`signalOf(report)` → `structure`(issues 或 unknown) / `carry`(仅进位类失败) / `sum`(仅和位失败) / `pass` / `other`。`draftDigestOf(evidence)`：对 `circuitEdges`（按 from/to 排序）求 sha256，去掉坐标与姓名。

## 4. P2 数据表（`migratePhase2.js`，源自 reference/phase2.sql）

`xx_preferences`、`xx_publications`、`xx_nudges`、`xx_run_steps` 原样落地（含 CHECK 与外键）。
补充：
- `xx_publications` 首次迁移时把 `learning_coach_sources` 在用条目按 `(class_id, challenge_id, source_id)` 登记 `version=1, state='active'`；只做一次（`INSERT ... ON CONFLICT DO NOTHING`），不得复活已撤回条目。
- digest = `sha256(JSON.stringify([title, content, origin, challengeId]))`，UTC。
- `migratePhase2(db)` 返回 `{publicationsSeeded}`，`db.js` 在 `migrateLearningCoach` 与 kb_* 建表之后调用。

## 5. P2 接口（`/api/student/xiaoxin`、`/api/teacher/classes/:classId/learning-coach/sources/withdraw`）

| 方法 / 路径 | 契约 |
|---|---|
| GET `/api/student/xiaoxin/capabilities` | `{retrieval,preferences,nudges,labLink}` |
| POST `/search` | `{query(1..160),chapterId,challengeId?,classId?,scopes[]⊂{course,class,mine}}` → `{hits:[{ref,kind,title,excerpt≤240,locator,version,digest}]≤5}`，去重 |
| POST `/read` | `{ref,version,digest}` → `{title,excerpt≤600,locator,kind,version,digest}`；无权 404，内容变更 409 |
| GET `/preferences?scope=course\|<challengeId>` | `{items:[{key,value,scope,version,source,confirmedAt,revokedAt}]}` |
| PUT `/preferences/:key` | `{scope,value,expectedVersion,confirmed:true,source}`；创建传 0；失败 409 |
| POST `/preferences/:key/revoke` | `{scope,expectedVersion}`；清值、version+1；幂等 |
| GET `/evidence?challengeId=` | 本人最近 3 条有效记录 `{status,at,hintLevel,coverage}`，不含答案 |
| POST `/nudges/claim` | `{runId,revision}` → 201 `{offered:true,rule,scope}` / 200 `{offered:false}` |
| POST `/nudges/decision` | `{runId,rule,decision:accepted\|dismissed}`；幂等，冲突 409 |
| POST `/api/teacher/classes/:classId/learning-coach/sources/withdraw` | `{challengeId,sourceId,version}` → `{state:'withdrawn',version}` |

ref 编码（严格解析，无授权能力）：
- `c/<conceptOrSourceId>` 内置公开课程资料
- `b/<classId>/<challengeId>/<sourceId>` 班级发布快照
- `m/<documentId>/<chunkId>` 本人笔记块

偏好键与值：`style ∈ example_first|question_first|diagram_first`、`hint ∈ brief|standard`、`nudge ∈ on|off`。scope 为 `course` 或合法实验 ID（实验优先，撤销后回落课程默认）。

主动提示规则（`nudges.js`，源自 reference/next-phases.mjs）：最近 3 条 `xx_run_steps` 同为可识别失败信号（`wiring|sum|carry`）、三条草稿摘要互不相同、`run` 的最新 revision 匹配、偏好 `nudge on`、非评测/非受限、无进行中复测、距上一提示 ≥10 分钟、同 scope 仅一次。scope = `task/<id>` 或 `run/<id>`。

## 6. P3 数据表与接口（`migratePhase3.js`，源自 reference/phase3.sql）

表：`xx_policies`、`xx_policy_log`、`xx_run_policy`、`xx_retest_facts` 原样落地。
策略单元：`classId + challengeId + skill='tutoring'`，每单元最多一个 `active`（部分唯一索引）。

设置白名单（`policyRepository.normalizeSettings`）：只接受
`explanationOrder ∈ concept_first|counterexample_first`、`nudgeAfter ∈ 3|4`、`focusMode ∈ case|node`、`hintTone ∈ brief|standard`；未知键/自由文本/URL/模型名一律 400。

优先级：系统与课程限制 → 学生授权 → 已验证事实 → 个人偏好 → 教师生效配置 → 代码基线。

状态机：`draft → review → approved → active → retired`；`review → rejected`。`version` 不可复用，`revision` 为乐观锁。

| 方法 / 路径（前缀 `/api/teacher/classes/:classId/xiaoxin`） | 契约 |
|---|---|
| GET `/metrics?challengeId&from&to` | 时区、样本数、不同人数、分母、缺失、题型、按版本分组、不可比较原因；<5 人只提示样本不足 |
| GET `/policies?challengeId` | `{active, candidates[], actions, history}` |
| GET `/policies/:id` | 安全配置、与基线差异、revision、证据摘要、评测、审核记录 |
| POST `/suggestions` | `{challengeId,from,to,mode}` → 建议与证据别名（无副作用） |
| POST `/policies` | `{challengeId,baseVersion,settings,reason}` → 201 draft（服务器分配 version/revision=1） |
| PATCH `/policies/:id` | `{revision,settings,reason}` 仅 draft |
| POST `/policies/:id/review` | `{revision}` → 评测 + 三角色意见，进入 review |
| POST `/policies/:id/decision` | `{revision,decision:approve\|reject,reason}` |
| POST `/policies/:id/activate` | `{revision,baseVersion,confirmed:true}` 事务退休旧 active |
| POST `/policies/:id/rollback` | `{revision,targetVersion,confirmed:true,reason}` 仅对 active |

三角色（`reviewers.js`，纯规则默认，`XX_EXPERT_REVIEW` 开启时才用注入 requester，一次起草一次复核、总预算 16s）：
1. `factCheck`：确定性核对报告事实/来源/提示/题型/分母 → `{decision:'pass'|'block',evidenceIds,violations[]}`，硬阻断不可被复核解除。
2. `design`：按班级匿名聚合给出白名单草稿 `{settings,reason,scope,risks,metrics}`。
3. `independentReview`：只读匿名证据与候选配置 → `approve_candidate|revise|block`。

## 7. 前端契约（P1/P2）

- `src/components/ai/XiaoxinAvatar.jsx`：`faces` 白名单，`hero` 用 `xiaoxin.png`，否则 `state.svg`，`onError` 回退 `/ai/study-mascot.webp`；`size` 默认 42。
- `src/components/ai/xiaoxinPolicy.js`：`nextStep({run,blocked,busy,stale,unsupported,conflict})`、`avatar({pending,error,stale,verified,needsWork,typing,asleep})`，逐字对齐 `reference/policy.mjs` 语义；主操作映射表见 02 第 3 步。
- `XiaoxinPanel.jsx`：实验页右侧 360–400px 侧栏；≥1060px 固定、<1060px 抽屉、≤680px 底部面板（≤82dvh）；单一入口；Esc 关闭并还焦；减少动态效果时只换静态图。
- 资源落地 `public/ai/xiaoxin-v2/`（9 个 SVG + xiaoxin.png）。
- 开关 `import.meta.env.VITE_XIAOXIN_V2 === 'true'`；关闭时走原 `study-mascot.webp` 路径与旧入口。

## 8. 验证口径

- 单测：`node --test server/xiaoxin/*.test.mjs src/components/ai/*.test.mjs`。
- HTTP 契约：`server/xiaoxin/phase2.test.mjs`、`phase3.test.mjs` 复用 `server/learningCoachRoutes.test.mjs` 的 setup 模式（内存库 + createApp + fetch）。
- 评测：`node scripts/evaluate-xiaoxin.mjs --mode=fixture`。
- 证据：`qa-artifacts/xiaoxin/<阶段>/<runId>/`（result.md、命令输出、验收台账副本、截图）。
- 回退：全部开关置 0 即回到 P1 行为；不删表、不复活已撤回资料。
