/**
 * Samhita Shots — Daily Telegram quiz from the question bank
 *
 *   GET  /api/daily-quiz/stats                  → how many questions are ready, per granth
 *   GET  /api/daily-quiz/preview?count=5        → pick questions (nothing sent, nothing stamped)
 *   POST /api/daily-quiz/send                   → send as Telegram quiz polls and stamp last_used_at
 *        body: { count?, cooldown_days?, subjects?, question_ids?, chat_id?, channel?, header? }
 *
 * Only Verified questions with use Daily or Both are picked. A question is not picked
 * again until cooldown_days (default 30) have passed. Granths are rotated: the granth
 * used longest ago goes first, one question per granth in turn.
 *
 * Auth: x-admin-token (admin password) or x-cron-key (env DAILY_QUIZ_KEY) for a scheduler.
 * Target chat: chat_id (e.g. a private test group) → channel (name/id from TELEGRAM_CHANNEL_n)
 *              → env TELEGRAM_DAILY_CHANNEL → first configured channel.
 */
const express  = require('express');
const mongoose = require('mongoose');
const router   = express.Router();
const Question = require('./Question');
const tg       = require('./telegramBot');

function auth(req, res, next) {
  const token = req.headers['x-admin-token'] || req.headers['authorization']?.replace('Bearer ', '');
  if (token && token === process.env.ADMIN_PASSWORD) return next();
  const cronKey = req.headers['x-cron-key'];
  if (process.env.DAILY_QUIZ_KEY && cronKey && cronKey === process.env.DAILY_QUIZ_KEY) return next();
  return res.status(401).json({ error: 'Unauthorized' });
}

const DEFAULT_COUNT = 5;
const DEFAULT_COOLDOWN = 30;

function eligibleFilter(cooldownDays, subjects, excludeIds) {
  const cutoff = new Date(Date.now() - cooldownDays * 24 * 60 * 60 * 1000);
  const filter = {
    status: 'verified',
    use: { $in: ['daily', 'both'] },
    $or: [{ last_used_at: null }, { last_used_at: { $exists: false } }, { last_used_at: { $lt: cutoff } }]
  };
  if (subjects && subjects.length) filter.subject = { $in: subjects };
  if (excludeIds && excludeIds.length) filter._id = { $nin: excludeIds };
  return filter;
}

function toIds(list) {
  return (list || []).filter(function(id) { return mongoose.isValidObjectId(id); })
    .map(function(id) { return new mongoose.Types.ObjectId(String(id)); });
}

function parseSubjects(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map(String).map(function(s) { return s.trim(); }).filter(Boolean);
  return String(v).split(',').map(function(s) { return s.trim(); }).filter(Boolean);
}

// Round-robin across granths, least recently used granth first
async function pickDaily(opts) {
  const count = Math.min(20, Math.max(1, Math.round(Number(opts.count) || DEFAULT_COUNT)));
  const cooldown = Math.max(0, Number(opts.cooldown_days === undefined ? DEFAULT_COOLDOWN : opts.cooldown_days));
  const subjects = parseSubjects(opts.subjects);

  const base = eligibleFilter(cooldown, subjects, []);
  const perSubject = await Question.aggregate([
    { $match: base },
    { $group: { _id: '$subject', count: { $sum: 1 } } }
  ]);
  if (perSubject.length === 0) return { questions: [], count, cooldown, available: 0 };

  const lastUsed = await Question.aggregate([
    { $match: { status: 'verified', use: { $in: ['daily', 'both'] }, last_used_at: { $ne: null } } },
    { $group: { _id: '$subject', last: { $max: '$last_used_at' } } }
  ]);
  const lastBySubject = {};
  lastUsed.forEach(function(r) { lastBySubject[r._id] = new Date(r.last).getTime(); });

  const order = perSubject.map(function(r) {
    return { subject: r._id, left: r.count, last: lastBySubject[r._id] || 0, tie: Math.random() };
  }).sort(function(a, b) { return (a.last - b.last) || (a.tie - b.tie); });

  const picked = [];
  const pickedIds = [];
  let guard = 0;
  while (picked.length < count && order.some(function(s) { return s.left > 0; }) && guard < 500) {
    guard++;
    for (const s of order) {
      if (picked.length >= count) break;
      if (s.left <= 0) continue;
      const match = eligibleFilter(cooldown, [s.subject], pickedIds);
      // Never-used questions first, then the oldest used
      const fresh = await Question.aggregate([
        { $match: Object.assign({}, match, { $or: [{ last_used_at: null }, { last_used_at: { $exists: false } }] }) },
        { $sample: { size: 1 } },
        { $project: { used_in_tests: 0 } }
      ]);
      let q = fresh[0];
      if (!q) {
        const old = await Question.find(match).sort({ last_used_at: 1 }).limit(1).select('-used_in_tests').lean();
        q = old[0];
      }
      if (!q) { s.left = 0; continue; }
      picked.push(q);
      pickedIds.push(q._id);
      s.left--;
    }
  }
  const available = perSubject.reduce(function(sum, r) { return sum + r.count; }, 0);
  return { questions: picked, count, cooldown, available };
}

