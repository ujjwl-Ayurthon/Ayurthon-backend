/**
 * Samhita Shots — Question bank tags
 * One place for tag values, aliases (Excel/parser input), filters and
 * the one-time defaults for questions saved before tags existed.
 */
const TAXONOMY = require('./taxonomy');

const TYPES       = ['mcq', 'statement', 'assertion_reason', 'match_following'];
const DIFFICULTY  = ['easy', 'medium', 'hard'];
const STATUS      = ['draft', 'verified'];
const USES        = ['daily', 'test', 'both'];
const SOURCES     = ['notes', 'pyq', 'book', 'other'];
const CATEGORIES  = ['samhita', 'short_subject', 'modern'];

function clean(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function key(v) {
  return clean(v).toLowerCase().replace(/[\s\-–—_/().]+/g, '');
}

const TYPE_ALIASES = {
  mcq: 'mcq', one: 'mcq', oneanswer: 'mcq', single: 'mcq', singleanswer: 'mcq', onecorrect: 'mcq', 'एकउत्तर': 'mcq',
  statement: 'statement', statements: 'statement', statementbased: 'statement', 'कथन': 'statement', 'कथनआधारित': 'statement',
  ar: 'assertion_reason', assertion: 'assertion_reason', assertionreason: 'assertion_reason', 'अभिकथन': 'assertion_reason', 'अभिकथनतर्क': 'assertion_reason',
  match: 'match_following', matchfollowing: 'match_following', matchthefollowing: 'match_following', matching: 'match_following', 'सुमेलित': 'match_following', 'सुमेलन': 'match_following'
};

function normalizeType(v) {
  const k = key(v);
  if (!k) return '';
  return TYPE_ALIASES[k] || '';
}

function normalizeEnum(v, list, aliases) {
  const k = key(v);
  if (!k) return '';
  if (aliases && aliases[k]) return aliases[k];
  for (const item of list) if (key(item) === k) return item;
  return '';
}

const DIFF_ALIASES   = { e: 'easy', m: 'medium', h: 'hard', moderate: 'medium', tough: 'hard', difficult: 'hard', 'सरल': 'easy', 'मध्यम': 'medium', 'कठिन': 'hard' };
const STATUS_ALIASES = { verify: 'verified', checked: 'verified', ok: 'verified', v: 'verified', d: 'draft', unverified: 'draft' };
const USE_ALIASES    = { dailyquiz: 'daily', testseries: 'test', tests: 'test', all: 'both', dailytest: 'both', dailyandtest: 'both' };
const SOURCE_ALIASES = { note: 'notes', mynotes: 'notes', previousyear: 'pyq', previousyearquestion: 'pyq', pyqs: 'pyq', text: 'book', textbook: 'book', samhita: 'book' };

function normalizeDifficulty(v) { return normalizeEnum(v, DIFFICULTY, DIFF_ALIASES); }
function normalizeStatus(v)     { return normalizeEnum(v, STATUS, STATUS_ALIASES); }
function normalizeUse(v)        { return normalizeEnum(v, USES, USE_ALIASES); }
function normalizeSource(v)     { return normalizeEnum(v, SOURCES, SOURCE_ALIASES); }
function normalizeCategory(v)   { return normalizeEnum(v, CATEGORIES, { shortsubject: 'short_subject', short: 'short_subject', laghu: 'short_subject', modernsubject: 'modern' }); }

// Correct answer: accepts 0/1/2/3 (Telegram/Excel format) or A/B/C/D
function normalizeCorrect(v) {
  const s = clean(v).toUpperCase();
  if (['A', 'B', 'C', 'D'].indexOf(s) !== -1) return s;
  if (/^[0-3](\.0+)?$/.test(s)) return ['A', 'B', 'C', 'D'][parseInt(s, 10)];
  return '';
}

function parseAdhyayaNo(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  const m = String(v).match(/\d+/);
  if (!m) return null;
  const n = parseInt(m[0], 10);
  return n > 0 ? n : null;
}

function chapterLabel(no, name) {
  if (!no && !name) return '';
  if (!no) return clean(name);
  return 'Ch.' + no + (clean(name) ? ' - ' + clean(name) : '');
}

// ── Taxonomy lookups ────────────────────────────────────────
// Returns { category, subject, entry } for a granth name typed any way
function findSubject(subject, category) {
  const k = key(subject);
  if (!k) return null;
  const cats = category && TAXONOMY[category] ? [category] : Object.keys(TAXONOMY);
  for (const cat of cats) {
    const subjects = TAXONOMY[cat].subjects || {};
    for (const name of Object.keys(subjects)) {
      if (key(name) === k || key(subjects[name].label) === k) return { category: cat, subject: name, entry: subjects[name] };
    }
  }
  // Loose: "Charak" → "Charak Samhita", "Ashtanga Hridaya" → "Ashtang Hridayam",
  // "Sushruta Samhita" → "Sushrut Samhita". Compare with the vowel "a" dropped.
  const lk = loose(subject);
  const exact = [], prefix = [];
  for (const cat of cats) {
    const subjects = TAXONOMY[cat].subjects || {};
    for (const name of Object.keys(subjects)) {
      const nk = loose(name);
      const hit = { category: cat, subject: name, entry: subjects[name] };
      if (nk === lk) exact.push(hit);
      else if (lk.length >= 3 && nk.indexOf(lk) === 0) prefix.push(hit);
    }
  }
  if (exact.length === 1) return exact[0];
  if (prefix.length === 1) return prefix[0];
  return null;
}

function loose(v) {
  return key(v).replace(/a/g, '').replace(/m$/, '');
}

function normalizeSthan(found, sthan) {
  const s = clean(sthan);
  if (!s || !found || !found.entry || !found.entry.sthan) return s;
  const k = key(s).replace(/sthana?$/, '');
  for (const name of Object.keys(found.entry.sthan)) {
    const nk = key(name).replace(/sthana?$/, '');
    if (nk === k || key(found.entry.sthan[name].label) === key(s)) return name;
  }
  return s;
}

// ── Filters (used by list, ids, bulk and pick) ─────────────
function escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function listOf(v) {
  if (v === undefined || v === null || v === '') return [];
  if (Array.isArray(v)) return v.map(clean).filter(Boolean);
  return String(v).split(',').map(clean).filter(Boolean);
}

function buildFilter(q) {
  q = q || {};
  const filter = {};
  if (q.category) filter.category = q.category;
  const subjects = listOf(q.subject);
  if (subjects.length === 1) filter.subject = subjects[0];
  else if (subjects.length > 1) filter.subject = { $in: subjects };
  if (q.sthan) filter.sthan = q.sthan;
  if (q.chapter) filter.chapter = q.chapter;

  const from = parseAdhyayaNo(q.adhyaya_from);
  const to   = parseAdhyayaNo(q.adhyaya_to);
  if (from || to) {
    filter.adhyaya_no = {};
    if (from) filter.adhyaya_no.$gte = from;
    if (to)   filter.adhyaya_no.$lte = to;
  }

  const types = listOf(q.type).map(normalizeType).filter(Boolean);
  if (types.length === 1) filter.type = types[0];
  else if (types.length > 1) filter.type = { $in: types };

  const diffs = listOf(q.difficulty).map(normalizeDifficulty).filter(Boolean);
  if (diffs.length === 1) filter.difficulty = diffs[0];
  else if (diffs.length > 1) filter.difficulty = { $in: diffs };

  const status = normalizeStatus(q.status);
  if (status) filter.status = status;

  // use=daily → daily + both; use=test → test + both; use=only_daily etc. not needed
  const use = normalizeUse(q.use);
  if (use === 'daily') filter.use = { $in: ['daily', 'both'] };
  else if (use === 'test') filter.use = { $in: ['test', 'both'] };
  else if (use === 'both') filter.use = 'both';

  const source = normalizeSource(q.source);
  if (source) filter.source = source;

  if (q.unused_in_tests === 'true' || q.unused_in_tests === true) {
    filter.$or = [{ used_in_tests: { $exists: false } }, { used_in_tests: { $size: 0 } }];
  }

  if (q.search && String(q.search).trim()) {
    const rx = { $regex: escapeRegex(String(q.search).trim()), $options: 'i' };
    const searchOr = [{ text: rx }, { explanation: rx }, { reference: rx }, { shloka_ref: rx }, { adhyaya_name: rx }];
    if (filter.$or) { filter.$and = [{ $or: filter.$or }, { $or: searchOr }]; delete filter.$or; }
    else filter.$or = searchOr;
  }
  return filter;
}

// ── Tag input from admin forms / Excel rows ────────────────
// Returns { set, errors } — only fields that were given are set.
function tagsFromInput(input) {
  input = input || {};
  const set = {};
  const errors = [];

  if (input.type !== undefined && clean(input.type) !== '') {
    const t = normalizeType(input.type);
    if (t) set.type = t; else errors.push('type "' + clean(input.type) + '" samajh nahi aaya');
  }
  if (input.difficulty !== undefined && clean(input.difficulty) !== '') {
    const d = normalizeDifficulty(input.difficulty);
    if (d) set.difficulty = d; else errors.push('difficulty "' + clean(input.difficulty) + '" samajh nahi aayi');
  }
  if (input.status !== undefined && clean(input.status) !== '') {
    const s = normalizeStatus(input.status);
    if (s) set.status = s; else errors.push('status "' + clean(input.status) + '" samajh nahi aaya');
  }
  if (input.use !== undefined && clean(input.use) !== '') {
    const u = normalizeUse(input.use);
    if (u) set.use = u; else errors.push('use "' + clean(input.use) + '" samajh nahi aaya');
  }
  if (input.source !== undefined && clean(input.source) !== '') {
    const s = normalizeSource(input.source);
    if (s) set.source = s; else errors.push('source "' + clean(input.source) + '" samajh nahi aaya');
  }
  if (input.source_detail !== undefined) set.source_detail = clean(input.source_detail);
  if (input.shloka_ref !== undefined)    set.shloka_ref    = clean(input.shloka_ref);
  if (input.adhyaya_name !== undefined)  set.adhyaya_name  = clean(input.adhyaya_name);
  if (input.adhyaya_no !== undefined) {
    if (clean(input.adhyaya_no) === '') set.adhyaya_no = null;
    else {
      const n = parseAdhyayaNo(input.adhyaya_no);
      if (n) set.adhyaya_no = n; else errors.push('adhyaya_no "' + clean(input.adhyaya_no) + '" number nahi hai');
    }
  }
  return { set, errors };
}

// Questions saved before tags existed: fill defaults once (idempotent)
async function ensureQuestionDefaults(Question) {
  const defaults = {
    difficulty: 'medium', shloka_ref: '', source: 'other', source_detail: '',
    status: 'draft', use: 'both', last_used_at: null, daily_used_count: 0,
    adhyaya_name: ''
  };
  let touched = 0;
  for (const field of Object.keys(defaults)) {
    const r = await Question.updateMany({ [field]: { $exists: false } }, { $set: { [field]: defaults[field] } });
    touched += r.modifiedCount || 0;
  }
  // adhyaya_no from the old free-text chapter ("Ch.3 - Jwara" → 3)
  const noNumber = await Question.find({ adhyaya_no: { $exists: false } }).select('_id chapter').lean();
  for (const q of noNumber) {
    await Question.updateOne({ _id: q._id }, { $set: { adhyaya_no: parseAdhyayaNo(q.chapter) } });
    touched++;
  }
  return touched;
}

module.exports = {
  TYPES, DIFFICULTY, STATUS, USES, SOURCES, CATEGORIES,
  clean, normalizeType, normalizeDifficulty, normalizeStatus, normalizeUse, normalizeSource,
  normalizeCategory, normalizeCorrect, parseAdhyayaNo, chapterLabel,
  findSubject, normalizeSthan, buildFilter, tagsFromInput, ensureQuestionDefaults, escapeRegex
};
