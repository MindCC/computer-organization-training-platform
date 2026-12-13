import { createHash } from 'node:crypto';

// 第二阶段增量表。源设计见 deliverables/xiaoxin-v2/reference/phase2.sql。
// 只增不删、可重复执行；不改学习成绩或课堂任务表。
const SCHEMA = `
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
CREATE INDEX IF NOT EXISTS idx_xx_publications_state ON xx_publications(class_id,challenge_id,state);
CREATE INDEX IF NOT EXISTS idx_xx_preferences_owner ON xx_preferences(owner_id,scope);
CREATE TABLE IF NOT EXISTS xx_run_steps (
 run_id INTEGER NOT NULL REFERENCES learning_coach_runs(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL CHECK(revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('diagnosed','verified')),
 signal TEXT NOT NULL, draft_digest TEXT NOT NULL,
 skill TEXT NOT NULL, skill_version INTEGER NOT NULL CHECK(skill_version>0),
 created_at TEXT NOT NULL, PRIMARY KEY(run_id,revision)
);
CREATE INDEX IF NOT EXISTS idx_xx_run_steps_run ON xx_run_steps(run_id,revision);
`;

/** 发布快照摘要：固定顺序 [标题,正文,出处,实验ID]，UTC 无关字段不入摘要。 */
export function publicationDigest({ title, content, origin, challengeId }) {
  return createHash('sha256')
    .update(JSON.stringify([String(title ?? ''), String(content ?? ''), String(origin ?? ''), String(challengeId ?? '')]), 'utf8')
    .digest('hex');
}

function count(db, table) {
  try {
    return db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
  } catch {
    return null;
  }
}

/**
 * 首迁：把在用班级发布快照登记为 v1 active。
 * 只在条目缺席时插入（ON CONFLICT DO NOTHING），重复启动不会复活已撤回或已升级条目。
 * 元数据异常（缺标题/正文/出处）的条目单独跳过并计数，绝不扩大可见范围。
 */
function seedPublications(db) {
  let seeded = 0, isolated = 0;
  try {
    const rows = db.prepare(
      `SELECT class_id,challenge_id,source_id,teacher_id,title,content,origin FROM learning_coach_sources`,
    ).all();
    const insert = db.prepare(
      `INSERT INTO xx_publications(class_id,challenge_id,source_id,teacher_id,version,digest,state,changed_at)
       VALUES(?,?,?,?,1,?,'active',?) ON CONFLICT(class_id,challenge_id,source_id) DO NOTHING`,
    );
    const now = new Date().toISOString();
    for (const row of rows) {
      const usable = typeof row.title === 'string' && row.title.trim()
        && typeof row.content === 'string' && row.content.trim()
        && typeof row.origin === 'string' && row.origin.trim();
      if (!usable) { isolated += 1; continue; }
      const digest = publicationDigest({
        title: row.title, content: row.content, origin: row.origin, challengeId: row.challenge_id,
      });
      seeded += insert.run(row.class_id, row.challenge_id, row.source_id, row.teacher_id, digest, now).changes;
    }
  } catch (error) {
    // 旧元数据异常时只隔离条目并计数，不扩大可见范围。
    console.warn('[MIGRATE] xx_publications 首迁部分条目被跳过：' + error.message);
  }
  return { seeded, isolated };
}

export function migratePhase2(db) {
  db.exec(SCHEMA);
  const { seeded, isolated } = seedPublications(db);
  return {
    seeded,
    publicationsSeeded: seeded,
    publicationsIsolated: isolated,
    counts: {
      preferences: count(db, 'xx_preferences'),
      publications: count(db, 'xx_publications'),
      nudges: count(db, 'xx_nudges'),
      runSteps: count(db, 'xx_run_steps'),
    },
  };
}