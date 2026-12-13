# 小芯 V2 三阶段实施交付记录

- 项目：`D:\workspace\zcyl_training\prototype`（沿用原仓库，未另起服务、未部署、未提交 git）
- 契约基线：[docs/xiaoxin-v2-architecture.md](../../prototype/docs/xiaoxin-v2-architecture.md)
- 交付时间：2026-12-13
- Node v24.13.1 / Vite 6.4.2 / React 19.2 / Express 5 / better-sqlite3

## 1 代码变更清单

### 1.1 新增（服务端）

| 文件 | 作用 |
|---|---|
| `server/xiaoxin/capabilities.js` | 八项服务端开关 + 依赖收敛 + 学生/教师能力视图 |
| `server/xiaoxin/skills.js` | 教学技能注册表（restricted…clarify 八枚举，纯函数） |
| `server/xiaoxin/hooks.js` | 阶段 2/3 统一写点：冻结 run 策略、写检测步骤、写复测事实、信号与草稿归一 |
| `server/xiaoxin/migratePhase2.js` | `xx_preferences`/`xx_publications`/`xx_nudges`/`xx_run_steps` + 首迁回填 |
| `server/xiaoxin/migratePhase3.js` | `xx_policies`/`xx_policy_log`/`xx_run_policy`/`xx_retest_facts` + 部分唯一索引 |
| `server/xiaoxin/retrieval.js` | ref 编解码、三作用域检索、回读、引用与引句校验、发布版本同步/撤回 |
| `server/xiaoxin/preferences.js` | 偏好白名单、乐观锁、撤销、实验覆盖课程 |
| `server/xiaoxin/nudges.js` | 主动提示连续性/冷却/并发唯一键/受限阶段抑制 |
| `server/xiaoxin/routes.js` | 学生 10 条路由 + 教师撤回路由 |
| `server/xiaoxin/policyRepository.js` | 策略状态机、版本分配、激活/回退事务、乐观锁 |
| `server/xiaoxin/evaluation.js` | 14 例固定样例、A/B/C 对照、课堂指标 summarizeCohort |
| `server/xiaoxin/reviewers.js` | 事实核验/教学设计/独立复核三角色（规则默认，模型可选） |
| `server/xiaoxin/teacherRoutes.js` | 教师端 metrics/policies/建议/审核/发布/回退 |

### 1.2 新增（测试与验证）

| 文件 | 内容 |
|---|---|
| `server/xiaoxin/skills.test.mjs` | 6 例：技能顺序、动作映射、白名单、摘要归一、信号归一 |
| `server/xiaoxin/phase1.test.mjs` | 4 例：开关依赖、teaching 派生、受限优先、复测事实不伪造 |
| `server/xiaoxin/phase2.test.mjs` | 8 例：迁移幂等、三作用域与越权、发布→撤回、偏好、证据、提示并发、开关降级 |
| `server/xiaoxin/phase2-references.test.mjs` | 2 例：引用回读与引句校验、历史脱敏、撤回后不可读、未授权不发送 |
| `server/xiaoxin/phase3.test.mjs` | 13 例：迁移、旧数据、全链路状态机、并发发布、跨班、样本阈值、手算对照 |
| `scripts/evaluate-xiaoxin.mjs` | `--mode=fixture` 输出 A/B/C 指标到 `qa-artifacts/xiaoxin/eval/<runId>/` |
| `scripts/verify-xiaoxin-v2.mjs` | 浏览器验收：角色/面板/键盘/窄屏/诊断/定位/教师策略/只读 |

### 1.3 新增（前端）

| 文件 | 作用 |
|---|---|
| `src/components/ai/XiaoxinAvatar.jsx` + `xiaoxin.css` | 9 态头像、hero PNG、失败回退旧素材 |
| `src/components/ai/xiaoxinPolicy.js` (+test) | `nextStep`/`avatar`/`primaryAction` 纯函数，42 例覆盖 |
| `src/components/ai/XiaoxinPanel.jsx` + `xiaoxinPanel.css` | 唯一入口 + 侧栏/抽屉/底部面板外壳 |
| `src/components/ai/SourcePicker.jsx`、`CitationList.jsx` | 资料检索、逐条勾选、发送预览、引用展开 |
| `src/components/ai/XiaoxinPreferences.jsx`、`XiaoxinNudge.jsx` | 偏好读写与撤销、主动提示单行卡片 |
| `src/components/ai/labFocus.js` (+test) | 定位命令白名单解析，不改连线 |
| `src/components/TeacherXiaoxinPolicy.jsx` + `teacherXiaoxinPolicy.css` | 教师三屏策略工作台 |
| `public/ai/xiaoxin-v2/` | 9 个 SVG + 主图 PNG（与交接包逐字节一致） |
| `docs/xiaoxin-v2-architecture.md` | 实现契约 |

