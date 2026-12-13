-- 增量表。保留旧 run 和旧题，不回填未经观测的历史信息。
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
