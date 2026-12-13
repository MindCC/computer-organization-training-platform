/**
 * 小芯 V2 第二阶段：有据检索（search / read / citations）与班级发布快照的版本管理。
 *
 * 三条铁律：
 * 1. ref 只是服务器生成的定位符，**没有授权能力**：每次 search/read/引用都重新做
 *    班级成员关系、发布状态、文档归属校验，不信任客户端传来的任何上下文。
 * 2. 引用一律由服务端回读原文：客户端提交的正文永远不被采用（只看 ref+version+digest）。
 * 3. 摘要（digest）覆盖来源与完整原文；版本或摘要不符时要求重新选择（409），
 *    不允许拿旧 ref 借旧 run 继续读已撤回/已改写的正文。
 *
 * ref 编码（严格解析）：
 *   c/<知识点ID 或 课程材料ID>        内置公开课程资料
 *   b/<班级ID>/<实验ID>/<来源ID>      班级发布快照（state='active' 才可读）
 *   m/<文档ID>/<块ID>                 本人知识库笔记块（排除 collection='exam-paper'）
 */
import { COACH_SOURCES, coachExperiments } from '../learningCoach.js';
import { CHALLENGES } from '../../src/platformLogic.js';
import { KNOWLEDGE_POINTS, knowledgePointOf } from '../../src/knowledgePoints.js';
import { getChapterById } from '../../src/courseChapters.js';
import { buildFtsMatchQuery } from '../knowledgeRepository.js';
import { publicationDigest } from './migratePhase2.js';

export const SCOPES = Object.freeze(['course', 'class', 'mine']);
export const MAX_HITS = 5;
export const SEARCH_EXCERPT = 240;
export const READ_EXCERPT = 600;
export const MAX_CITATIONS = 3;
export const CITATION_BUDGET = 1800;
export const GROUNDING_VALUES = Object.freeze(['grounded', 'insufficient', 'unavailable', 'none']);
/** 短于该长度的片段不足以支撑一句解释，按 insufficient 处理。 */
const MIN_GROUNDING_CHARS = 12;

const NUMERIC = /^[1-9][0-9]{0,9}$/;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

export function retrievalError(message, status = 400, code = null) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}
const fail = retrievalError;

/* ── ref 编码 / 严格解析 ───────────────────────────────────────────── */

export const courseRef = (id) => `c/${id}`;
export const classRef = (classId, challengeId, sourceId) => `b/${classId}/${challengeId}/${sourceId}`;
export const noteRef = (documentId, chunkId) => `m/${documentId}/${chunkId}`;

export function parseRef(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 240) return null;
  const parts = raw.split('/');
  if (parts.length === 2 && parts[0] === 'c' && SEGMENT.test(parts[1])) {
    return { kind: 'course', ref: raw, sourceId: parts[1] };
  }
  if (parts.length === 4 && parts[0] === 'b' && NUMERIC.test(parts[1]) && SEGMENT.test(parts[2]) && SEGMENT.test(parts[3])) {
    return { kind: 'class', ref: raw, classId: Number(parts[1]), challengeId: parts[2], sourceId: parts[3] };
  }
  if (parts.length === 3 && parts[0] === 'm' && NUMERIC.test(parts[1]) && NUMERIC.test(parts[2])) {
    return { kind: 'mine', ref: raw, documentId: Number(parts[1]), chunkId: Number(parts[2]) };
  }
  return null;
}

/* ── 静态目录映射 ────────────────────────────────────────────────── */

const CHAPTER_OF_CHALLENGE = new Map(CHALLENGES.map((challenge) => [challenge.id, challenge.chapterId ?? null]));

function chapterTitleOf(chapterId) {
  return getChapterById(chapterId)?.title ?? chapterId;
}

export function isKnownLab(challengeId) {
  return typeof challengeId === 'string' && coachExperiments().some((experiment) => experiment.id === challengeId);
}

