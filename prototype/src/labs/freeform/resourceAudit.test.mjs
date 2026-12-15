import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { HOSTED_DEMOS } from "../../shared/demoNavigation.js";
import { COURSEWARE } from "../../courseware.js";
import { HARDWARE_GAME_CASES } from "../../hardwareGame.js";
import { checkDemoFiles, checkLectureEmbeds, checkHardwareCases, summarizeResourceCheck } from "./resourceAudit.js";
const publicDir = resolve(fileURLToPath(new URL("../../../public/", import.meta.url)));

test("A13 本地演示：全部存在且有可交互控件", () => {
  const result = checkDemoFiles(HOSTED_DEMOS, publicDir);
  assert.equal(result.total, 16, "演示目录现有 16 项（含 intro）");
  assert.equal(result.failed.length, 0, `失败项：${JSON.stringify(result.failed)}`);
  assert.equal(result.passed, 16);
});

test("A13 讲演配置：26 项 embeds 都带 http 来源", () => {
  const result = checkLectureEmbeds(COURSEWARE.chapters);
  assert.equal(result.total, 26);
  assert.equal(result.configured, 26);
  assert.deepEqual(result.pending, []);
  assert.equal(result.results.every(item => item.playable === "待联调"), true, "真实可播放性不冒充实测");
});

test("A13 装机任务：6 项预算与目标字段完整", () => {
  const result = checkHardwareCases(HARDWARE_GAME_CASES);
  assert.equal(result.total, 6);
  assert.equal(result.passed, 6);
  assert.deepEqual(result.failed, []);
  const missing = checkHardwareCases([{ id: "x", title: "x", targets: { budget: 1 } }]);
  assert.deepEqual(missing.failed, ["x"]);
});

test("A13 汇总：失败项逐条列出，不外推教学达标", () => {
  const summary = summarizeResourceCheck({
    demos: checkDemoFiles(HOSTED_DEMOS, publicDir),
    lectures: checkLectureEmbeds(COURSEWARE.chapters),
    hardware: checkHardwareCases(HARDWARE_GAME_CASES),
  });
  assert.equal(summary.demos, "16/16");
  assert.equal(summary.lectures, "26/26");
  assert.equal(summary.hardware, "6/6");
  assert.deepEqual(summary.failed, []);
  assert.match(summary.playable, /待联调/);
});
