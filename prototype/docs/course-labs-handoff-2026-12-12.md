# 四个讲义实验交接

交接日期为 2026 年 12 月 12 日。范围是实训平台菜单下的四个讲义实验、学生端实验台、自动评分、教师进度和报告下载。

## 从哪里接手

- 工作区在 `C:/Users/shaolijiang/.codex/worktrees/course-labs-gitee/zcyl_training`，项目目录为 `prototype`。
- 本地分支是 `codex/course-lab-reports`，当前 HEAD 为 `ce57a61`，对应本机的 Gitee 跟踪分支。工作区已在此基础上合入先前的修改，保留了 Gitee 版的元件导览、生活实例、原图定位和画布布局。
- Word 导出、客观独立题和本轮评分修复目前都在**未提交的工作区**。接手时先看 `git status -sb` 和 `git diff HEAD`。快进前的旧修改另有 `autostash` 备份，已合入的补丁无需再应用一遍。
- [CPU 取指教程](cpu-fetch-tutorial.md)是这次交接涉及的教学材料，目前也未跟踪。另有接手前就存在的 `scripts/_tmp-dump-template.mjs`，它是临时模板检查脚本，提交前单独核对用途。
- 原报告材料在 `D:/workspace/zcyl_training/exp`。服务端实际填充的模板在 [server/course-lab-templates](../server/course-lab-templates/)。

## 目前的产品流程

1. 学生从「实训平台 → 讲义实验」进入独立目录，在原画布上接线和操作元件。右栏依次指导示例、预测验证、独立练习、报告核对和提交。
2. 独立练习用同一电路。后台重放操作记录给 **15 分**，核对灯态或微地址给 **10 分**，核对故障判断选项给 **5 分**。填表、选项和结果由系统自动核验，独立题没有文字说明栏。课堂预测和用时不计分。
3. 总分为接线 **10 分**、讲义实测及表格 **60 分**、独立练习 **30 分**。运算器的讲义分中，实测和 33 格灯态各占 30 分。示例接线扣 10 分，全部拆回初始接线再自行接齐，须在重接后的电路上重新实测。只完成讲义也能提交，页尾会提示独立题还缺哪些分项。
4. 学生点「提交并导出 Word」，服务端生成并存档 `.docx`，命名为 `学号-姓名-实验序号-实验名称.docx`，使用完整姓名。文档从原模板填入实测表、提交时画布图、接线图、独立题和成绩分项。系统自动归入学生唯一的有效班级，学生和教师下载同一份存档。历史 PDF 仍按原格式提供下载。

## 各实验的改动

| 实验 | 教学和评分 | 独立题 |
| --- | --- | --- |
| 01 运算器组成 | 先填 32 格基本运算，再填 1 格减法。F7 到 F0 填八位二进制。教师进度按 33 格同步。 | 在 DR1、DR2 重新置数，做加法，记录八位灯态，判断总线争用的处理方式。 |
| 02 双端口存储器 | 补足重新选址读回步骤，区分 P2 选址、P1 写入和三态门释放总线。说明讲义名称与画布采用单片 6116 的关系。 | 把新数据写入 04H，重新用 P2 选址读回，填八位灯态并判断总线冲突。 |
| 03 数据通路 | 表 4-2 提供完整加法示例，表 4-3 先让学生设计减法控制，随后展示实测。判分核对总线来源、寄存器和 RAM 写入，拒绝换操作数得到同一差值。允许 ALU 未上总线时改变无关功能位等合理的等价设置。 | 用一个周期把 2AH 送入 DR2，填本拍灯态，判断漏锁存应检查哪个信号。 |
| 04 CPU 组成 | 恢复逐拍取指推演，先看 Q4 判别位，再按位算两位八进制微地址。回到 02 当拍完成计数。CPU 表 7-2 的 7 个控制字可正常同步教师端。 | 用操作码 100 跑完保留分支，填写实测入口，判断负责选择分支的信号。 |

相关入口在 [学生实验台](../src/components/CourseLabWorkbench.jsx)、[教程与独立题界面](../src/components/CourseLabGuide.jsx)、[四门步骤配置](../src/labs/freeform/courseCanvasGuide.js)、[画布重放与判定](../src/labs/freeform/courseCanvas.js)和[独立题评分](../src/labs/freeform/courseCanvasPractice.js)。报告由 [服务端提交逻辑](../server/courseLabReportService.js)调用 [Word 模板填充](../server/courseLabTemplate.js)，下载响应见 [报告路由](../server/courseLabReportRoutes.js)。

## 已验收和待验证

| 检查 | 结果 |
| --- | --- |
| 生产构建 | 在 `prototype` 下执行 `npm run build -- --configLoader runner` 成功。当前 Windows 工作区的 `node_modules` 是目录联接，所以用 runner 配置加载方式。 |
| 相关自动化测试 | 最近一轮 **61 项通过**。覆盖仿真、评分、CPU 回到 02、重新接线清除旧实测、数据通路等价设置、报告和班级归属。 |
| 四门 Word 提交与教师下载 | 隔离 Edge 测试重放四门电路操作，在页面填写独立题并实际提交。四门进度请求均为 HTTP 204，四份新报告均为 HTTP 201，示例接线加满分作答均得 **90 分**。核对了全名、文件名、文档内实测信息和嵌入图片。教师与学生下载的文件逐字节一致。CPU 取指推演的跳转和查表也已单独实点。日志为 `prototype/qa-artifacts/course-lab-word-target.log`。 |
| 从头点击的完整浏览器脚本 | 运算器和 6116 已实际操作到提交 Word。脚本走到数据通路时，仍按旧表名「表 4-2、4-3 逐拍设置」查找表格。当前页面表名是「表 4-2 加法示例与表 4-3 减法实测」。本轮停在 [脚本对应断言](../scripts/verify-course-labs.mjs#L739)。完整走查中的数据通路和 CPU 后续操作仍待验证。日志为 `prototype/qa-artifacts/course-lab-word-full.log`。 |
| Gitee 和生产 | 本轮修改尚未提交或推送。验证在本地隔离环境进行，生产未部署，Microsoft Word 桌面端的最终排版未实开验证。 |

已留存两份完整浏览器走查的 Word 样本，位于 `prototype/qa-artifacts/course-lab-word/course-lab-production/`。文件名分别以 `01-运算器组成.docx` 和 `02-双端口存储器.docx` 结尾。测试日志和样本位于 Git 忽略目录。

## 接手后的验收顺序

1. 对齐 [完整验收脚本](../scripts/verify-course-labs.mjs)的数据通路表格定位。在 `prototype` 下运行 `npm run qa:course-labs`，使用隔离演示班，从头走完四门的实际画布操作、教师端进度和报告下载。
2. 用桌面 Word 打开四份文件，核对封面姓名、班级、实验编号、实测表、画布截图和末页排版，确认历史 PDF 仍可下载。
3. 核对提交范围，再按发布指令提交和推送。生产环境用测试班走一次进度和报告下载。新报告生成直接使用 Word 模板，服务器侧不需要经 LibreOffice 转 PDF。
