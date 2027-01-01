const express  = require('express');
const mongoose = require('mongoose');
const router   = express.Router();
const Question = require('./Question');
const { parseQuestions, detectQuestionType } = require('./questionParser');
const TAXONOMY = require('./taxonomy');
const T = require('./questionTags');

function adminAuth(req, res, next) {
  const token = req.headers['x-admin-token'] || req.headers['authorization']?.replace('Bearer ', '');
  if (!token || token !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Import route also takes a separate import-only key (env QB_IMPORT_TOKEN) so generated
// questions can be uploaded without the admin password. Those always land as Draft.
function importAuth(req, res, next) {
  const key = req.headers['x-import-token'];
  const expected = process.env.QB_IMPORT_TOKEN;
  if (key && expected && expected.length >= 16 && key === expected) {
    req.viaImportToken = true;
    return next();
  }
  return adminAuth(req, res, next);
}

function duplicateOf(text) {
  const snippet = String(text || '').substring(0, 60).trim();
  if (!snippet) return Promise.resolve(null);
  return Question.findOne({ text: { $regex: T.escapeRegex(snippet), $options: 'i' } }).select('_id text subject sthan');
}

// ── Taxonomy ───────────────────────────────────────────────
router.get('/taxonomy', (req, res) => {
  res.json({
    success: true,
    taxonomy: TAXONOMY,
    tags: {
      types: T.TYPES, difficulty: T.DIFFICULTY, status: T.STATUS,
      use: T.USES, source: T.SOURCES, categories: T.CATEGORIES
    }
  });
});

// ── Stats ──────────────────────────────────────────────────
router.get('/stats/count', adminAuth, async (req, res) => {
  try {
    const total      = await Question.countDocuments();
    const byCategory = await Question.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]);
    const bySubject  = await Question.aggregate([
      { $group: { _id: '$subject', count: { $sum: 1 } } },
      { $sort:  { count: -1 } }
    ]);
    const byStatus = await Question.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
    const byType   = await Question.aggregate([{ $group: { _id: '$type', count: { $sum: 1 } } }]);
    res.json({ success: true, total, byCategory, bySubject, byStatus, byType });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Parse preview ──────────────────────────────────────────
router.post('/parse', adminAuth, (req, res) => {
  const raw = req.body.raw_text || req.body.text;
  if (!raw) return res.status(400).json({ error: 'No text provided' });
  const result = parseQuestions(raw);
  res.json({ success: true, ...result });
});

// ── Check duplicates before upload ────────────────────────
router.post('/check-duplicates', adminAuth, async (req, res) => {
  try {
    const { questions } = req.body; // array of { text }
    const duplicates = [];
    for (const q of questions || []) {
      const existing = await duplicateOf(q.text);
      if (existing) duplicates.push({ input: q.text.substring(0, 80), match: existing });
    }
    res.json({ success: true, duplicates, count: duplicates.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Upload (parse + duplicate check + save) ───────────────
// Form gives granth/sthana/adhyaya + default tags; tag lines inside a
// question block (Type:, Shloka:, Difficulty:, Source:) win over the form.
router.post('/upload', adminAuth, async (req, res) => {
  try {
    const { raw_text, category, subject, sthan, chapter, range_start, range_end, skip_duplicates } = req.body;
    if (!raw_text || !category || !subject) {
      return res.status(400).json({ error: 'raw_text, category, subject required' });
    }

    const tagged = T.tagsFromInput({
      difficulty: req.body.difficulty, status: req.body.status, use: req.body.use,
      source: req.body.source, source_detail: req.body.source_detail,
      adhyaya_no: req.body.adhyaya_no, adhyaya_name: req.body.adhyaya_name
    });
    if (tagged.errors.length) return res.status(400).json({ error: tagged.errors.join(', ') });
    const formTags = tagged.set;
    if (!formTags.adhyaya_no && chapter) formTags.adhyaya_no = T.parseAdhyayaNo(chapter);
    const chapterText = T.chapterLabel(formTags.adhyaya_no, formTags.adhyaya_name) || chapter || '';

    const { questions, errors } = parseQuestions(raw_text);
    if (questions.length === 0) {
      return res.status(400).json({ error: 'No valid questions parsed', errors });
    }

    const saved = [];
    const skipped = [];

    for (const q of questions) {
      const exists = await duplicateOf(q.text);
      if (exists && skip_duplicates) {
        skipped.push(q.text.substring(0, 60));
        continue;
      }

      const doc = new Question({
        ...formTags,
        ...q,
        category, subject,
        sthan:       T.normalizeSthan(T.findSubject(subject, category), sthan) || '',
        chapter:     chapterText,
        range_start: range_start ? Number(range_start) : null,
        range_end:   range_end   ? Number(range_end)   : null,
        is_duplicate: !!exists
      });
      await doc.save();
      saved.push(doc._id);
    }

    res.json({
      success: true,
      saved:   saved.length,
      skipped: skipped.length,
      errors,
      message: `${saved.length} saved, ${skipped.length} duplicates skipped`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Excel / CSV import ─────────────────────────────────────
// rows: [{ row_no, question, option_a..option_d, correct (0-3 or A-D), explanation,
//          type, category, granth, sthana, adhyaya_no, adhyaya_name, difficulty,
//          shloka_ref, source, source_detail, status, use, reference }]
// The frontend reads the sheet and sends rows in chunks (≤ 500).
// Auth: admin token, or x-import-token = env QB_IMPORT_TOKEN (rows then always saved as Draft).
function rowToQuestion(row) {
  const errors = [];
  const get = function(k) { return T.clean(row[k]); };

  const text = get('question');
  if (!text) errors.push('question khaali hai');
  const options = { A: get('option_a'), B: get('option_b'), C: get('option_c'), D: get('option_d') };
  ['A', 'B', 'C', 'D'].forEach(function(k) { if (!options[k]) errors.push('option_' + k.toLowerCase() + ' khaali hai'); });

  const correct = T.normalizeCorrect(row.correct);
  if (!correct) errors.push('correct "' + get('correct') + '" — 0/1/2/3 ya A/B/C/D likhein');

  const granth = get('granth') || get('subject');
  const found = T.findSubject(granth, T.normalizeCategory(row.category) || undefined);
  if (!granth) errors.push('granth khaali hai');
  else if (!found && !T.normalizeCategory(row.category)) errors.push('granth "' + granth + '" list mein nahi — category bhi likhein');

  const tags = T.tagsFromInput({
    type: row.type, difficulty: row.difficulty, status: row.status, use: row.use,
    source: row.source, source_detail: row.source_detail, shloka_ref: row.shloka_ref,
    adhyaya_no: row.adhyaya_no, adhyaya_name: row.adhyaya_name
  });
  errors.push.apply(errors, tags.errors);
  if (errors.length) return { errors };

  const subject  = found ? found.subject : granth;
  const category = found ? found.category : T.normalizeCategory(row.category);
  const doc = Object.assign({
    text, options, correct_answer: correct,
    explanation: get('explanation'),
    reference: get('reference'),
    category, subject,
    sthan: T.normalizeSthan(found, get('sthana') || get('sthan'))
  }, tags.set);
  if (!doc.type) doc.type = detectQuestionType(text);
  doc.chapter = T.chapterLabel(doc.adhyaya_no, doc.adhyaya_name);
  return { doc, errors: [] };
}

router.post('/import', importAuth, async (req, res) => {
  try {
    const rows = req.body.rows;
    const dryRun = !!req.body.dry_run;
    const skipDuplicates = req.body.skip_duplicates !== false;
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: 'rows required' });
    if (rows.length > 1000) return res.status(400).json({ error: 'Ek baar mein max 1000 rows bhejein' });

    const errors = [];
    const skipped = [];
    const docs = [];
    const typeCount = {};
    const seen = {};   // duplicates inside this same sheet
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const rowNo = row.row_no || (i + 2);
      const out = rowToQuestion(req.viaImportToken ? Object.assign({}, row, { status: 'draft' }) : row);
      if (out.errors.length) { errors.push({ row: rowNo, error: out.errors.join('; ') }); continue; }
      const snippet = out.doc.text.substring(0, 60).trim().toLowerCase();
      const dup = seen[snippet] ? true : await duplicateOf(out.doc.text);
      if (dup && skipDuplicates) { skipped.push({ row: rowNo, text: out.doc.text.substring(0, 60) }); continue; }
      seen[snippet] = true;
      out.doc.is_duplicate = !!dup;
      const candidate = new Question(out.doc);
      const invalid = candidate.validateSync();
      if (invalid) { errors.push({ row: rowNo, error: invalid.message }); continue; }
      typeCount[candidate.type] = (typeCount[candidate.type] || 0) + 1;
      docs.push(candidate);
    }

    let saved = 0;
    if (!dryRun && docs.length) {
      const inserted = await Question.insertMany(docs);
      saved = inserted.length;
    }
    res.json({
      success: true, dry_run: dryRun,
      valid: docs.length, saved, skipped: skipped.length, skipped_rows: skipped,
      errors, by_type: typeCount
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Get all (with filters + search) ───────────────────────
router.get('/', adminAuth, async (req, res) => {
  try {
    const page  = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const filter = T.buildFilter(req.query);

    const sort = req.query.sort === 'adhyaya'
      ? { subject: 1, sthan: 1, adhyaya_no: 1, created_at: 1 }
      : { created_at: -1 };
    const total     = await Question.countDocuments(filter);
    const questions = await Question.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .select('-used_in_tests');

    res.json({ success: true, questions, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── IDs matching a filter (for "select all in filter") ────
router.get('/ids', adminAuth, async (req, res) => {
  try {
    const filter = T.buildFilter(req.query);
    const docs = await Question.find(filter).select('_id').limit(10000).lean();
    res.json({ success: true, ids: docs.map(function(d) { return d._id; }), capped: docs.length === 10000 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Auto-pick for test builder ─────────────────────────────
// body: { subject, sthan?, adhyaya_from?, adhyaya_to?, difficulty?, status? ('verified' default, 'any'),
//         counts: { mcq, statement, assertion_reason, match_following }, exclude_ids?, unused_in_tests? }
router.post('/pick', adminAuth, async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.subject) return res.status(400).json({ error: 'Granth (subject) select karein' });
    const base = T.buildFilter({
      category: b.category, subject: b.subject, sthan: b.sthan,
      adhyaya_from: b.adhyaya_from, adhyaya_to: b.adhyaya_to,
      difficulty: b.difficulty, use: 'test',
      status: b.status === 'any' ? '' : (b.status || 'verified'),
      unused_in_tests: b.unused_in_tests
    });
    const exclude = (b.exclude_ids || []).filter(function(id) { return mongoose.isValidObjectId(id); })
      .map(function(id) { return new mongoose.Types.ObjectId(String(id)); });

    const counts = b.counts || {};
    const questions = [];
    const shortfall = {};
    const available = {};
    for (const type of T.TYPES) {
      const want = Math.max(0, Math.round(Number(counts[type]) || 0));
      const match = Object.assign({}, base, { type: type });
      if (exclude.length) match._id = { $nin: exclude };
      available[type] = await Question.countDocuments(match);
      if (!want) continue;
      // $sample can repeat a document in rare cases — de-duplicate and top up
      const picked = [];
      const seenIds = {};
      for (let attempt = 0; attempt < 4 && picked.length < want && picked.length < available[type]; attempt++) {
        const taken = exclude.concat(picked.map(function(q) { return q._id; }));
        const batch = await Question.aggregate([
          { $match: Object.assign({}, match, taken.length ? { _id: { $nin: taken } } : {}) },
          { $sample: { size: want - picked.length } },
          { $project: { used_in_tests: 0 } }
        ]);
        batch.forEach(function(q) {
          const k = String(q._id);
          if (!seenIds[k] && picked.length < want) { seenIds[k] = true; picked.push(q); }
        });
      }
      picked.forEach(function(q) { questions.push(q); });
      if (picked.length < want) shortfall[type] = want - picked.length;
    }
    // Keep a readable order: adhyaya-wise
    questions.sort(function(a, b) {
      return (a.adhyaya_no || 0) - (b.adhyaya_no || 0);
    });
    res.json({ success: true, questions, shortfall, available });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Bulk edit tags ─────────────────────────────────────────
// body: { ids: [...], set: { status, use, difficulty, type, source, source_detail,
//                             subject, category, sthan, adhyaya_no, adhyaya_name } }
router.post('/bulk-update', adminAuth, async (req, res) => {
  try {
    const ids = (req.body.ids || []).filter(function(id) { return mongoose.isValidObjectId(id); });
    const input = req.body.set || {};
    if (ids.length === 0) return res.status(400).json({ error: 'No IDs provided' });

    const tagged = T.tagsFromInput(input);
    if (tagged.errors.length) return res.status(400).json({ error: tagged.errors.join(', ') });
    const set = tagged.set;

    if (input.subject !== undefined && T.clean(input.subject)) {
      const found = T.findSubject(input.subject, input.category || undefined);
      if (!found) return res.status(400).json({ error: 'Granth "' + input.subject + '" list mein nahi' });
      set.subject = found.subject;
      set.category = found.category;
      if (input.sthan !== undefined) set.sthan = T.normalizeSthan(found, input.sthan);
    } else if (input.sthan !== undefined && T.clean(input.sthan)) {
      set.sthan = T.clean(input.sthan);
    }
    if (Object.keys(set).length === 0) return res.status(400).json({ error: 'Kuch change select karein' });
    set.updated_at = new Date();

    const touchesChapter = set.adhyaya_no !== undefined || set.adhyaya_name !== undefined;
    let modified = 0;
    if (!touchesChapter) {
      const r = await Question.updateMany({ _id: { $in: ids } }, { $set: set }, { runValidators: true });
      modified = r.modifiedCount;
    } else {
      const docs = await Question.find({ _id: { $in: ids } }).select('_id adhyaya_no adhyaya_name');
      for (const d of docs) {
        const no   = set.adhyaya_no   !== undefined ? set.adhyaya_no   : d.adhyaya_no;
        const name = set.adhyaya_name !== undefined ? set.adhyaya_name : d.adhyaya_name;
        const r = await Question.updateOne({ _id: d._id }, { $set: Object.assign({}, set, { chapter: T.chapterLabel(no, name) }) }, { runValidators: true });
        modified += r.modifiedCount;
      }
    }
    res.json({ success: true, matched: ids.length, modified });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Get by IDs ─────────────────────────────────────────────
router.post('/by-ids', adminAuth, async (req, res) => {
  try {
    const { ids } = req.body;
    const questions = await Question.find({ _id: { $in: ids || [] } });
    // keep the order the caller asked for
    const byId = {};
    questions.forEach(function(q) { byId[String(q._id)] = q; });
    const ordered = (ids || []).map(function(id) { return byId[String(id)]; }).filter(Boolean);
    res.json({ success: true, questions: ordered });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Bulk delete ────────────────────────────────────────────
router.post('/bulk-delete', adminAuth, async (req, res) => {
  try {
    const { ids } = req.body;
    if (!ids || ids.length === 0) return res.status(400).json({ error: 'No IDs provided' });
    const result = await Question.deleteMany({ _id: { $in: ids } });
    res.json({ success: true, deleted: result.deletedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Get single question ────────────────────────────────────
router.get('/:id', adminAuth, async (req, res) => {
  try {
    const q = await Question.findById(req.params.id);
    if (!q) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true, question: q });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Edit question ──────────────────────────────────────────
router.put('/:id', adminAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const update = {};
    ['text', 'options', 'correct_answer', 'explanation', 'reference', 'category', 'subject', 'sthan'].forEach(function(k) {
      if (b[k] !== undefined) update[k] = b[k];
    });
    if (b.type !== undefined) {
      const t = T.normalizeType(b.type);
      if (!t) return res.status(400).json({ error: 'Type samajh nahi aaya' });
      update.type = t;
    }
    if (b.range_start !== undefined) update.range_start = b.range_start ? Number(b.range_start) : null;
    if (b.range_end   !== undefined) update.range_end   = b.range_end   ? Number(b.range_end)   : null;

    const tagged = T.tagsFromInput({
      difficulty: b.difficulty, status: b.status, use: b.use, source: b.source,
      source_detail: b.source_detail, shloka_ref: b.shloka_ref,
      adhyaya_no: b.adhyaya_no, adhyaya_name: b.adhyaya_name
    });
    if (tagged.errors.length) return res.status(400).json({ error: tagged.errors.join(', ') });
    Object.assign(update, tagged.set);

    const current = await Question.findById(req.params.id).select('adhyaya_no adhyaya_name chapter');
    if (!current) return res.status(404).json({ error: 'Question not found' });
    if (update.adhyaya_no !== undefined || update.adhyaya_name !== undefined) {
      const no   = update.adhyaya_no   !== undefined ? update.adhyaya_no   : current.adhyaya_no;
      const name = update.adhyaya_name !== undefined ? update.adhyaya_name : current.adhyaya_name;
      update.chapter = T.chapterLabel(no, name);
    } else if (b.chapter !== undefined) {
      update.chapter = b.chapter;
      update.adhyaya_no = T.parseAdhyayaNo(b.chapter);
    }
    update.updated_at = new Date();

    const updated = await Question.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    res.json({ success: true, question: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Delete single ──────────────────────────────────────────
router.delete('/:id', adminAuth, async (req, res) => {
  try {
    await Question.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
