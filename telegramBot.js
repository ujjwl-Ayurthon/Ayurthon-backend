let bot = null;

try {
  if (process.env.TELEGRAM_TOKEN) {
    const TelegramBot = require('node-telegram-bot-api');
    bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: false });
    console.log('✅ Telegram Bot initialized');
  }
} catch (err) {
  console.error('❌ Telegram Bot error:', err.message);
}

// Build channels array from env variables
function getChannels() {
  const channels = [];
  let i = 1;
  while (process.env[`TELEGRAM_CHANNEL_${i}`]) {
    const rawId = process.env[`TELEGRAM_CHANNEL_${i}`].trim();
    // Keep only digits and leading minus sign
    const numericId = rawId.replace(/[^0-9-]/g, '');
    channels.push({
      id:   numericId,
      name: process.env[`TELEGRAM_CHANNEL_${i}_NAME`]?.trim() || `Channel ${i}`
    });
    i++;
  }
  // Fallback to old single variable
  if (channels.length === 0 && process.env.TELEGRAM_CHANNEL_ID) {
    channels.push({
      id:   process.env.TELEGRAM_CHANNEL_ID.replace(/[^0-9-]/g, ''),
      name: 'Main Channel'
    });
  }
  return channels;
}

// Resolve channel — accept id or name, return numeric id
function resolveChannelId(channelIdOrName) {
  const channels = getChannels();
  if (!channelIdOrName) return channels[0]?.id || null;

  // Try exact id match first
  const byId = channels.find(c => c.id === String(channelIdOrName).trim());
  if (byId) return byId.id;

  // Try name match (case-insensitive)
  const byName = channels.find(
    c => c.name.toLowerCase() === String(channelIdOrName).trim().toLowerCase()
  );
  if (byName) return byName.id;

  // Try partial name match
  const partial = channels.find(
    c => c.name.toLowerCase().includes(String(channelIdOrName).trim().toLowerCase())
  );
  if (partial) return partial.id;

  // Fallback to first channel
  return channels[0]?.id || null;
}

// Send test notification using HTML parse_mode (safe for Sanskrit/special chars)
async function sendTestToChannel(test, testLink, channelIdOrName, customMessage) {
  if (!bot) throw new Error('Bot not initialized');

  const targetId = resolveChannelId(channelIdOrName);
  if (!targetId) throw new Error('No valid channel ID found. Check TELEGRAM_CHANNEL_1 env variable.');

  console.log(`📤 Sending to channel: ${targetId}`);

  const typeEmoji = { daily: '📅', diagnostic: '🩺', weekly: '📆', grand: '🏆' };
  const typeLabel = { daily: 'Daily CBT', diagnostic: 'Diagnostic Test', weekly: 'Weekly CBT', grand: 'Grand Test' };

  const negMarksLine = (test.negative_marks && Number(test.negative_marks) > 0)
    ? `\n➖ <b>Negative Marking:</b> ${test.negative_marks}`
    : '\n✅ <b>No Negative Marking</b>';

  // Use custom message if admin edited it, otherwise use default
  const messageText = customMessage || `${typeEmoji[test.type] || '📝'} <b>Samhita Shots — ${typeLabel[test.type] || 'Test'}</b>

📚 <b>${test.title}</b>
━━━━━━━━━━━━━━━━
❓ <b>Questions:</b> ${test.questions?.length || test.total_marks}
⏱ <b>Duration:</b> ${test.duration_minutes} Minutes
🏆 <b>Total Marks:</b> ${test.total_marks}${negMarksLine}
━━━━━━━━━━━━━━━━
📊 Result &amp; Leaderboard turant milega!

<i>सभी को शुभकामनाएं! 🌿</i>`;

  await bot.sendMessage(targetId, messageText, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[
        { text: '🚀 Launch CBT Test — अभी Attempt करें', url: testLink }
      ]]
    },
    disable_web_page_preview: true
  });

  console.log(`✅ Message sent to ${targetId}`);
}

function getChannelList() {
  return getChannels();
}