/** 班级成员关系 + 班级仍在使用中：两者缺一即视为无权（统一 404，不泄露班级是否存在）。 */
export function isClassMember(db, ownerId, classId) {
  if (!Number.isSafeInteger(classId) || classId < 1) return false;
  return Boolean(db.prepare(
    `SELECT 1 FROM class_members m JOIN classes c ON c.id=m.class_id
      WHERE m.class_id=? AND m.student_id=? AND c.status='active'`,
  ).get(classId, ownerId));
}

/* ── 单条来源记录（三型统一的内部形态） ──────────────────────────── */

function recordOf({ kind, ref, title, content, locator, version, challengeId }) {
  const text = String(content ?? '');
  return {
    kind,
    ref,
    title: String(title ?? ''),
    content: text,
    locator: String(locator ?? ''),
    version,
    challengeId: challengeId ?? null,
    digest: publicationDigest({ title, content: text, origin: locator, challengeId: challengeId ?? null }),
  };
}

/** c/ 型：知识点目录优先，其次内置课程材料（COACH_SOURCES）。 */
export function courseRecordOf(sourceId) {
  const point = knowledgePointOf(sourceId);
  if (point) {
    const locator = `芯游记课程知识点 · ${chapterTitleOf(point.chapterId)}`;
    return recordOf({
      kind: 'course',
      ref: courseRef(point.id),
      title: point.title,
      content: point.summary,
      locator,
      version: 1,
      challengeId: point.challengeId ?? null,
    });
  }
  const source = COACH_SOURCES.find((item) => item.id === sourceId);
  if (!source) return null;
  return recordOf({
    kind: 'course',
    ref: courseRef(source.id),
    title: source.title,
    content: source.content,
    locator: source.origin,
    version: source.version ?? 1,
    challengeId: source.challengeId ?? null,
  });
}

function classRecordOf(db, classId, challengeId, sourceId) {
  const row = db.prepare(
    `SELECT p.version AS version, s.title AS title, s.content AS content, s.origin AS origin
       FROM xx_publications p
       JOIN learning_coach_sources s
         ON s.class_id=p.class_id AND s.challenge_id=p.challenge_id AND s.source_id=p.source_id
      WHERE p.class_id=? AND p.challenge_id=? AND p.source_id=? AND p.state='active'`,
  ).get(classId, challengeId, sourceId);
  if (!row) return null;
  return recordOf({
    kind: 'class',
    ref: classRef(classId, challengeId, sourceId),
    title: row.title,
    content: row.content,
    locator: row.origin,
    version: Number(row.version),
    challengeId,
  });
}

function noteRecordOf(db, ownerId, documentId, chunkId) {
  const row = db.prepare(
    `SELECT c.id AS chunkId, c.chunk_index AS chunkIndex, c.page_no AS pageNo, c.content AS content, d.title AS title
       FROM kb_chunks c JOIN kb_documents d ON d.id=c.document_id
      WHERE c.id=? AND c.document_id=? AND c.student_id=? AND d.student_id=? AND d.collection<>'exam-paper'`,
  ).get(chunkId, documentId, ownerId, ownerId);
  if (!row) return null;
  const locator = row.pageNo ? `第${row.pageNo}页` : `第${Number(row.chunkIndex) + 1}段`;
  return recordOf({
    kind: 'mine',
    ref: noteRef(documentId, chunkId),
    title: row.title,
    content: row.content,
    locator,
    version: 1,
    challengeId: null,
  });
}

/**
 * 把 ref 解析成可读记录；任何越权/失效一律 404（不区分「不存在」与「无权」）。
 * @returns {object} 记录（含 title/content/locator/version/digest）
 */
export function resolveRecord({ db, ownerId, parsed }) {
  if (!parsed) throw fail('资料来源无效', 400);
  let record = null;
  if (parsed.kind === 'course') {
    record = courseRecordOf(parsed.sourceId);
  } else if (parsed.kind === 'class') {
    if (!isClassMember(db, ownerId, parsed.classId)) throw fail('资料来源不存在或无权访问', 404);
    record = classRecordOf(db, parsed.classId, parsed.challengeId, parsed.sourceId);
  } else {
    record = noteRecordOf(db, ownerId, parsed.documentId, parsed.chunkId);
  }
  if (!record) throw fail('资料来源不存在或无权访问', 404);
  return record;
}

