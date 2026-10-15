# 计算机组成原理实训平台 · 整体技术实现方案

> 版本：2026-10-15（对应 main @ c065cb2）。本文描述平台的整体架构、关键机制与工程约束，面向接手开发、评审与答辩材料复用。

## 1. 定位与形态

面向高校《计算机组成原理》课程的**课堂实训平台**：教师创建班级、开课并实时掌握学情；学生沿课程地图完成电路装配、3D 装机、硬件配置、章节演示等挑战，并通过错题本、笔记、AI 助教形成复盘闭环。另有面向考研方向的 408 真题刷题区。

形态：**单仓全栈 Web 应用**，一个 Node 进程同时服务 API 与前端静态资源，SQLite 文件即数据库，可在一台普通云主机上以 systemd 服务长期运行，也可在教室局域网单机部署。

## 2. 技术栈

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 前端 | React 19 + Vite 6 | 函数组件 + Hooks；Vite 快速构建，产物按页懒加载 |
| 3D / 图形 | Three.js（原生场景为主，react-three-fiber 辅助）、GSAP、纯手写 SVG 图表 | 不引图表库，控制构建体积（预算门禁） |
| 工作流编排 | React Flow（@xyflow/react） | 任务链可拖拽节点图 |
| 后端 | Express 5 + Node ≥22 | 组合根装配路由，原生 fetch/定时器/测试器 |
| 数据库 | better-sqlite3（WAL） | 同步 API、事务简单、零运维、随服务迁移 |
| AI | DeepSeek Chat Completions（文本）+ 视觉模型（qwen3-vl 等，OpenAI 兼容协议） | 统一走服务端，密钥不出服务器 |
| 测试 | node --test（单元/集成）+ Playwright（浏览器 QA） | 隔离临时库 + 生产构建快照回归 |
| 部署 | systemd + Nginx（可选）+ Gitee 拉取式更新 | update.sh 幂等更新、失败回滚 |

无 ORM、无前端状态管理库、无 CSS 框架：SQL 与领域服务直写，React 局部状态 + URL/sessionStorage 恢复，手写设计系统。

## 3. 总体架构

```
浏览器（React SPA, Vite 构建到 prototype/dist）
   │  同源 fetch，cookie 会话
   ▼
Express 组合根（server/app.js）
   ├─ 静态资源（dist，预压缩 gzip 直出）
   ├─ 安全层：安全响应头 / CSRF Origin 校验 / 登录限流 / 会话
   ├─ 隐私层：学生姓名脱敏中间件（生产默认开）
   ├─ 演示只读门禁（demo 账号禁写 + 审计）
   └─ 领域路由（auth / attempts / classroom / assignments /
        question-bank / mistakes(photo) / knowledge / mind-maps /
        study-assistant / learning-coach / shop / assembly / cpu /
        exam-practice / teacher-review / feedback / audit / export）
        │
        ▼
领域服务（纯函数视图模型 + 仓储层）
        │
        ▼
better-sqlite3（WAL，启动时幂等迁移）
        
AI 层（仅在显式同意后被调用）：
  aiClient(DeepSeek 文本) / 视觉模型(配置链回退) → 范围审核 → 输出校验 → 落库
```

