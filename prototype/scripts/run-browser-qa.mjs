import { spawn } from "node:child_process";
import { mkdtemp, rm,cp } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const allowedVerifiers = new Set([
  'scripts/verify-primary-navigation.mjs',
  'scripts/verify-first-load.mjs',
  'scripts/verify-navigation-practice.mjs',
  'scripts/verify-teacher-homework.mjs',
  'scripts/verify-assignment-photos.mjs',
  'scripts/verify-study-companion.mjs',
  'scripts/verify-feedback.mjs',
  'scripts/verify-teaching-loop.mjs',
  'scripts/verify-task-library.mjs',
  'scripts/verify-task-library-learning.mjs',
  'scripts/verify-shift-encodings.mjs',
  'scripts/verify-class-management.mjs',
  'scripts/verify-mobile.mjs',
  'scripts/verify-study-planning.mjs',
  'scripts/verify-task-chain-ai.mjs',
  'scripts/verify-task-chain.mjs',
  'scripts/verify-teacher-assistant-plan.mjs',
  'scripts/verify-learning-coach.mjs',
  'scripts/verify-general-learning-coach.mjs',
  'scripts/verify-mind-map.mjs',
  "scripts/verify-interactive-demos.mjs",
  "scripts/verify-courseware-redesign.mjs",
  "scripts/verify-study-mascot.mjs",
  "scripts/verify-immersive-workbench.mjs",
  "scripts/verify-parameter-playground.mjs",
  "scripts/verify-account-settings.mjs",
  "scripts/verify-demo-teacher.mjs",
  "scripts/probe-demo-login.mjs",
  "scripts/verify-learning-atlas.mjs",
  "scripts/verify-assignment-questions.mjs",
  "scripts/verify-shop-service.mjs",
  "scripts/verify-ui.mjs",
  "scripts/verify-platform-audit.mjs",
  "scripts/verify-lab-workbench.mjs",
  "scripts/verify-course-labs.mjs",
  "scripts/verify-course-lab-menu.mjs",
  "scripts/verify-course-lab-presets.mjs",
  "scripts/verify-workbench-curriculum.mjs",
  "scripts/verify-login-design.mjs",
  "scripts/verify-home-design.mjs",
  "scripts/verify-learning-integration.mjs",
  "scripts/verify-knowledge-base.mjs",
  "scripts/verify-demo-linkage.mjs",
  "scripts/verify-records-screen.mjs",
  "scripts/verify-3d.mjs",
  "scripts/verify-hardware-story.mjs",
  "scripts/verify-shop-story.mjs",
  "scripts/verify-custom-customer.mjs",
  "scripts/verify-performance.mjs",
  "scripts/verify-classroom.mjs",
  "scripts/verify-production-modules.mjs",
  "scripts/verify-teacher-dashboard.mjs",
  "scripts/verify-value-added-evaluation.mjs",
  // A22 / A31 / U31 成绩册：教师读本班不再 403，放分→确认→发布→撤回全链路
  "scripts/verify-gradebook.mjs",
  // 深度场景脚本：各自通过 API 造数，可用同一运行器执行
  "scripts/verify-audit.mjs",
  "scripts/verify-sessions.mjs",
  "scripts/verify-skip-locked.mjs",
  "scripts/verify-xray.mjs",
  "scripts/verify-offline-env.mjs",
  "scripts/verify-empty-states.mjs",
  // 这三个依赖隔离 QA 库中的旧合成学情，需加 --seed-demo 播种
  "scripts/verify-completion.mjs",
  "scripts/verify-mistakes.mjs",
  "scripts/verify-mistake-photo.mjs",
  "scripts/verify-exam-practice.mjs",
  "scripts/verify-overview-exploration.mjs",
  // 定向回归脚本：3D 中间键平移、总览自由探索、教师看板本轮修复
  "scripts/verify-middle-pan.mjs",
  "scripts/verify-teacher-fixes.mjs",
  "scripts/verify-lab-probe.mjs",
  // 小芯 V2 三阶段验收：角色/面板、资料与偏好、主动提示、教师策略审核
  "scripts/verify-xiaoxin-v2.mjs",
  // A07 界面版本开关、投影/重连与键盘触控导航
  "scripts/verify-ui-versions.mjs",
  "scripts/verify-typography.mjs",
  // A08 学生首页当前任务优先级与地图位置恢复
  "scripts/verify-student-home.mjs",
  // A09 实验台共享紧凑标题栏与抽屉
  "scripts/verify-lab-chrome.mjs",
  // 只读测量：画布顶边由哪些元素堆出来（诊断 A09，不做断言）
  "scripts/measure-lab-topedge.mjs",
  "scripts/measure-circuit-topedge.mjs",
  // A25 教师试讲闭环：四份报告取次均 + 加权复算 + 发布 + 导出
  "scripts/verify-lecture-loop.mjs",
  "scripts/verify-tour-layout.mjs",
  // 全态玻璃：逐浮层实测
  "scripts/verify-glass-all-states.mjs",
  // 全站玻璃态（顶栏/浮层）与小芯 V2 形象
  "scripts/verify-glass-and-mascot.mjs",
  // 新用户首次登录强制改密与卡通默认头像
  "scripts/verify-first-login.mjs",
  // A13 资源与装机逐项核验（16 演示 / 26 讲演 / 6 装机）
  "scripts/verify-resource-audit.mjs",
  // A15 实验二双端口教学模式：同拍两端访问、同址双写冲突
  "scripts/verify-dual-port.mjs",
  // 只读诊断：导航落点排查（不做断言）
  "_tmp-nav.mjs",
]);
const verifier = String(process.argv[2] ?? "").replaceAll("\\", "/");
const production = process.argv.includes('--production');
const liveAi = process.argv.includes('--live-ai');
if(liveAi && !['scripts/verify-custom-customer.mjs','scripts/verify-study-mascot.mjs','scripts/verify-task-chain-ai.mjs'].includes(verifier))throw new Error('Live AI is only enabled for dedicated authorized AI checks');
if (!allowedVerifiers.has(verifier)) {
  throw new Error("Unsupported verifier: " + verifier);
}

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptsDir, "..");
const tempDir = await mkdtemp(path.join(tmpdir(), "zcyl-browser-qa-"));
const databasePath = path.join(tempDir, "classroom.sqlite");
const snapshotDist=path.join(tempDir,'dist');
const apiPort = await findOpenPort();
const appPort = await findOpenPort(new Set([apiPort]));
const apiUrl = "http://127.0.0.1:" + apiPort;
const appUrl = production ? apiUrl : "http://127.0.0.1:" + appPort;
const teacherUsername = "teacher";
const teacherPassword = "ChangeMe123!";
const processes = [];