/* ── 检索词与排序 ────────────────────────────────────────────────── */

/** 查询切词：空白/标点切分 + 中文串补二元组，使无空格中文问句也能命中。 */
export function queryTerms(query) {
  const terms = new Map();
  const raw = String(query ?? '').toLowerCase();
  for (const word of raw.split(/[^\p{Script=Han}A-Za-z0-9]+/u).filter(Boolean)) {
    if (word.length >= 2) terms.set(word, word.length);
    for (const run of word.match(/\p{Script=Han}{2,}/gu) ?? []) {
      for (let index = 0; index < run.length - 1; index += 1) {
        const bigram = run.slice(index, index + 2);
        if (!terms.has(bigram)) terms.set(bigram, 1);
      }
    }
  }
  if (!terms.size && raw.trim()) terms.set(raw.trim(), 1);
  return terms;
}

function rankRecords(records, terms, challengeId) {
  return records
    .map((record) => {
      const title = record.title.toLowerCase(), body = record.content.toLowerCase();
      let score = 0;
      for (const [term, weight] of terms) {
        if (title.includes(term)) score += weight * 3;
        else if (body.includes(term)) score += weight;
      }
      if (challengeId && record.challengeId === challengeId) score += 2;
      return { record, score };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score || left.record.ref.localeCompare(right.record.ref));
}

function toHit(record) {
  return {
    ref: record.ref,
    kind: record.kind,
    title: record.title,
    excerpt: record.content.slice(0, SEARCH_EXCERPT),
    locator: record.locator,
    version: record.version,
    digest: record.digest,
  };
}

/* ── search ──────────────────────────────────────────────────────── */

function validateQuery(query) {
  const text = typeof query === 'string' ? query.trim() : '';
  const length = Array.from(text).length;
  if (length < 1 || length > 160) throw fail('请输入 1–160 字的检索内容', 400);
  return text;
}

function validateScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0) throw fail('请至少选择一个资料来源范围', 400);
  if (scopes.length > SCOPES.length || new Set(scopes).size !== scopes.length) throw fail('资料来源范围无效', 400);
  for (const scope of scopes) if (!SCOPES.includes(scope)) throw fail('资料来源范围无效', 400);
  return scopes;
}

/**
 * 三作用域检索。返回 { hits }（≤5 条、跨来源去重、预览 ≤240 字）。
 * 不同检索器的绝对分数不混排：按 course → class → mine 顺序取候选。
 */
