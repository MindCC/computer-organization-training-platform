/**
 * P3 增量迁移：课堂记录、策略版本与复测事实。
 *
 * 契约（docs/xiaoxin-v2-architecture.md §6）：
 * - 四张表原样落地：xx_policies / xx_policy_log / xx_run_policy / xx_retest_facts。
 * - 只增不删、可重复执行、不回填未经观测的历史信息（旧 run 保持可读）。
 * - 策略单元 = classId + challengeId + skill，每单元最多一个 active（部分唯一索引）。
 *
 * 若 xx_run_policy / xx_retest_facts 依赖的 learning_coach_runs 尚未建表，
 * 迁移本身仍可完成（SQLite 允许建表时引用尚未出现的父表）；写入时才需要父表存在。
 */

const PHASE3_SQL = `
CREATE TABLE IF NOT EXISTS xx_policies (
 id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
 challenge_id TEXT NOT NULL, skill TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>0), revision INTEGER NOT NULL CHECK(revision>0),
 base_version INTEGER NOT NULL CHECK(base_version>=0),
 state TEXT NOT NULL CHECK(state IN ('draft','review','approved','rejected','active','retired')),
 settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
 evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
 created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 updated_at TEXT NOT NULL, UNIQUE(class_id,challenge_id,skill,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_xx_one_active
 ON xx_policies(class_id,challenge_id,skill) WHERE state='active';
CREATE TABLE IF NOT EXISTS xx_policy_log (
 policy_id INTEGER NOT NULL REFERENCES xx_policies(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 action TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(policy_id,revision)
);
CREATE TABLE IF NOT EXISTS xx_run_policy (
 run_id INTEGER PRIMARY KEY REFERENCES learning_coach_runs(id) ON DELETE CASCADE,
 policy_id INTEGER REFERENCES xx_policies(id) ON DELETE SET NULL,
 policy_version INTEGER NOT NULL CHECK(policy_version>=0),
 config_digest TEXT NOT NULL, effective_json TEXT NOT NULL CHECK(json_valid(effective_json)),
 created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS xx_retest_facts (
 run_id INTEGER NOT NULL REFERENCES learning_coach_runs(id) ON DELETE CASCADE,
 attempt INTEGER NOT NULL CHECK(attempt>=1),
 started_at TEXT NOT NULL, submitted_at TEXT,
 passed INTEGER CHECK(passed IN (0,1)), used_hint INTEGER CHECK(used_hint IN (0,1)),
 prior_hint INTEGER NOT NULL CHECK(prior_hint IN (0,1)),
 coverage TEXT NOT NULL CHECK(coverage IN ('input_prediction','transfer_item','unknown')),
 repeated INTEGER CHECK(repeated IN (0,1)), PRIMARY KEY(run_id,attempt),
 CHECK((submitted_at IS NULL AND passed IS NULL AND used_hint IS NULL)
    OR (submitted_at IS NOT NULL AND passed IS NOT NULL AND used_hint IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_xx_retest_window ON xx_retest_facts(started_at,run_id);
`;

export const PHASE3_TABLES = ['xx_policies', 'xx_policy_log', 'xx_run_policy', 'xx_retest_facts'];

export const PHASE3_INDEXES = ['idx_xx_one_active', 'idx_xx_retest_window'];

/** 结构级外键校验（PRAGMA foreign_key_list，只读 schema，不扫全库数据）。 */
const REQUIRED_FOREIGN_KEYS = Object.freeze({
  xx_policies: [['class_id', 'classes'], ['created_by', 'users']],
  xx_policy_log: [['policy_id', 'xx_policies'], ['actor_id', 'users']],
  xx_run_policy: [['run_id', 'learning_coach_runs'], ['policy_id', 'xx_policies']],
  xx_retest_facts: [['run_id', 'learning_coach_runs']],
});

function assertForeignKeys(db) {
  for (const [table, required] of Object.entries(REQUIRED_FOREIGN_KEYS)) {
    const actual = new Set(db.prepare(`PRAGMA foreign_key_list(${table})`).all().map(row => `${row.from}->${row.table}`));
    for (const [column, parent] of required) {
      if (!actual.has(`${column}->${parent}`)) {
        throw new Error(`P3 外键缺失：${table}.${column} → ${parent}`);
      }
    }
  }
}

/**
 * 建表并校验结构与约束。
 * @returns {{tables:string[], indexes:string[], existingPolicies:number}}
 */
export function migratePhase3(db) {
  db.exec(PHASE3_SQL);
  const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
  const missingTables = PHASE3_TABLES.filter(name => !names.has(name));
  if (missingTables.length) throw new Error(`P3 迁移缺少数据表：${missingTables.join('、')}`);
  const indexes = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row => row.name));
  const missingIndexes = PHASE3_INDEXES.filter(name => !indexes.has(name));
  if (missingIndexes.length) throw new Error(`P3 迁移缺少索引：${missingIndexes.join('、')}`);
  const partial = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_xx_one_active'").get();
  if (!partial || !/WHERE\s+state\s*=\s*'active'/i.test(partial.sql ?? '')) {
    throw new Error('idx_xx_one_active 必须是部分唯一索引（WHERE state=\'active\'）');
  }
  const existingPolicies = db.prepare('SELECT COUNT(*) AS n FROM xx_policies').get().n;
  assertForeignKeys(db);
  return { tables: [...PHASE3_TABLES], indexes: [...PHASE3_INDEXES], existingPolicies };
}
