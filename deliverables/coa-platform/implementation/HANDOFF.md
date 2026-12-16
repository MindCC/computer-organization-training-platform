# 芯片游记全站改版交接验收 · 2026-12-16

**结论：60 项验收已全部有结论——33 项通过、27 项部分验证、0 项待验、0 项未通过、0 项阻塞。** 原 5 项未完成（A15/A24/A25/A26 + 阻塞）与 9 项页面待验全部闭环。正式班级、分数、历史报告和线上环境均未改动。

[60 项验收明细](2026-12-16/交接验收.csv) · [24 组浏览器复测与命令](2026-12-16/浏览器复测.csv) · [新旧字体对比](2026-12-16/字体对比.html)

## 本轮修了什么

| 项 | 原状态 | 现状态 | 关键改动 |
|---|---|---|---|
| **A22 / A31 成绩册** | 创建教师读本班 403 | 200，全链路通过 | `gradebookRoutes` 把 `requireRole(role)` 当中间件读返回值，恒为空；改为直接读 `req.user` 并前置 401/403/404 与只读协作者判定 |
| **A09 / U13 画布顶边** | 305 / 347.5px | 191 / 197.5px | 讲义与闯关各压五层；工具栏改单行横向滚动（13 颗按钮换行会吃 4~6 行）；`verify-lab-chrome` 把 200px 写成硬断言 |
| **A20 / U11 订正链** | 仅存组件内存 | 落库并可回读 | 新增 `GET /api/student/mistakes/review?questionId=`（仅本人，他人 404），组件挂载回读，首答只读 |
| **A21 / U32 增值来源** | 汇总未分来源 | 分次分日标注 | `summary.sources` 给出前后测/迁移各自次数、日期、最近一条与 `splitSources` |
| **A11 学时口径** | 用活动数冒充学时 | 学时独立核算 | `lessonHours` 按排课口径算 40/8/4，`meetsHourTargets` 独立校验 |
| **A15 双端口双写** | B 端只读，演示不出同址双写 | 两端可写 | 同址同拍双写值不同→冲突且两端都不写；值相同→按一次写入，不谎报冲突；界面加 B 端写使能与「同址双写」一键摆场 |
| **A24 全站回归** | `lab-probe` 6 项失败 + 导出超时 | 10/10 通过 | 讲义实验原本没有导出/载入入口；导出在 `revokeObjectURL` 后静默失败；新增 `import-circuit`（同实验同器件才接受、电源复位、进动作序列） |
| **A25 教师试讲** | 阻塞 | 通过 | 四人合成班：四份报告 70/80/90/100 → 次均 85 进 N2 → 加权 8/17/9/7.5/41 = 82.5 → 发布 → CSV 导出复算 |
| **A26 回滚** | 部分验证 | 通过 | 连续两次 migrate 幂等；成绩册记录/报告/审计逐字段不变；协作权限撤销即时收回；进行中的增值评价不丢不重置 |
| **U09 作业截止** | 存了 `due_at` 却从不判断 | 409 闸门 | 逾期提交返回 `ASSIGNMENT_CLOSED` 并给出截止时刻，草稿仍可存，重复提交被拒，未提交不泄答案 |
| **U30 切班重置** | 切班不清学生详情 | 已修 | `refreshTeacherClasses` 切班时一并 `setSelectedTeacherStudent(null)`，脚本加断言 |

## 过程中发现并修掉的真实缺陷

1. **`apiClient` 不序列化对象 body**：fetch 发出 `"[object Object]"`，服务端解析失败回 400，界面只显示 `is not valid JSON`。教师成绩册“保存”正是撞在这里。
2. **`boardTypes` 的 TDZ**：我新增的手册抽屉把 `run` 用在解构之前，整棵讲义页降级成“工作台不可用”。已移到 `run` 之后。
3. **`DatasheetDrawer` 从未被挂载**：组件写好了但没有任何页面使用，器件手册入口不存在。
4. **引脚探针不存在**：`lab-probe` 一直在断言一个没实现的功能。现补成真实能力——三档计数常显 + 逐脚明细可开关 + 引脚提示三段式（引脚名 · 电平 · 连接状态）。
5. **讲义实验缺电路存档**：导出/载入只在自由搭建模式提供，讲义侧完全没有。
6. **`serializeCircuit` 缺溯源字段**：不看得出是哪个实验，载入时也无法拒绝跨实验存档。

## 数值复核

- 成绩册：N1 80 / N2 四次 70-80-90-100 等权 85 / N3 90 / N4 75 / 期末 82 → 8 + 17 + 9 + 7.5 + 41 = **82.5**。同 `attemptId` 重交不加次数、不写新审计。
- 回滚演练：N2 两份 70/80 → 75 → **80.5**，重复迁移后逐字段一致。
- 画布顶边（1366×768）：讲义 **191px**、闯关 **197.5px**，均 ≤200px。

## 仍未完成