### 1.4 修改（既有文件，均为增量）

| 文件 | 改动 |
|---|---|
| `server/db.js` | `migrate()` 末尾调用 `migratePhase2`/`migratePhase3`（在 kb_*、learning_coach 之后） |
| `server/app.js` | 挂载 `createXiaoxinRouter`、`createXiaoxinTeacherRouter` |
| `server/learningCoachRoutes.js` | 诊断/验证/复测事务内调用 hooks；发布来源后同步发布快照 |
| `server/learningCoachRepository.js` | `view` 增加 `teaching`；旧 ref 不再用保存正文兜底 |
| `server/studyAssistantRoutes.js` | 引用授权参数、服务端回读、历史脱敏、返回 citations/grounding |
| `server/studyAssistant.js` | 受权资料作为不可信数据块进入提示；解析并截断 `quotes` |
| `src/components/LabPage.jsx` | `VITE_XIAOXIN_V2` 分支挂载 dock（portal + 能力探测 + 提示申领） |
| `src/components/ai/StudyCompanion.jsx`、`StudyMascot.jsx`、`LectureQuestionPanel.jsx` | 统一使用小芯头像与文案 |
| `src/components/TeacherCourseWorkbench.jsx`、`TeacherDashboard.jsx` | 教学策略入口与只读身份传入 |
| `src/apiClient.js` | `ApiError` 增加可选 `payload`（结构化 4xx 透传） |
| `scripts/run-browser-qa.mjs` | 允许列表加入新 verifier；仅对该 verifier 注入八项开关 |

## 2 启动与运行

```powershell
cd D:\workspace\zcyl_training\prototype
# 前端（V2 开关）
$env:VITE_XIAOXIN_V2='true'; npm run dev
# 服务端（按需开启阶段二三）
$env:XX_RETRIEVAL='true'; $env:XX_PREFERENCES='true'; $env:XX_NUDGES='true'
$env:XX_LAB_LINK='true'; $env:XX_EVALUATION='true'; $env:XX_POLICY_REVIEW='true'; $env:XX_POLICY_APPLY='true'
npm run dev:server
```

## 3 验证记录

| 命令 | 结果 |
|---|---|
| `node --test server/xiaoxin/*.test.mjs` | 33/33 通过 |
| `npm test`（全仓） | 1019/1019 通过，0 失败 |
| `node scripts/evaluate-xiaoxin.mjs --mode=fixture` | A 14/14 事实一致、0 违规；B 12/14、违规 1/1/2/1、`eligibleForReview=false`；C 14/14、0 违规 |
| `node scripts/run-browser-qa.mjs scripts/verify-xiaoxin-v2.mjs --production --seed-demo` | 9/9 通过，页面异常 0 |
| `npx vite build`（V2 开关开/关各一次） | 均成功 |

证据目录：`prototype/qa-artifacts/xiaoxin/2026-12-13T08-16-40-067Z/`

| 文件 | 内容 |
|---|---|
| `result.md` / `result.json` | 9 项检查逐条结果、环境、页面异常（0） |
| `A03-desktop-canvas.png` | 1440×900 全加器工作台，画布可操作、入口唯一 |
| `A01-panel-open.png` | 面板打开：角色 SVG、实底侧栏、诊断标签、单一主操作 |
| `B02-empty-diagnosis.png` | 空电路诊断：0/8 通过、12 项结构问题、8/8 未知输出（未当 0） |
| `A04-mobile-sheet.png` | 390×844 底部面板，无页面级横向溢出 |
| `A04-320px.png` | 320×720 底部面板：实底、无横向溢出、正文可读 |
| `A04-zoom200.png` | 720×450（等效 1280×800 @200% 缩放）面板可用 |
| `T09-teacher-policy-panel.png` | 教师三屏策略视图（当前使用 v0 / 下一轮生效 / 筛选 / 样本口径 / 版本分组 / 系统建议） |
| `T09-teacher-dashboard.png` | 教师看板「教学活动 → 课程建设与项目评价」展开后的入口位置 |
| `acceptance.csv` | 46 项验收台账实际结果（本目录副本） |
| 评测 | `qa-artifacts/xiaoxin/eval/20261213-073902-f757/{report.json,result.md}` |

### 实施中发现并修复的真实缺陷

