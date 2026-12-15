# coa-platform 交接：进度、未完成项与接手方式

- 交接时间：2026-12-15
- 仓库：`D:\workspace\zcyl_training`（应用在 `prototype/`）
- 基线提交：A08；已提交 `bbe0848`（A09/A10/A15）、`88a9a6e`（A14）、`b74fa54`（A16/A12）；A17/A13/A11 在工作区待提交
- 环境：Node v24.13.1 / Vite 6.4.2

## 零、本轮接手动作（2026-12-15 第二次交接）

1. **先审核未提交的一半改动。** 工作区原有 4 改 2 新增，属 A09 半成品：`prototype/src/components/lab/LabChrome.jsx`、`lab/labChrome.css`、`scripts/verify-lab-chrome.mjs` 为新增，`LabPage.jsx`、`CourseLabWorkbench.jsx`、`FreeformLab.jsx`、`run-browser-qa.mjs` 为修改。审核结论：
   - 「紧凑标题栏 + 抽屉外壳 + 画布实例不重建」的方向与 04 手册 A09 一致，保留；
   - **实测缺陷 1**：`LabPage` 的 `routeCollapsed` 默认 `true` 且没有任何 CSS 让 `.route-is-collapsed` 收起网格列，展开挑战路径后画布被压成 1.3 倍缩放并盖住左侧评分栏——补 `.lab-studio-grid.route-is-collapsed{grid-template-columns:minmax(0,1fr)}` + workspace 跨列；
   - **实测缺陷 2**：抽屉开合改变画布宽度，`useCircuitViewport` 的 `fitView` 把学生手调的 translate/scale 重置。新增 `toggleRoute`，开合前后记录并写回 `.react-flow__viewport` 的 `transform`；
   - **实测缺陷 3**：旧脚本 `verify-lab-workbench` 直接点抽屉内的「全展开」，A09 后按钮在 `hidden` 抽屉里必然超时。改为先展开路线再点，不放宽任何断言。
2. **继续完成 A10、A15**：教师概览分层与投影不显示个人成绩（A10），以及交接包点名的课程缺口——实验二双端口教学模式（A15，见下）。
3. 两项都补齐了浏览器断言并复跑全量测试，结果见 `00-实施记录.md`「验证」表。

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
| A09 | 实验台标题栏过高、面板无统一抽屉、开合重置画布 → 新增 `src/components/lab/LabChrome.jsx`（`LabCompactBar`/`DrawerToggle`/`LabDrawer`）与 `labChrome.css`，LabPage/CourseLabWorkbench/FreeformLab 共用；抽屉只切 `hidden` 不重建画布；`FreeformLab` 增 `ResizeObserver` + `layoutSignal` 同步视口尺寸；挑战路径抽屉开合前后保存并写回 viewport `transform`；补 `.route-is-collapsed` 收列规则 | 工作区待提交 | `verify-lab-chrome.mjs --production --seed-demo` 通过（标题栏 ≤92/≤72px，画布首屏 ≥260px，抽屉开合后画布实例标记保留、视口不变，展开让出列宽、收起恢复）；`verify-lab-workbench.mjs --production --seed-demo` 通过（29 个电路模型等）；`npm test` 1101/1101 |
| A10 | 教师概览把统计口径、章节、报告列表混在一层，投影会露出个人成绩 → 概览拆 `chapters`/`lab-reports` 两区；统一测量拆「当前记录 / 全课程 / 讲义实验报告」三层，各自标题写清分母来源；`html[data-projection="true"]` 隐藏个人成绩列与姓名列并显示说明；≤700px 单列与表格横向滚动 | 工作区待提交 | `verify-teacher-dashboard.mjs --production --seed-demo` 通过（三层各 1 处、分母提示含「个实验」、课程明细→学习证据→关闭回到原章节行、390 宽无溢出、投影隐藏成绩列后再恢复）；`npm test` 1101/1101 |
| A14 | 实验一 33 项缺填无处可查、三探针未绑定同一次实测 → 新增 `src/labs/freeform/aluProbes.js`（三探针读数拆分、33 项清单、缺填位置）；工作台提交前显示缺填提示 | 工作区待提交 | `aluProbes.test.mjs` 4/4；`verify-course-labs.mjs` 通过；`npm test` 1114/1114 |
| A15 | 实验二「双端口存储器」只有片单端口 6116，缺两端同拍访问、同址冲突与读写策略 → 新增 `src/labs/freeform/dualPortMemory.js`（`dual-port-v1` 纯函数：同拍两端读、A 写/B 只读、同址冲突不写入、带版本快照/回放/出表）与 `DualPortPanel.jsx`（A/B 地址、写使能、逐拍表）；`labCatalog` 加 `variants`/`defaultVariant` 元数据，原实验 ID 与旧存档不动；仅实验二显示「双端口模式」入口 | 工作区待提交 | `dualPortMemory.test.mjs` 9/9；`freeform/*.test.mjs` 119/119；`verify-dual-port.mjs --production --seed-demo` 通过；`npm test` 1110/1110 |