function run(command, args, options = {}) {
  return spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...options.env },
    stdio: options.stdio ?? "inherit",
    windowsHide: true,
  });
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(child.exitCode ?? 0);
      return;
    }
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function findOpenPort(excludedPorts = new Set()) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const port = await new Promise((resolve, reject) => {
      const reservation = createServer();
      reservation.unref();
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", () => {
        const address = reservation.address();
        const selectedPort = typeof address === "object" && address ? address.port : null;
        reservation.close((error) => {
          if (error) reject(error);
          else resolve(selectedPort);
        });
      });
    });
    if (port && !excludedPorts.has(port)) return port;
  }
  throw new Error("Unable to allocate a distinct browser QA port");
}

function assertProcessRunning(child, label) {
  if (child.exitCode !== null || child.signalCode !== null) {
    throw new Error(label + " exited before becoming ready");
  }
}

async function waitFor(url, children = [], timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const [child, label] of children) assertProcessRunning(child, label);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for " + url);
}

try {
  // 生产验收使用固定构建快照，避免共享工作区的另一轮构建在刷新时移除静态文件。
  if(production)await cp(path.join(root,'dist'),snapshotDist,{recursive:true});
  const seed = run(process.execPath, ["server/seedTeacher.js"], {
    env: {
      DATABASE_PATH: databasePath,
      TEACHER_USERNAME: teacherUsername,
      TEACHER_PASSWORD: teacherPassword,
    },
  });
  if (await waitForExit(seed) !== 0) throw new Error("Teacher seed failed");

  // 需要演示数据的场景（完成度概览、错题本、空状态）用 --seed-demo 播种
  if (process.argv.includes("--seed-demo")) {
    const demoSeed = run(process.execPath, ["server/seedDemoClassroom.js"], {
      env: {
        DATABASE_PATH: databasePath,
        TEACHER_USERNAME: teacherUsername,
      },
    });
    if (await waitForExit(demoSeed) !== 0) throw new Error("Demo classroom seed failed");
  }

  // 考研真题刷题页回归：在隔离库中走真实导入管线铺 2022/2023 真题卷
  if (verifier === 'scripts/verify-exam-practice.mjs') {
    const examSeed = run(process.execPath, ["scripts/import-408-papers.mjs"], {
      env: { DATABASE_PATH: databasePath },
    });
    if (await waitForExit(examSeed) !== 0) throw new Error("408 exam paper seed failed");
  }

  // 拍照错题 UI 回归：在隔离库中铺一名学生和两条已归档的拍照错题
  if (verifier === 'scripts/verify-mistake-photo.mjs') {
    const photoSeed = run(process.execPath, ["scripts/seed-mistake-photo.mjs"], {
      env: { DATABASE_PATH: databasePath },
    });
    if (await waitForExit(photoSeed) !== 0) throw new Error("Mistake photo seed failed");
  }

  const productionBootstrap="import {createApp} from './server/app.js';import {openDatabase} from './server/db.js';const app=createApp({db:openDatabase(process.env.DATABASE_PATH),sessionSecret:process.env.SESSION_SECRET,distDir:process.env.QA_DIST_DIR});app.listen(Number(process.env.PORT),'127.0.0.1',()=>console.log('Isolated production QA server ready'));";
  const apiProcess = run(process.execPath, production?["--input-type=module","-e",productionBootstrap]:["server/server.js"], {
    env: {
      DATABASE_PATH: databasePath,
      PORT: String(apiPort),
      QA_DIST_DIR: snapshotDist,
      DEEPSEEK_API_KEY: liveAi ? (process.env.DEEPSEEK_API_KEY??'') : "",
      MINDMAP_API_KEY: '',
      PUBLIC_BASE_URL: appUrl,
      NODE_ENV: production ? 'production' : 'development',
      ENABLE_DEMO_LOGIN: process.argv.includes('--seed-demo') || verifier === 'scripts/verify-demo-teacher.mjs' ? 'true' : 'false',
      SESSION_SECRET: 'isolated-browser-qa-session-secret',
      COOKIE_SECURE: '0',
      // 小芯 V2 验收：只在显式指定的 verifier 里打开八项开关，不写死进正式环境。
      ...(verifier === 'scripts/verify-xiaoxin-v2.mjs' ? {
        XX_RETRIEVAL: 'true', XX_PREFERENCES: 'true', XX_NUDGES: 'true', XX_LAB_LINK: 'true',
        XX_EVALUATION: 'true', XX_POLICY_REVIEW: 'true', XX_POLICY_APPLY: 'true', XX_EXPERT_REVIEW: 'false',
      } : {}),
    },
  });
  processes.push(apiProcess);

  const appProcess = production ? null : run(process.execPath, [
    "node_modules/vite/bin/vite.js",
    "--host", "127.0.0.1",
    "--port", String(appPort),
    "--strictPort",
  ], {
    env: { PROTOTYPE_API_PROXY_TARGET: apiUrl },
  });
  if (appProcess) processes.push(appProcess);

  await waitFor(apiUrl + "/api/health", [[apiProcess, "API server"]]);
  await waitFor(appUrl, [[apiProcess, "API server"], ...(appProcess ? [[appProcess, "Vite server"]] : [])]);

  const verify = run(process.execPath, [verifier], {
    env: {
      PROTOTYPE_URL: appUrl,
      PROTOTYPE_APP_URL: appUrl,
      PROTOTYPE_API_URL: apiUrl,
      QA_ARTIFACT_DIR: process.env.QA_ARTIFACT_DIR ?? path.join(root, "qa-artifacts"),
      QA_LIVE_AI: liveAi ? '1' : '0',
      TEACHER_USERNAME: teacherUsername,
      TEACHER_PASSWORD: teacherPassword,
      DEEPSEEK_API_KEY: "",
    },
  });
  if (await waitForExit(verify) !== 0) {
    throw new Error("Browser verification failed: " + verifier);
  }
} finally {
  for (const child of processes) {
    if (!child.killed) child.kill();
  }
  await Promise.allSettled(processes.map(waitForExit));
  await rm(tempDir, { recursive: true, force: true });
}