export function searchSources({ db, ownerId, query, chapterId, challengeId = null, classId = null, scopes = ['course'] }) {
  const text = validateQuery(query);
  const selected = validateScopes(scopes);
  if (!getChapterById(chapterId)) throw fail('章节不存在', 400);
  if (challengeId !== null && challengeId !== undefined && !isKnownLab(challengeId)) throw fail('实验不存在', 400);
  if (selected.includes('class')) {
    if (!Number.isSafeInteger(classId) || classId < 1) throw fail('请先选择班级与实验', 400);
    if (!challengeId || !isKnownLab(challengeId)) throw fail('请先选择班级与实验', 400);
    if (!isClassMember(db, ownerId, classId)) throw fail('班级资料不存在或无权访问', 404);
  }

  const terms = queryTerms(text);
  const hits = [];
  const seenRefs = new Set(), seenDigests = new Set();
  const push = (ranked) => {
    for (const { record } of ranked) {
      if (hits.length >= MAX_HITS) return;
      if (seenRefs.has(record.ref) || seenDigests.has(record.digest)) continue;
      seenRefs.add(record.ref);
      seenDigests.add(record.digest);
      hits.push(toHit(record));
    }
  };

  if (selected.includes('course')) {
    const records = [];
    for (const source of COACH_SOURCES) {
      if (CHAPTER_OF_CHALLENGE.get(source.challengeId) !== chapterId) continue;
      const record = courseRecordOf(source.id);
      if (record) records.push(record);
    }
    for (const point of KNOWLEDGE_POINTS) {
      if (point.chapterId !== chapterId) continue;
      const record = courseRecordOf(point.id);
      if (record) records.push(record);
    }
    push(rankRecords(records, terms, challengeId));
  }

  if (selected.includes('class') && hits.length < MAX_HITS) {
    const rows = db.prepare(
      `SELECT source_id AS sourceId FROM xx_publications
        WHERE class_id=? AND challenge_id=? AND state='active' ORDER BY source_id`,
    ).all(classId, challengeId);
    const records = rows.map((row) => classRecordOf(db, classId, challengeId, row.sourceId)).filter(Boolean);
    push(rankRecords(records, terms, challengeId));
  }

  if (selected.includes('mine') && hits.length < MAX_HITS) {
    const matchQuery = buildFtsMatchQuery(text);
    if (matchQuery) {
      const rows = db.prepare(
        `SELECT c.id AS chunkId, c.document_id AS documentId
           FROM kb_index
           JOIN kb_chunks c ON c.id=kb_index.chunk_id
           JOIN kb_documents d ON d.id=c.document_id
          WHERE kb_index MATCH ? AND kb_index.student_id=? AND c.student_id=? AND d.student_id=?
            AND d.collection<>'exam-paper'
          ORDER BY kb_index.rank LIMIT 20`,
      ).all(matchQuery, ownerId, ownerId, ownerId);
      const records = rows.map((row) => noteRecordOf(db, ownerId, row.documentId, row.chunkId)).filter(Boolean);
      push(records.map((record) => ({ record })));
    }
  }

  return { hits };
}

/* ── read ────────────────────────────────────────────────────────── */

function assertVersion(version) {
  if (!Number.isSafeInteger(version) || version < 1) throw fail('资料版本无效，请重新选择资料', 400);
  return version;
}

function assertDigest(digest) {
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) throw fail('资料摘要无效，请重新选择资料', 400);
  return digest;
}

/** 回读同一版本的允许片段（≤600 字）。无权 404；版本或摘要不符 409。 */
export function readSource({ db, ownerId, ref, version, digest }) {
  const parsed = parseRef(ref);
  if (!parsed) throw fail('资料来源无效', 400);
  const record = resolveRecord({ db, ownerId, parsed });
  if (assertVersion(version) !== record.version) throw fail('资料已更新，请重新选择资料', 409);
  if (assertDigest(digest) !== record.digest) throw fail('资料内容已变更，请重新选择资料', 409);
  const excerpt = record.content.slice(0, READ_EXCERPT);
  return {
    title: record.title,
    excerpt,
    locator: record.locator,
    kind: record.kind,
    version: record.version,
    digest: record.digest,
    truncated: record.content.length > READ_EXCERPT,
  };
}

/* ── citations（供答疑使用） ─────────────────────────────────────── */

/** 引句校验：空白规范化后在片段里定位；定位不到即视为未核实。 */
export function verifyQuotes(citations, quotes = []) {
  const normalize = (value) => String(value ?? '').replace(/\s+/gu, '');
  const byAlias = new Map(citations.map((citation) => [citation.alias, normalize(citation.excerpt)]));
  const verified = [];
  for (const quote of Array.isArray(quotes) ? quotes : []) {
    const alias = typeof quote?.alias === 'string' ? quote.alias : null;
    const text = normalize(quote?.quote);
    if (!alias || !text || !byAlias.has(alias)) continue;
    if (byAlias.get(alias).includes(text) && !verified.some((item) => item.alias === alias)) {
      verified.push({ alias, quote: String(quote.quote) });
    }
  }
  return verified;
}

/**
 * 供答疑的引用：服务端按 ref+version+digest 重新回读原文，最多 3 条、去重、总长 ≤1800。
 * 返回 { citations, grounding, dropped }：
 *  - none        没有选择任何资料
 *  - unavailable 选了资料但没有一条仍可读（已撤回、已改写、越权）
 *  - insufficient 有可读片段但过短，或模型引句全部无法定位
 *  - grounded    存在可读片段（且若有引句，至少一条通过定位校验）
 */