全仓 `npm test` **1101/1101 通过**，`vite build` 通过（A09/A10 后已复跑）。

验收清单：`implementation/验收清单-已填.csv`，A 系列 27 项中 **12 项通过**、**6 项部分验证**（A11–A14、A16、A17）、**9 项待验**（A18–A26）；其余为 S2 之后尚未开始的 B/U 类条目。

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

- **S2 全站结构**（A07–A10）：A07–A10 已完成。**S3 教学活动**（A11–A17）：A15 实验二双端口教学模式已完成；A11–A14、A16–A17 未开始。S4–S5 未开始。
- 回退：A07 可用经典布局开关在线回退外观，或 `git revert 09694c7`；A08 单独 `git revert` 对应提交；A09 `git revert` 对应提交（删除 `src/components/lab/`，恢复三处 `<header>/<aside>`）；A10 `git revert` 对应提交（概览恢复单层，移除投影隐藏规则）。均无数据库改动。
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

`0a857fa` 之后，导入账号首次登录会被强制改密：前端弹不可关闭的弹窗，服务端也拦截未改密学生的非认证接口（403 `PASSWORD_CHANGE_REQUIRED`）；改密规则（不能与当前密码/学号相同、两次输入一致）在服务端同样校验，初始密码非学号时弹窗文案按 `initialPasswordIsStudentNo` 切换。只验证其它功能的脚本在导入学生后需调用 `scripts/lib/qaLogin.mjs` 的 `completeFirstLoginPasswordChange` 再登录（已适配：`student-home`、`sessions`、`classroom`、`teacher-homework`、`study-companion`、`class-management`、`teacher-dashboard`、`task-library`、`task-library-learning`、`learning-atlas` 后半段）。`verify-study-companion.mjs` 过闸后仍停在既有 `[data-connector="psu-cpu"]` 断点，与今日改动无关；未适配的旧脚本导入学生后会因 403 提前失败。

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
| 实施记录（A01–A10、A00） | `deliverables/coa-platform/implementation/00-实施记录.md` |
| A00 核查记录 | `deliverables/coa-platform/implementation/A00-浏览器脚本核查.md` |
| 验收清单（已填 11 项：A00–A10） | `deliverables/coa-platform/implementation/验收清单-已填.csv` |
| 验收清单原件 | `deliverables/coa-platform/验收清单.csv`（未改动） |

交接包原件（含 5MB 以上截图）已加入 `.gitignore`，只提交 `implementation/` 子目录。

## 五、建议的下一步顺序

1. **先提交 A09、A10、A15**（显式列文件，不要 `git add -A`）：`prototype/src/components/lab/`（新增两文件）、`prototype/src/components/LabPage.jsx`、`prototype/src/components/CourseLabWorkbench.jsx`、`prototype/src/components/freeform/FreeformLab.jsx`、`prototype/src/components/teacher/TeacherLearningMeasurement.jsx`、`prototype/src/components/teacher/teacherLearningMeasurement.css`、`prototype/src/components/TeacherDashboard.jsx`、`prototype/src/components/DualPortPanel.jsx`、`prototype/src/components/dualPortPanel.css`、`prototype/src/labs/freeform/dualPortMemory.js`、`prototype/src/components/CourseLabWorkbench.jsx`、`prototype/src/labs/labCatalog.js`、`prototype/scripts/verify-dual-port.mjs`、`prototype/scripts/verify-lab-chrome.mjs`、`prototype/scripts/verify-lab-workbench.mjs`、`prototype/scripts/verify-teacher-dashboard.mjs`、`prototype/scripts/run-browser-qa.mjs`。
2. 剩余浏览器脚本继续按第三节第 5 点的方法论逐个转绿，优先 `teacher-homework`、`task-library-learning`；`lab-probe`、`middle-pan` 仍待判定是脚本失效还是产品回退。
3. 再进 S3（A11–A17）：A15 已完成；剩余 A11 课次映射与证据、A12 样板课、A13 演示与装机、A14 实验一探针、A16 实验三逐拍表、A17 实验四与报告。
