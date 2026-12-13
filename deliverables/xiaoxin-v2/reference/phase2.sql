-- 设计参考。由实施者在 prototype 的迁移事务中调用，禁止直接对正式库试跑。
CREATE TABLE IF NOT EXISTS xx_preferences (
 owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 scope TEXT NOT NULL, pref_key TEXT NOT NULL CHECK(pref_key IN ('style','hint','nudge')),
 value TEXT, version INTEGER NOT NULL CHECK(version>0),
 source TEXT NOT NULL CHECK(source IN ('settings','confirmed_in_chat')),
 confirmed_at TEXT NOT NULL, revoked_at TEXT,
 PRIMARY KEY(owner_id,scope,pref_key),
 CHECK((revoked_at IS NULL AND value IS NOT NULL) OR (revoked_at IS NOT NULL AND value IS NULL))
);
CREATE TABLE IF NOT EXISTS xx_publications (
 class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
 challenge_id TEXT NOT NULL, source_id TEXT NOT NULL,
 teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version INTEGER NOT NULL CHECK(version>0), digest TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','withdrawn')),
 changed_at TEXT NOT NULL,
 PRIMARY KEY(class_id,challenge_id,source_id)
);
CREATE TABLE IF NOT EXISTS xx_nudges (
 owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 scope TEXT NOT NULL, rule TEXT NOT NULL, shown_at TEXT NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN ('offered','accepted','dismissed')),
 updated_at TEXT NOT NULL, PRIMARY KEY(owner_id,scope,rule)
);
CREATE INDEX IF NOT EXISTS idx_xx_nudge_recent ON xx_nudges(owner_id,shown_at);
CREATE TABLE IF NOT EXISTS xx_run_steps (
 run_id INTEGER NOT NULL REFERENCES learning_coach_runs(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL CHECK(revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('diagnosed','verified')),
 signal TEXT NOT NULL, draft_digest TEXT NOT NULL,
 skill TEXT NOT NULL, skill_version INTEGER NOT NULL CHECK(skill_version>0),
 created_at TEXT NOT NULL, PRIMARY KEY(run_id,revision)
);
