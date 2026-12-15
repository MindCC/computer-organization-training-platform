/**
 * A13 · 资源与装机的逐项核验脚本（纯函数 + 本地文件检查）。
 *
 * 核对三类资源：
 *   1. 本地演示（public/demos/*.html）——逐项检查文件存在、有可交互控件（button/input/select）
 *   2. 讲演配置（courseware.js 的 embeds）——逐项检查 src 非空、记录真实可播放性待联调
 *   3. 装机任务（HARDWARE_GAME_CASES）——逐项检查预算、目标与兼容性判定字段
 *
 * 输出逐项结果与失败清单，供验收清单和 HANDOFF 引用；不伪造「教学达标」。
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function checkDemoFiles(demos = [], publicDir = "public") {
  const results = demos.map(demo => {
    const path = resolve(publicDir, "demos", demo.file);
    const exists = existsSync(path);
    let interactive = false;
    let error = "";
    if (exists) {
      try {
        const html = readFileSync(path, "utf8");
        interactive = /<(button|input|select)\b/i.test(html);
      } catch (failure) {
        error = failure.message;
      }
    } else {
      error = "文件缺失";
    }
    return { id: demo.id, title: demo.title, file: demo.file, exists, interactive, ok: exists && interactive, error };
  });
  return { total: results.length, passed: results.filter(item => item.ok).length, failed: results.filter(item => !item.ok), results };
}

export function checkLectureEmbeds(chapters = []) {
  const embeds = chapters.flatMap(chapter =>
    (chapter.embeds ?? []).map(embed => ({
      chapterId: chapter.id, title: embed.title, src: embed.src,
      hasSource: typeof embed.src === "string" && embed.src.startsWith("http"),
      playable: "待联调", // 外部 GKK 播放需真实网络联调，离线只核对配置完整
    })));
  return {
    total: embeds.length,
    configured: embeds.filter(item => item.hasSource).length,
    pending: embeds.filter(item => !item.hasSource).map(item => item.title),
    results: embeds,
  };
}

export function checkHardwareCases(cases = []) {
  const results = cases.map(item => {
    const targets = item.targets ?? {};
    const complete = ["budget", "cpu", "memory", "storageCapacity", "storageSpeed", "gpu"].every(key =>
      Number.isFinite(targets[key]));
    return { id: item.id, title: item.title, chapterId: item.chapterId, complete, targets };
  });
  return { total: results.length, passed: results.filter(item => item.complete).length, failed: results.filter(item => !item.complete).map(item => item.id), results };
}

export function summarizeResourceCheck({ demos, lectures, hardware }) {
  const failed = [
    ...demos.failed.map(item => `演示 ${item.id}（${item.error || "无交互控件"}）`),
    ...lectures.pending.map(title => `讲演 ${title} 缺 src`),
    ...hardware.failed.map(id => `装机 ${id} 目标字段不完整`),
  ];
  return {
    demos: `${demos.passed}/${demos.total}`, lectures: `${lectures.configured}/${lectures.total}`, hardware: `${hardware.passed}/${hardware.total}`,
    playable: "讲演真实可播放性待联调", failed,
  };
}
