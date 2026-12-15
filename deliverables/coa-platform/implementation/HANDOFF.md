# coa-platform 交接：进度、未完成项与接手方式

- 交接时间：2026-12-15
- 仓库：`D:\workspace\zcyl_training`（应用在 `prototype/`）
- 基线提交：A08 提交（学生首页当前任务与地图位置恢复；A09 起继续推进）
- 环境：Node v24.13.1 / Vite 6.4.2

## 一、已完成

按交接包 README 指定的顺序执行：先 S1 的 A01、A03，再做 A02，随后 A00、A04–A06，现进入 S2（A07 已完成）。

| 编号 | 内容 | 提交 | 验证 |
|---|---|---|---|
| A01 | 真题提交号跨题复用会返回另一题的判分 → 回放前校验题号与答案，不一致即 409 | `0052c54` | `examPractice.test.mjs` 21/21 |
| A03 | 实验一 Word 把手填 `00000000` 写成「与 BEH 一致」 → 三值比较，四种情形分开表述 | `0052c54` | `courseLabReportService.test.mjs` 8/8 |
| A02 | 同题两天只算 1 个练习日 → 从全部有效作答按上海日历日去重 | `a35fcfb` | `examPractice.test.mjs` |
| A00 | 浏览器脚本失效与产品缺陷分类，6 项转绿 | `da61aeb` | 见 `A00-浏览器脚本核查.md` |
| A04 | execute 阶段四种指令都显示同一条 `MDR/ACC→ALU` → 按指令回报真实传送 | `5bdd317` | `cpuTransferTrace.test.mjs` 6/6 |
| A05 | 讲义实验被归入画布、未知历史 ID 无归属、报告与尝试重复 → 拆出 `course-lab` 与待映射，按 `attempt_id` 对齐去重，报告列表/统计/导出共用聚合 | `a13842f` | `learningMeasurement.test.mjs` 3/3；`courseLabReportService.test.mjs` 8/8；`classArchiveService.test.mjs` 3/3 |
| A06 | 百分比缺分母、分母 0 显示 0/— → 统一返回 `value/numerator/denominator/unit/scope/asOf/missingCount`，分列已记录完成、全课程人次、按人达标、课程目标得分，空班显示「暂无」，数字下钻名单与导出一致 | `a13842f` | `learningMeasurement.test.mjs`（A06 20 人×36 项 71 记录 57 完成）；`verify-teacher-dashboard.mjs` 浏览器回归通过 |
| A00 | 累计 12 项脚本失效修复转绿（本轮新增 `empty-states`、`class-management`、`sessions`、`account-settings`） | `753ad2c` 等 | 见 `A00-浏览器脚本核查.md` |
| A07 | 缺少可回退界面版本、作用域样式变量与投影/降级 → 新增 `legacy`/`coa-v1` 开关（URL `?ui=` 优先、持久化）、作用域变量、3px 焦点环、顶栏 `::before` 浅玻璃与实底降级、投影模式 | `09694c7` | `uiVersion.test.mjs` 4/4；`verify-ui-versions.mjs --production` 通过；`verify-primary-navigation.mjs --production --seed-demo` 通过；`verify-account-settings.mjs --production --seed-demo` 通过 |
| A08 | 首页当前任务优先级与地图位置恢复 → 新增 `studentHomeTask.js` 派生唯一首要行动（进行中课堂 > 需续做 > 待交 > 自由探索，无任务不虚构进度），首页任务卡；地图所选章节/缩放按学生存 sessionStorage 并在返回时恢复；恢复顶栏 sticky，学伴浮层避开顶栏，导航辅助滚动后先回顶 | 见本轮提交 | `studentHomeTask.test.mjs` 6/6；`adventureMapSession.test.mjs` 3/3；`npm test` 1101/1101；`verify-student-home.mjs --production` 通过；`verify-ui-versions.mjs --production`、`verify-primary-navigation.mjs --production --seed-demo` 通过 |