function resolveTarget(body) {
  if (body.chat_id) return { chat_id: String(body.chat_id).trim(), how: 'chat_id' };
  if (body.channel) {
    const id = tg.findChannelStrict(body.channel);
    if (!id) return { error: 'Channel "' + body.channel + '" env list mein nahi mila' };
    return { chat_id: id, how: 'channel' };
  }
  if (process.env.TELEGRAM_DAILY_CHANNEL) {
    const env = process.env.TELEGRAM_DAILY_CHANNEL.trim();
    return { chat_id: tg.findChannelStrict(env) || env, how: 'TELEGRAM_DAILY_CHANNEL' };
  }
  const channels = tg.getChannelList();
  if (channels.length) return { chat_id: channels[0].id, how: 'first channel' };
  return { error: 'Koi Telegram channel set nahi hai (TELEGRAM_DAILY_CHANNEL ya TELEGRAM_CHANNEL_1)' };
}

function headerHtml(n) {
  const d = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  return '🌿 <b>Samhita Shots — Daily Quiz</b>\n' + d + ' · ' + n + ' प्रश्न\n\n<i>उत्तर चुनें, फिर व्याख्या देखें।</i>';
}

// ── Stats ──────────────────────────────────────────────────
router.get('/stats', auth, async (req, res) => {
  try {
    const cooldown = Number(req.query.cooldown_days === undefined ? DEFAULT_COOLDOWN : req.query.cooldown_days);
    const verifiedDaily = { status: 'verified', use: { $in: ['daily', 'both'] } };
    const total = await Question.countDocuments(verifiedDaily);
    const ready = await Question.aggregate([
      { $match: eligibleFilter(cooldown, [], []) },
      { $group: { _id: '$subject', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);
    const lastSent = await Question.find({ last_used_at: { $ne: null } }).sort({ last_used_at: -1 }).limit(1).select('last_used_at').lean();
    res.json({
      success: true, cooldown_days: cooldown, verified_daily: total,
      ready: ready.reduce(function(s, r) { return s + r.count; }, 0), by_subject: ready,
      last_sent_at: lastSent[0] ? lastSent[0].last_used_at : null,
      bot_ready: tg.hasBot(), channels: tg.getChannelList().map(function(c) { return c.name; }),
      daily_channel_set: !!process.env.TELEGRAM_DAILY_CHANNEL
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Preview (nothing sent) ─────────────────────────────────
router.get('/preview', auth, async (req, res) => {
  try {
    const out = await pickDaily(req.query);
    const polls = out.questions.map(function(q, i) { return tg.buildQuizPoll(q, i, out.questions.length); });
    res.json({ success: true, questions: out.questions, polls, available: out.available, cooldown_days: out.cooldown });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Send ───────────────────────────────────────────────────
router.post('/send', auth, async (req, res) => {
  try {
    const body = req.body || {};
    const target = resolveTarget(body);
    if (target.error) return res.status(400).json({ error: target.error });
    if (!tg.hasBot()) return res.status(400).json({ error: 'Telegram bot set nahi hai (TELEGRAM_TOKEN)' });

    let questions;
    if (Array.isArray(body.question_ids) && body.question_ids.length) {
      // Send exactly what the admin previewed — still only verified, daily-eligible ones
      const ids = toIds(body.question_ids);
      const docs = await Question.find({ _id: { $in: ids }, status: 'verified', use: { $in: ['daily', 'both'] } })
        .select('-used_in_tests').lean();
      const byId = {};
      docs.forEach(function(d) { byId[String(d._id)] = d; });
      questions = ids.map(function(id) { return byId[String(id)]; }).filter(Boolean);
    } else {
      questions = (await pickDaily(body)).questions;
    }
    if (questions.length === 0) return res.status(400).json({ error: 'Koi Verified daily question bacha nahi (cooldown ke andar sab use ho chuke)' });

    const sent = [];
    const failed = [];
    if (body.header !== false) {
      try { await tg.sendHtml(target.chat_id, headerHtml(questions.length)); }
      catch (e) { return res.status(502).json({ error: 'Telegram: ' + e.message, chat: target.how }); }
    }
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      try {
        await tg.sendQuizPoll(target.chat_id, tg.buildQuizPoll(q, i, questions.length));
        await Question.updateOne({ _id: q._id }, { $set: { last_used_at: new Date() }, $inc: { daily_used_count: 1 } });
        sent.push(String(q._id));
      } catch (e) {
        failed.push({ question_id: String(q._id), error: e.message });
      }
    }
    res.json({ success: failed.length === 0, sent: sent.length, failed, chat: target.how });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.pickDaily = pickDaily;