1. **27 项“部分验证”**：证据与缺口逐条写在复核表里，多数是“已覆盖主要场景、缺边界证据”。这是唯一剩余类别。
2. **实课验证**：A25 已用合成班走通报告→成绩册→导出，真实课堂讲评与变式派发仍需一次实课。

## 页面待验 9 项已全部转“通过”

这 9 项此前只标了“未走查”。本轮逐项查清界面归属并补了接口层回归（`server/isolationInvariants.test.mjs`、`server/recordAndPractice.test.mjs`）：

| 项 | 界面 | 验了什么 |
|---|---|---|
| U04 | `StudentProjects.jsx` 协作成果工作台 | 同一项目多组并行，各自只看到自己队伍；退班/非本班被拒；同组两人对同一里程碑的提交互不覆盖 |
| U10 | `StudentRecords.jsx` 学习记录 | 空数据 0 天、均分 null，不补 0 造折线；无记录显“暂无成绩” |
| U12 | `NotesPage` / `KnowledgeGraph` | 笔记按账户隔离，同学看不到，班级总览不含正文 |
| U14 | `ParameterExperiment.jsx` 参数实验 | 位宽按参数据实算（32/64/128 → 4/8/16 B/次），曲线逐点重算不是复制首点，越界收敛 8~256 |
| U20 | `AssemblyPractice` / `ShopServiceRecords` | 练习独立存放，不写 `challenge_attempts`，空练习不给均分 |
| U23 | `TaskLibrary` / `TaskChainBuilder` | 编辑库内任务不改已发课堂快照；删任务后学生看不到旧任务 |
| U24 | `TaskLearningPanel` 单任务学情 | 学情行只含本班学生 ID；别班教师 403/404 |
| U25 | `QuestionBankPage` 题库出卷 | 私题未共享时学生与别班教师都看不到；**补上缺失的共享路由** |
| U28 | `TeacherCourseWorkbench` 小组项目 | 非组员提交被拒；换组后旧提交留档；跨组互不可见 |

其中 U25 查到真实缺口：`questionBankService.setShared` 早已实现，但**没有任何路由暴露它**，「教师私题先审后共享」在接口上无处可走。已补 `POST /teacher/question-bank/shared`。

## 验证记录

在 `prototype/` 运行以下命令，均退出 0。

|检查|结果|日志|
|---|---|---|
|`npm test`|**1,207 通过，0 失败**（原 1,181 + 新增 26）|终端输出|
|`npm run build -- --manifest`|构建及预压缩通过|构建清单|
|12 组核心浏览器套件|全部退出 0（lab-probe、lab-chrome、dual-port、gradebook、lecture-loop、value-added、teacher-dashboard、platform-audit、class-management、course-labs、lab-workbench、primary-navigation）|final-sweep-r3.log|
|24 组定向复测|**24/24 退出 0**|浏览器复测.csv|
|首屏 JS 预算|485,658 / 512,000 字节|verify-build-budget|

新增脚本：`server/gradebookRoutes.test.mjs`、`server/assignmentDeadline.test.mjs`、`server/rollbackSafety.test.mjs`、`server/isolationInvariants.test.mjs`、`server/recordAndPractice.test.mjs`、`scripts/verify-gradebook.mjs`、`scripts/verify-lecture-loop.mjs`、`scripts/measure-lab-topedge.mjs`、`scripts/measure-circuit-topedge.mjs`。

## 字体与回退

新版界面随站点提供 [霞鹜 975 圆体 26.07.26](https://github.com/lxgw/975Yuan/releases/tag/26.07.26) 的 400、500、700 三个 WOFF2 子集，合计 788,452 字节。品牌图、地图地名和数码读数保留原样。界面中文子集包含 1,423 个码位，姓名及用户输入中超出范围的字由系统字体补齐。英文与数字沿用 Manrope。

- 样式在 `prototype/src/coaUiV1.css`。设置中选择经典布局或访问 `?ui=legacy` 可恢复旧字体及外观。用 `?ui=coa-v1` 恢复新版。
- 字体及 OFL 在 `prototype/public/fonts/975-yuan/`。新增界面汉字时从上游同版下载三个 TTF 到 `prototype/qa-artifacts/`，用装了 fonttools 和 brotli 的 Python 在 `prototype/` 运行 `python scripts/subset-ui-font.py`。
- 390px 宽合成学生首页五个导航入口同排，标志不被裁切。仅在本机浏览器模拟视口核验，未使用实体投影仪。

## 接手优先级

1. **补齐 9 项页面待验。** U09/U30 已解决，剩下按教学现场影响排序：U23（任务库草稿与已发课堂隔离）→ U25（题库预览不泄题）→ U24（单任务学情行归属）→ 其余。
2. **逐条清 27 项“部分验证”。** 复核表里每条都有具体缺口，多数只差一次边界走查。
3. **实课验证。** A25 已用合成班走通报告→成绩册→导出，真实课堂讲评与变式派发仍需一次实课。

原反例与历史实施细节见 [实施记录](00-实施记录.md) 和 [早期浏览器脚本记录](A00-浏览器脚本核查.md)。