全仓 `npm test` **1101/1101 通过**，`vite build` 通过。

验收清单：`implementation/验收清单-已填.csv`，60 项中 **9 项通过、51 项待验**（已修复此前误合并进 A00 行的 A01–A05 行）。

### A00 的 12 项转绿（均为脚本失效，非产品缺陷）

`assignment-questions`、`parameter-playground`、`task-library`、`records-screen`、
`teacher-fixes`、`teacher-dashboard`、`teacher-homework`、`task-library-learning`、
`empty-states`（需 `--seed-demo`）、`class-management`、`sessions`、`account-settings`（需 `--seed-demo`）。
逐项原因见 `A00-浏览器脚本核查.md`。

## 二、未完成

### 1. 教学准确性（S1 已完成）

A01–A06 已全部完成并写入验收清单。A05/A06 的实现记录见 `00-实施记录.md`：

- 讲义实验独立为 `course-lab` 模块，未知历史 ID 进 `pendingMapping`；
- 报告与 `challenge_attempts` 按 `attempt_id` 对齐去重，修订版与尝试次数分列；
- 百分比统一结构，全课程分母保持 36 项、讲义报告另列；空班显示「暂无」；
- 教师统计、报告列表与导出共用 `learningMeasurement.js` 的 `collectCourseLab` 聚合；
- 新旧口径并行返回（`version: 2` / `legacy.version: 1`）。

遗留可选：A06 原文“发布指定必做任务后可新增‘本课要求’筛选”未实现；未绑定 `attempt_id` 的旧报告只计入 `quality.unlinkedCourseLabReports`。

### 2. 浏览器脚本剩余未通过项（A00 未覆盖部分）

原清单中「未通过 / 中断」共 **28 项**（含 `platform-audit`，其修订后复测已 22 项通过）。
本轮及后续共转绿 **12 项**（新增：`empty-states`、`class-management`、`sessions`、`account-settings`），仍有 **15 项**未通过。已定位的：

| 脚本 | 断点 | 已知信息 |
|---|---|---|
| `home-design` | `.home-workshop-scene img` 未找到 | 首页已改版为 `CourseAdventureMap` 课程地图，旧暖阳工坊/项目板/`quest-primary-action` 断言均已下线，需按新版设计重写 |
| `mobile` | 137 通过 / 10 失败 | `teacher-ai-mode` 未先切「教学活动」导致任务链未创建，后续课堂与学生页导航级联失败；窄屏点击二级菜单时被悬浮「小芯随行学伴」拦截，需再判定脚本时序或浮层遮挡 |
| `middle-pan` | 中键拖拽朝向断言失败 | **产品回退候选**：`OrbitControls` 默认中键为缩放，`09ab49a0` 的中键平移在 `bb267aba` 被覆盖；脚本取值/事件冒泡已修 |
| `lab-probe` | 引脚探针 / 器件手册 8 项失败 | **产品回退候选**：`60d3a9a4` 的探针与手册界面当前 `FreeformLab` 已无引用；入口导航已修，首项转绿 |

其余未动（各自断点见原 CSV）：`3d`、`shop-story`、`hardware-story`、`shop-service`、
`demo-linkage`、`immersive-workbench`、`interactive-demos`、`custom-customer`、
`learning-integration`、`workbench-curriculum`、`courseware-redesign`。

其中多数涉及：渲染属性（`blender-glb` / 开机属性）、旧入口、有条件渲染
（`project-chapter-board`）与演示主题断言。处理方式应与本轮一致：**先证明是脚本失效还是产品缺陷，只改脚本，不为通过放宽断言**。

### 3. S2 进行中，S3–S5 未开始