// Strict lookup for the daily quiz: no silent fallback to another channel
function findChannelStrict(channelIdOrName) {
  const v = String(channelIdOrName || '').trim();
  if (!v) return null;
  const channels = getChannels();
  const hit = channels.find(c => c.id === v || c.name.toLowerCase() === v.toLowerCase());
  return hit ? hit.id : null;
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function cut(s, max) {
  s = String(s || '').replace(/\s+\n/g, '\n').trim();
  return s.length <= max ? s : s.slice(0, max - 1).trim() + '…';
}

// Telegram quiz poll limits: question ≤ 300, each option ≤ 100, explanation ≤ 200 chars (≤ 2 line breaks)
const POLL_Q_MAX = 300, POLL_OPT_MAX = 100, POLL_EXPL_MAX = 200;
const LETTERS = ['A', 'B', 'C', 'D'];
const TYPE_LABEL = {
  mcq: 'एक उत्तर', statement: 'कथन आधारित',
  assertion_reason: 'अभिकथन–तर्क', match_following: 'सुमेलित करें'
};

// Build what will be sent for one question. If the question or any option is too long
// for a poll (statement / match questions usually are), the full question goes first as
// an HTML message and the poll carries only short options.
function buildQuizPoll(q, index, total) {
  const tag = '[' + (index + 1) + '/' + total + '] ';
  const opts = LETTERS.map(k => String((q.options && q.options[k]) || '').trim());
  const text = String(q.text || '').trim();
  const optsFit = opts.every(o => o.length > 0 && o.length <= POLL_OPT_MAX);
  const textFits = (tag + text).length <= POLL_Q_MAX;

  let preMessage = null;
  let question = tag + text;
  let options = opts;
  if (!textFits || !optsFit) {
    const meta = [q.subject, q.sthan, q.adhyaya_no ? 'अध्याय ' + q.adhyaya_no : ''].filter(Boolean).join(' · ');
    preMessage =
      '<b>प्रश्न ' + (index + 1) + '/' + total + '</b>' + (TYPE_LABEL[q.type] ? ' · <i>' + TYPE_LABEL[q.type] + '</i>' : '') + '\n' +
      (meta ? '<i>' + escapeHtml(meta) + '</i>\n' : '') + '\n' +
      escapeHtml(text) + '\n\n' +
      LETTERS.map((k, i) => '<b>' + k + '.</b> ' + escapeHtml(opts[i])).join('\n');
    question = tag + 'ऊपर दिए प्रश्न का सही उत्तर चुनें 👆';
    options = optsFit ? opts : LETTERS.map((k, i) => cut(k + '. ' + opts[i], POLL_OPT_MAX));
  }

  const explParts = [];
  if (q.explanation) explParts.push(String(q.explanation).replace(/\n+/g, ' '));
  if (q.shloka_ref) explParts.push('📖 ' + q.shloka_ref);
  const explanation = cut(explParts.join(' '), POLL_EXPL_MAX);

  return {
    question_id: String(q._id),
    pre_message: preMessage,
    question: cut(question, POLL_Q_MAX),
    options,
    correct_option_id: LETTERS.indexOf(q.correct_answer),
    explanation
  };
}

async function sendQuizPoll(chatId, payload) {
  if (!bot) throw new Error('Bot not initialized');
  if (payload.pre_message) {
    await bot.sendMessage(chatId, payload.pre_message, { parse_mode: 'HTML', disable_web_page_preview: true });
  }
  const extra = {
    type: 'quiz',
    is_anonymous: true,
    correct_option_id: payload.correct_option_id
  };
  if (payload.explanation) extra.explanation = payload.explanation;
  return bot.sendPoll(chatId, payload.question, payload.options.map(o => ({ text: o })), extra);
}

async function sendHtml(chatId, html) {
  if (!bot) throw new Error('Bot not initialized');
  return bot.sendMessage(chatId, html, { parse_mode: 'HTML', disable_web_page_preview: true });
}

// Tests only: swap in a fake bot
function _setBotForTests(fake) { bot = fake; }
function hasBot() { return !!bot; }

async function sendMessage(chatId, message) {
  if (!bot) return;
  try {
    await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
  } catch (err) {
    console.error('sendMessage error:', err.message);
  }
}

module.exports = {
  bot, sendTestToChannel, sendMessage, getChannelList, resolveChannelId, findChannelStrict,
  buildQuizPoll, sendQuizPoll, sendHtml, escapeHtml, hasBot, _setBotForTests
};