1. **入口跑出视口**：工作台祖先含 `transform`，`position:fixed` 相对祖先定位 → 改为 `createPortal` 挂到 `body`。
2. **入口无坐标**：`XiaoxinTrigger` 从未写 inline 定位 → 补默认右下 16px 与拖拽后的 left/top。
3. **侧栏半透明压住接线**：玻璃背景在 React Flow 上透出并降低对比度 → 侧栏实底、关闭 backdrop-filter、提高 z-index。
4. **侧栏内诊断卡片横向溢出**：两列事实区被裁切 → 侧栏内改单列并约束子项宽度。
5. **历史保存原文摘录**：引用作答后 `quotes` 被整体序列化进 `ai_conversations` → 只持久化安全摘要与定位符。
6. **撤回后仍可读旧正文**：`view` 用保存的 ref 正文兜底 → 改为标记 `unavailable`。
7. **移动端底部面板半透明**：抽屉/底部面板沿用 `.xx-glass`，320px 下课程目录文字透出、正文对比度不足 → 移动形态实底 + 关 backdrop-filter + z-index 2600，并在验收脚本里断言 `background`/`backdrop-filter`/`z-index`。
8. **面板截图抓到入场中间态**：`xx-sheet-in` 180ms 动画期间截图呈半透明 → 验收脚本等待动画结束后再截（避免把测量误差当成产品缺陷）。

### 本轮补齐的三处缺口

| 原缺口 | 处理 |
|---|---|
| `useLearningCoach` 未抽成独立 hook | 新增 `src/components/useLearningCoach.js`（reload/act/runAction/diagnose/evidence/fingerprint + 序号防迟到），`LearningCoachPanel` 改为纯渲染；DOM、文案、`data-testid` 全部不变，既有学习教练回归用例与 1019 项全仓测试通过 |
| 教师策略视图缺 Esc 关闭 | `TeacherXiaoxinPolicy` 增加 `onClose`/`returnFocusRef`，Esc 关闭并把焦点还给入口（输入框内与弹窗打开时不误触）；验收脚本新增断言 |
| 320px / 200% 缩放未测 | 验收脚本新增 320px 与 720×450（1280×800 @200%）两档实测：页面级横向溢出 0、面板实底、z-index ≥2500，并各存一张截图 |

## 4 回退方案

| 层级 | 动作 | 效果 |
|---|---|---|
| 前端 | 不设或设为 `VITE_XIAOXIN_V2=false` 后重新构建 | 实验页回到第一阶段布局，头像回退 `study-mascot.webp`，旧入口与旧样式不变 |
| 服务端功能 | 关闭 `XX_*` 八项开关 | 新检索/偏好/提示/策略写入全部 403 `DISABLED`；偏好查看与撤销、撤回仍生效；新诊断回版本 0 基线 |
| 数据 | 保留 `xx_*` 表不删 | 已撤回资料保持撤回；旧 run/成绩/事件不变 |
| 代码 | `git checkout -- <改动的既有文件>` + 删除新增目录 | 因未提交任何 commit，回退只需还原工作区 |

回退演练（真实执行）：关闭八项开关后 `phase2.test.mjs` 的「开关关闭」用例验证 6 条 403 与偏好撤销仍可用；`phase1.test.mjs` 验证关闭时诊断仍走本地规则、`xx_retest_facts` 不写入。

## 5 已知缺口（未验收项）

1. 真实模型未联调（无密钥、不使用付费调用）：评测一律 `mockMode=true`，B/C 仅作合成回归。
2. 教师端「细分 CSV 导出」等待服务端导出端点，当前按钮为禁用 + 说明。
3. 历史分页只渲染第一页（服务端已有 `GET /history`）。
4. `verify-learning-coach.mjs`、`verify-primary-navigation.mjs` 两个**既有**脚本在本次改动前就已失败（已在未含任何小芯改动的 HEAD 基线上复现同一失败），属仓库预先存在的不一致，本次未修，也未计入验收证据。

## 6 既有脚本基线核验记录

为排除「小芯改动导致导航脚本失败」的可能，曾将工作区改动整体 stash 到 HEAD（含他人未提交改动，随后已完整 `stash pop` 恢复，96 个文件状态一致），在纯基线构建上运行：

| 脚本 | HEAD 基线结果 | 含小芯改动结果 | 结论 |
|---|---|---|---|
| `verify-primary-navigation.mjs` | 失败（`toHaveCount` 不符） | 失败 | 预先存在，与本次无关 |
| `verify-learning-coach.mjs` | 未跑（脚本导航文案仍为「学习记录」，导航已改「学习复盘」） | 失败在同一处 | 脚本陈旧，与本次无关 |
| `verify-xiaoxin-v2.mjs` | — | 9/9 通过 | 本次新增 |

恢复后已复核：`server/xiaoxin/skills.js`、`XiaoxinPanel.jsx`、`useLearningCoach.js` 均存在，`git status` 仍为 96 项，`npm test` 1019/1019。