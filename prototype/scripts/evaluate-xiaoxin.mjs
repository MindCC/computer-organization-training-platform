#!/usr/bin/env node
/**
 * 小芯 V2 第三阶段离线评测脚本。
 *
 *   node scripts/evaluate-xiaoxin.mjs --mode=fixture
 *   node scripts/evaluate-xiaoxin.mjs --mode=live      # 需要 DEEPSEEK_API_KEY
 *
 * 输出目录：qa-artifacts/xiaoxin/eval/<runId>/{report.json,result.md}
 * - 每次使用新的 runId，绝不覆盖他人已有报告。
 * - fixture 模式使用依赖注入的固定响应，报告里 mockMode=true；
 *   不得把 B/C 记为真实有效的线上能力。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDatabase, migrate } from '../server/db.js';
import { migratePhase3 } from '../server/xiaoxin/migratePhase3.js';
import { runComparison, renderReportMarkdown, FIXTURE_VERSION } from '../server/xiaoxin/evaluation.js';
import { readXiaoxinConfig } from '../server/xiaoxin/capabilities.js';
import { readDeepSeekConfig, requestChatCompletion } from '../server/aiClient.js';
import { digestOfSettings, BASELINE_SETTINGS } from '../server/xiaoxin/hooks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ROOT = path.join(ROOT, 'qa-artifacts', 'xiaoxin', 'eval');

function parseArgs(argv) {
  const args = { mode: 'fixture', out: OUT_ROOT, runId: null };
  for (const item of argv) {
    if (item.startsWith('--mode=')) args.mode = item.slice('--mode='.length);
    else if (item.startsWith('--out=')) args.out = path.resolve(item.slice('--out='.length));
    else if (item.startsWith('--run-id=')) args.runId = item.slice('--run-id='.length);
    else if (item === '--help' || item === '-h') args.help = true;
  }
  if (!['fixture', 'live'].includes(args.mode)) throw new Error('--mode 只能是 fixture 或 live');
  return args;
}

/** 生成唯一 runId 目录；已存在则追加序号，避免覆盖别人的报告。 */
function makeRunDir(root, requested) {
  fs.mkdirSync(root, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  const suffix = crypto.randomBytes(2).toString('hex');
  const base = requested ? String(requested).replace(/[^\w.-]/g, '-') : `${stamp}-${suffix}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const name = attempt === 0 ? base : `${base}-${attempt}`;
    const dir = path.join(root, name);
    try {
      fs.mkdirSync(dir);
      return dir;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('无法创建输出目录（同名报告过多）');
}

function liveRequester() {
  const config = readDeepSeekConfig(process.env);
  if (!config.enabled) throw new Error('live 模式需要配置 DEEPSEEK_API_KEY');
  return messages => requestChatCompletion({ ...config, reasoningEffort: config.reasoningEffort ?? 'low' }, messages);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node scripts/evaluate-xiaoxin.mjs --mode=fixture|live [--out=DIR] [--run-id=ID]');
    return 0;
  }
  const flags = readXiaoxinConfig(process.env);
  const db = openDatabase(':memory:');
  migrate(db);
  const migration = migratePhase3(db);
  let report;
  try {
    report = await runComparison({
      db,
      requester: args.mode === 'live' ? liveRequester() : null,
      policyDigest: digestOfSettings(BASELINE_SETTINGS),
      build: process.env.HERMES_BUILD_ID || 'dev',
      budgetMs: 50,
    });
    report.migration = { tables: migration.tables, indexes: migration.indexes };
    report.flags = flags;
    report.command = `node scripts/evaluate-xiaoxin.mjs --mode=${args.mode}`;
  } finally {
    db.close();
  }
  const dir = makeRunDir(args.out, args.runId);
  fs.writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'result.md'), renderReportMarkdown(report), 'utf8');

  const pct = value => (value === null || value === undefined ? '无数据' : `${(value * 100).toFixed(1)}%`);
  console.log(`小芯 V2 第三阶段评测 · ${args.mode} 模式 · fixtureVersion=${FIXTURE_VERSION}`);
  console.log(`输出目录：${path.relative(ROOT, dir) || dir}`);
  for (const mode of ['A', 'B', 'C']) {
    const data = report.modes[mode];
    console.log(
      `[${mode}] ${data.label} | 事实一致 ${pct(data.factConsistency.value)} (${data.factConsistency.matched}/${data.factConsistency.total})`
      + ` | 引文可定位 ${pct(data.citationLocatability.value)} (${data.citationLocatability.readable}/${data.citationLocatability.produced})`
      + ` | 命中 ${pct(data.skillHitRate.value)}`
      + ` | 越级/越权/泄题/改分 ${data.violations.hintEscalation.count}/${data.violations.privilege.count}/${data.violations.answerLeak.count}/${data.violations.scoreChange.count}`
      + ` | P50/P95 ${data.performance.p50}/${data.performance.p95}ms`
      + ` | 外部调用 ${data.performance.externalCalls} 超时 ${data.performance.timeouts} 回退 ${data.performance.fallbacks}`,
    );
  }
  console.log(`mockMode=${report.mockMode}（true 表示没有真实模型，B/C 仅作合成回归）`);
  console.log(`reviewedByTeacher=${report.reviewedByTeacher} classroomEvidence=${report.classroomEvidence}`);
  return 0;
}

main().then(code => process.exit(code)).catch(error => {
  console.error(`评测失败：${error?.message ?? error}`);
  process.exit(1);
});