export function buildCitations({ db, ownerId, refs, quotes = [] }) {
  if (!Array.isArray(refs) || refs.length === 0) return { citations: [], grounding: 'none', dropped: [] };
  const citations = [], dropped = [];
  const seenRefs = new Set(), seenDigests = new Set();
  let budget = CITATION_BUDGET;
  for (const entry of refs.slice(0, 12)) {
    if (citations.length >= MAX_CITATIONS || budget <= 0) break;
    const parsed = parseRef(entry?.ref);
    if (!parsed) { dropped.push({ ref: entry?.ref ?? null, reason: 'invalid' }); continue; }
    if (seenRefs.has(entry.ref)) { dropped.push({ ref: entry.ref, reason: 'duplicate' }); continue; }
    seenRefs.add(entry.ref);
    let record;
    try {
      record = resolveRecord({ db, ownerId, parsed });
      if (entry.version !== record.version) throw fail('资料已更新', 409);
      if (entry.digest !== record.digest) throw fail('资料内容已变更', 409);
    } catch (error) {
      dropped.push({ ref: entry.ref, reason: error.status === 409 ? 'stale' : 'unavailable' });
      continue;
    }
    if (seenDigests.has(record.digest)) { dropped.push({ ref: entry.ref, reason: 'duplicate' }); continue; }
    seenDigests.add(record.digest);
    const excerpt = record.content.slice(0, Math.min(READ_EXCERPT, budget));
    if (!excerpt) { dropped.push({ ref: entry.ref, reason: 'empty' }); continue; }
    budget -= excerpt.length;
    citations.push({
      alias: `R${citations.length + 1}`,
      ref: record.ref,
      kind: record.kind,
      title: record.title,
      excerpt,
      locator: record.locator,
      version: record.version,
      digest: record.digest,
    });
  }
  if (citations.length === 0) return { citations, grounding: 'unavailable', dropped };
  let grounding = citations.some((citation) => citation.excerpt.length >= MIN_GROUNDING_CHARS) ? 'grounded' : 'insufficient';
  if (Array.isArray(quotes) && quotes.length > 0) {
    const verified = verifyQuotes(citations, quotes);
    if (verified.length === 0) grounding = 'insufficient';
    else grounding = 'grounded';
    return { citations: citations.map((citation) => ({ ...citation, verifiedQuote: verified.some((item) => item.alias === citation.alias) })), grounding, dropped };
  }
  return { citations, grounding, dropped };
}

/** 送进模型的材料：只有别名与原文片段，不带用户、班级、文档路径和个人标题。 */
export function modelCitations(citations = []) {
  return citations.map((citation) => ({ alias: citation.alias, text: citation.excerpt }));
}

/* ── 班级发布快照版本管理 ────────────────────────────────────────── */

function sourceRow(db, classId, challengeId, sourceId) {
  return db.prepare(
    'SELECT title,content,origin,teacher_id FROM learning_coach_sources WHERE class_id=? AND challenge_id=? AND source_id=?',
  ).get(classId, challengeId, sourceId) ?? null;
}

function publicationRow(db, classId, challengeId, sourceId) {
  return db.prepare(
    'SELECT version,digest,state FROM xx_publications WHERE class_id=? AND challenge_id=? AND source_id=?',
  ).get(classId, challengeId, sourceId) ?? null;
}

/**
 * 发布同步：把 learning_coach_sources 的当前内容登记为发布快照。
 *  - 首次发布 → version 1 / active
 *  - 同内容重复发布 → 不变（不复制条目、不升版本）
 *  - 内容变化或撤回后重发 → version+1 / active（版本单调递增）
 * 发布路由必须与 publishSource 在同一事务里调用它。
 */