关键约束：**密钥只在服务器环境变量**（/etc/zcyl/*.env，640 root:zcyl）；前端永远拿不到模型密钥；所有 AI 调用都先过课程范围审核与输出校验。

## 4. 前端实现

### 4.1 应用骨架
- `src/App.jsx` 单组合根：视图路由用 `activeView` + `sessionStorage` 恢复刷新位置 + 浏览器历史同步；按角色生成导航（一级按钮 + 悬停下拉列表，`position:fixed` 面板）。
- 页面级懒加载（React.lazy + Suspense），首屏只带登录/首页；三个大型实验区（电路/3D/剧情）各自成 chunk。
- 设计系统：浅色 Precision Workshop（白面板、细边、深青强调色）；PhET 式「就近原则」——操作按钮与其作用对象同屏可见；1366×768 与 320px 均有专门重排。

### 4.2 核心实验区
- **电路实验工作台**：自研电路模型（`src/circuit/`：节点/导线/信号传播、真值表、故障注入、分级提示、Undo/Redo），30 个覆盖八章的关卡；提交的是真实连线证据，**服务端用同一套仿真复算判分**。
- **3D 装机**：Blender 自制 GLB 教学模型（`scripts/export-teaching-pc.mjs` 导出，`public/models/teaching-pc.glb` ~3MB）。Three.js 原生场景（结构场景/线缆场景/交互相机/开机演出四个模块），部件拾取-拖放-卡扣、端子接线、X-ray 透视总线；装机状态存草稿，服务端评分与回执。
- **装机店剧情**：状态机（接单→装配→开机→交付）+ 立绘对话；自定义顾客走服务端 AI 生成（公开范围 + 显式同意）。
- **章节互动演示**：10 个独立静态 HTML（`public/demos/`，共享 platform-link.js 上报成绩进 `demo_attempts`，不经关卡表），演示页算法现场计算，不硬编码答案。

### 4.3 学习闭环页面
- 错题本：六来源统一视图模型（lab/practice/assignment/service/demo/photo），拍照导入错题含核对页、AI 讲解/同类题轮次、组复习卷打印。
- 学习记录：KPI + 手写 SVG 六图 + 日历热力 + 番茄钟（时间戳防节流漂移）。
- 知识库：文档上传（txt/md/docx/pdf/pptx 解析）→ 分块 → FTS5 全文索引；思维画板（文字/图片生成导图，可编辑、撤销、导出）。
- 考研真题：多视图刷题页（仪表盘/套卷/专项/收藏/记录），列表不返回答案，判分复用作业判分器。

## 5. 后端实现

### 5.1 组合根与路由分层
`server/app.js` 只做装配：中间件 → 安全层 → 路由挂载。每个领域一个 `create*Router({db, requireRole, ...})`，学生/教师双前缀（`/api/student/*` 与 `/api/teacher/*`），前端经 `personalLearningPath` 按角色重写共享路径。

### 5.2 数据与迁移
- `server/db.js`：schema 集中声明；`migrate()` 幂等执行（CREATE TABLE IF NOT EXISTS + `ensureColumn` 增量列 + 幂等数据迁移，如演示班级归属调整、任务库随班迁移）。
- **幂等写入是全局纪律**：所有提交类接口要求 `clientSubmissionId`（UUID），数据库 `UNIQUE(student_id, client_submission_id)` 去重，重试/双击/断网重发不产生重复记录；重复提交回放首次结果或 409。

### 5.3 鉴权与安全
- scrypt 密码散列、HttpOnly 会话 cookie、登录按 IP+账号限流、安全响应头（nosniff/SAMEORIGIN/same-origin referrer）、可选 COOKIE_SECURE/TRUST_PROXY。
- 角色三级（student/teacher/admin），教师对班级的所有权/授权双判（owner 或 class_teacher_access 授权）。
- 演示账号服务端只读门禁（禁写 + `demo_readonly_blocked` 审计），演示学生可写以保演示可用。
- 生产默认开启**学生姓名脱敏**（张晓明→张\*明），覆盖 JSON/CSV/报告，数据库原名不动。

### 5.4 AI 接入层（统一纪律）
- `server/aiClient.js`：DeepSeek 文本通道，内置**敏感内容拦截**（密钥/会话/笔记全文等模式）与 8K 上限。
- 配置链：专用配置 → MINDMAP_VISION 回退 → 不可用显式降级（文本用 STUDY_ASSISTANT/DeepSeek，视觉用 MISTAKE_VISION→MINDMAP_VISION）。
- **范围闸**：学生提问先经语义范围审核（课程内/外/不确定/未验证），审核失败一律回落本地课程参考，不放行未审内容。
- **同意纪律**：任何把题目/照片/对话发给模型的动作都需当次显式确认；发送内容最小化（题干+公开课程标识），身份/成绩/历史一律不发。
- 视觉识别（作业拍照/错题拍照）走同一协议族（content 数组 + image_url），结果一律服务端校验后才落库。

## 6. 数据模型（核心表）

- 账户：`users`（profile_json 扩展位）/ `classes` / `class_members` / `class_teacher_access` / `sessions`
- 学习：`challenge_attempts`（关卡）/ `demo_attempts`（演示）/ `chapter_practice_attempts`（章节练习）/ `exam_practice_attempts`（真题）/ `exam_favorites`
- 作业题库：`assignments` / `assignment_questions` / `student_submissions` / `submission_answers` / `assignment_reviews` / `question_bank`（exam_tag/origin/knowledge_point_id/is_shared）
- 错题：`photo_imports` / `photo_mistakes` / `photo_mistake_rounds`（统一视图聚合六来源）
- 课堂：`classroom_sessions`（发布即快照）/ `classroom_submissions` / `teacher_task_library`
- 知识：`kb_documents`(collection/paper_year) / `kb_chunks` / `kb_index`(FTS5 虚表) / `mind_maps`
- 教学辅助：`ai_conversations` / `learning_coach_*` / `study_engagement_*` / `audit_logs` / `feedback`

## 7. 跨域机制

- **统一错题本**：各来源在服务端各自聚合后汇成统一条目（source/错误类型/次数/快照/掌握态），拍照错题归档后才进入。
- **课堂状态机**：草稿→开课→暂停/恢复→结束；发布时冻结任务快照，任务库后续修改/删除不影响课堂（删除会撤回其课堂）；学生端幂等提交，教师端 15 秒轮询学情。
- **导出与备份**：成绩单科 CSV / 完整成绩包（zip，JSZip 服务端生成）/ SQLite 一致性备份（better-sqlite3 backup API，在线不锁库）。
- **审计**：登录、导入、导出、备份、演示禁写等关键操作留 `audit_logs`，可按类型/时间筛选。

## 8. 性能与资源门禁

- 目标硬件：教室普通 Windows 机（4 核 x86-64 / 8GB / 集显 / 1366×768 / 稳定版 Edge）。
- 构建预算：`qa:build-budget`（产物总量）、`qa:3d-budget`（3D 资产）、`qa:assets`（图片素材）；文本产物构建后预压缩（`scripts/compress-dist.mjs`），静态命中直出 gzip。
- 3D 资产走 Blender 导出管线并有尺寸门禁；GLB 之外特效全用代码（灯光/阴影/材质），不加后期通道。
- 课堂负载门禁：`qa:classroom-load` —— 150 名学生、≤30 并发、P95 ≤ 2000ms、零 SQLITE_BUSY（进程内服务层微基准；真实并发验收另行压测）。

## 9. 测试与 QA 体系

- **单元/集成**：`npm test`（node --test，870+ 用例）覆盖纯视图模型、服务、路由级（内存库 + createApp + 真实 HTTP）、迁移幂等、判分一致性。
- **浏览器 QA**：`scripts/run-browser-qa.mjs <verifier> --production [--seed-demo]` —— 隔离临时库 + 生产构建快照 + 单 Chromium 单 worker，各功能域一个 verify 脚本（导航/课堂/作业/错题/真题/3D/剧情/移动端…）；`preqa:*` 先构建。
- **AI 相关**：模型一律 mock（fetchImpl 注入），live-AI 仅白名单脚本显式开启。
- 门禁组合：`npm test` + `qa:assets` + `npm run build` + `qa:classroom-load` 为部署前必过。

## 10. 部署与运维

- 服务器：`/opt/zcyl`（git 仓）+ `/var/lib/zcyl/classroom.sqlite` + `/etc/zcyl/*.env`（640 root:zcyl）+ `zcyl-platform.service`（zcyl 用户运行）。
- 更新：`deploy/update.sh`（root 执行，`REMOTE=<带凭证 origin>`）：拉取 Gitee main → SQLite 一致性备份 + 旧 dist 备份到 `/var/backups/zcyl/update-*` → **独立目录**装依赖+构建 → 停服迁移 → 切换 → 健康检查（版本号比对）；切换失败自动回滚代码/依赖/dist/版本标记，数据库不自动回滚。
- 运维：`systemctl status|restart zcyl-platform`，`journalctl -u zcyl-platform -f`；数据类脚本（408 导入、名册导入）幂等可重跑，先备份再写。

## 11. 关键设计原则（贯穿全项目）

1. **证据先于成绩**：所有成绩由服务端基于真实证据（连线/作答/操作）复算，前端不报分。
2. **幂等优先**：提交一律带幂等键，重复等于回放。
3. **诚实标注**：教学仿真数字必标注；AI/本地参考来源必标注；降级必显式。
4. **同意才发送**：任何出域数据（给模型）都要当次显式确认，内容最小化。
5. **就近操作**：按钮与结果同屏，不让用户滚动寻找反馈。
6. **可恢复**：刷新/断线/换账号都能从服务端或本地草稿恢复正确现场。
7. **可复现**：提取/判分/组卷走确定性算法（可单测），AI 只做候选与讲解，不做判分事实源。