- **S2 全站结构**（A07–A10）：A07、A08 已完成；待做 A09 工作台紧凑顶栏与抽屉、A10 教师概览分层。
- 回退：A07 可用经典布局开关在线回退外观，或 `git revert 09694c7`；A08 单独 `git revert` 对应提交。
- **S3 教学活动**（A11–A17）：课次映射、样板课、演示与装机、四实验升级。
  其中 **A15 实验二双端口模式**是交接包点名的课程缺口：当前「双端口存储器」菜单
  实际只有一片单端口 6116 与 AR 的顺序读写，缺少两端同拍访问、同址冲突与读写策略证据。
- **S4 评价与教师闭环**（A18–A23）：题库、课堂、作业、错题、增值评价、成绩册。
- **S5 发布**（A24–A26）：U01–U33 覆盖、浏览器重测、回滚演练、教师试讲。

## 三、接手前必须知道的事

### 1. 工作区可能有他人未提交改动

本轮期间多次出现他人未提交的改动（讲义报告服务、自由搭建、导览覆盖层等，约 10 个文件）。
我的做法是**只暂存自己的文件**，从不 `git add -A`。接手时请先 `git status` 看清归属再提交。

### 2. 提交时不要用 `git add -A`

本轮曾因 `git add -A` 把临时脚本（`resolve-*.cjs`）和测试日志带进提交，需要额外一次清理提交。
正确做法是显式列出文件，或先看 `git status` 再逐个 add。

### 3. 二进制文件必须走 `.gitattributes`

`*.pdf`、`*.png`、`*.woff2` 等已标 `binary`。此前 PDF 被行尾转换破坏，导致
`previewSite.test.mjs` 的 hash 对比失败。新增二进制类型时记得补规则。

### 4. 既有脚本基线状态

`verify-learning-coach.mjs`（导航文案仍写「学习记录」）在未含本次改动的 HEAD 基线上即失败，属仓库预先存在的不一致。`verify-primary-navigation.mjs` 现已通过（`09694c7` 与本轮 A08 后 `--production --seed-demo` 实测），改动顶栏样式后应复跑防回归。`verify-learning-atlas.mjs --production --seed-demo` 已通过至手机八区选择，但末尾双指缩放断言在当前环境未放大（待确认是否基线已有）。

### 5. 浏览器脚本的常见失效模式（本轮实测归纳）

按出现频率排序，遇到失败先按这个顺序排除：

1. **缺少演示种子**：脚本走 `demo-login-button` 但未加 `--seed-demo`。
2. **多面板重复 DOM**：同一组件在不同面板装载，全局 `locator()` 会命中隐藏的那份。
   用 `:visible` 限定，并断言可见数量为 1（手册 A00 第 2 点）。
3. **有条件渲染**：`projectSummary.count > 0` 才渲染的板块，应先查接口再断言空态或存在。
4. **旧入口/旧文案**：导航项、按钮名、标题标点都可能已变。
5. **等待时序**：`waitForTimeout` 不可靠，改等具体元素出现。

### 6. 提交前的最小验证

```powershell
cd prototype
npm test                 # 期望 1101/1101
npx vite build           # 期望 ✓ built
```

涉及浏览器行为的改动，另跑对应脚本：

```powershell
node scripts/run-browser-qa.mjs scripts/verify-xxx.mjs --production --seed-demo
```

## 四、交付物位置

| 内容 | 路径 |
|---|---|
| 实施记录（A01–A08、A00） | `deliverables/coa-platform/implementation/00-实施记录.md` |
| A00 核查记录 | `deliverables/coa-platform/implementation/A00-浏览器脚本核查.md` |
| 验收清单（已填 9 项） | `deliverables/coa-platform/implementation/验收清单-已填.csv` |
| 验收清单原件 | `deliverables/coa-platform/验收清单.csv`（未改动） |

交接包原件（含 5MB 以上截图）已加入 `.gitignore`，只提交 `implementation/` 子目录。

## 五、建议的下一步顺序

1. 挑 3–5 个剩余的浏览器脚本按第五节的方法论逐个转绿，优先选与教学准确性相关的
   （`teacher-homework`、`task-library-learning`）。
2. 再进 S2（视觉与结构），因为 S3–S5 都建立在统一组件之上。