export function ensurePublication({ db, classId, challengeId, sourceId, teacherId, now = () => Date.now() }) {
  const source = sourceRow(db, classId, challengeId, sourceId);
  if (!source) return null;
  const digest = publicationDigest({
    title: source.title, content: source.content, origin: source.origin, challengeId,
  });
  const changedAt = new Date(now()).toISOString();
  const existing = publicationRow(db, classId, challengeId, sourceId);
  if (!existing) {
    db.prepare(
      `INSERT INTO xx_publications(class_id,challenge_id,source_id,teacher_id,version,digest,state,changed_at)
       VALUES(?,?,?,?,1,?,'active',?) ON CONFLICT(class_id,challenge_id,source_id) DO NOTHING`,
    ).run(classId, challengeId, sourceId, teacherId ?? source.teacher_id, digest, changedAt);
    const row = publicationRow(db, classId, challengeId, sourceId);
    return { sourceId, version: Number(row?.version ?? 1), state: row?.state ?? 'active', created: true, unchanged: false };
  }
  if (existing.digest === digest && existing.state === 'active') {
    return { sourceId, version: Number(existing.version), state: 'active', created: false, unchanged: true };
  }
  db.prepare(
    `UPDATE xx_publications SET version=version+1,digest=?,state='active',teacher_id=?,changed_at=?
      WHERE class_id=? AND challenge_id=? AND source_id=?`,
  ).run(digest, teacherId ?? source.teacher_id, changedAt, classId, challengeId, sourceId);
  const row = publicationRow(db, classId, challengeId, sourceId);
  return { sourceId, version: Number(row.version), state: 'active', created: false, unchanged: false };
}

/** 把一个班级+实验下所有在用来源同步进发布快照（发布路由事务内调用）。 */
export function syncPublications({ db, classId, challengeId, now = () => Date.now() }) {
  const rows = db.prepare(
    'SELECT source_id AS sourceId, teacher_id AS teacherId FROM learning_coach_sources WHERE class_id=? AND challenge_id=? ORDER BY source_id',
  ).all(classId, challengeId);
  return db.transaction(() => {
    const results = rows.map((row) => ensurePublication({
      db, classId, challengeId, sourceId: row.sourceId, teacherId: row.teacherId, now,
    })).filter(Boolean);
    return {
      publications: results,
      created: results.filter((item) => item.created).length,
      updated: results.filter((item) => !item.created && !item.unchanged).length,
      unchanged: results.filter((item) => item.unchanged).length,
    };
  })();
}

/**
 * 撤回：核对当前版本 → 置 withdrawn（保留版本与摘要做墓碑）→ 移出原发布列表。
 * 已撤回且版本一致时幂等返回；版本不符 409；条目不存在 404。
 */
export function withdrawPublication({ db, classId, challengeId, sourceId, version, now = () => Date.now() }) {
  const row = publicationRow(db, classId, challengeId, sourceId);
  if (!row) throw fail('发布记录不存在或无权访问', 404);
  if (!Number.isSafeInteger(version) || version < 1) throw fail('资料版本无效', 400);
  if (Number(row.version) !== version) {
    if (row.state === 'withdrawn') return { state: 'withdrawn', version: Number(row.version), unchanged: true };
    throw fail('资料已更新，请刷新后重试', 409);
  }
  if (row.state === 'withdrawn') return { state: 'withdrawn', version: Number(row.version), unchanged: true };
  const changedAt = new Date(now()).toISOString();
  db.transaction(() => {
    const info = db.prepare(
      `UPDATE xx_publications SET state='withdrawn',changed_at=?
        WHERE class_id=? AND challenge_id=? AND source_id=? AND state='active' AND version=?`,
    ).run(changedAt, classId, challengeId, sourceId, version);
    if (info.changes !== 1) throw fail('资料已更新，请刷新后重试', 409);
    // 移出原发布列表：旧 learning_coach_runs.plan_json 里的引用随后会走"已不可用"分支。
    db.prepare('DELETE FROM learning_coach_sources WHERE class_id=? AND challenge_id=? AND source_id=?')
      .run(classId, challengeId, sourceId);
  })();
  return { state: 'withdrawn', version, unchanged: false };
}
