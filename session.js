// session.js — signed student session tokens (Samhita Shots)
// Format: v2.<base64url(JSON payload)>.<base64url(HMAC-SHA256)>
// Payload: { sid: studentId, iat: issuedAtMs, exp: expiresAtMs }
// Old unsigned base64 tokens ("id|username|time") are NOT accepted any more:
// they could be forged, so every student logs in once more after this change.
var crypto = require('crypto');

var TOKEN_DAYS = 30;
var warned = false;

function getSecret() {
  var s = (process.env.SESSION_SECRET || '').toString().trim();
  if (s.length >= 32) return s;
  // Fallback so the app keeps working if SESSION_SECRET is missing or short.
  // Still signed, but tied to ADMIN_PASSWORD — set SESSION_SECRET on Render.
  if (!warned) {
    console.warn('SESSION_SECRET missing or shorter than 32 chars — using fallback key. Set SESSION_SECRET.');
    warned = true;
  }
  return crypto.createHash('sha256')
    .update('samhita-shots-session|' + (process.env.ADMIN_PASSWORD || '') + '|' + s)
    .digest('hex');
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromB64url(str) {
  var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function sign(data) {
  return b64url(crypto.createHmac('sha256', getSecret()).update(data).digest());
}

function signToken(studentId) {
  var now = Date.now();
  var payload = { sid: String(studentId), iat: now, exp: now + TOKEN_DAYS * 24 * 60 * 60 * 1000 };
  var body = 'v2.' + b64url(JSON.stringify(payload));
  return body + '.' + sign(body);
}

// Returns { id } or null
function verifySessionToken(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    var parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'v2') return null;
    var body = parts[0] + '.' + parts[1];
    var expected = Buffer.from(sign(body));
    var given    = Buffer.from(parts[2]);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    var payload = JSON.parse(fromB64url(parts[1]).toString('utf8'));
    if (!payload || !payload.sid || !payload.exp) return null;
    if (Date.now() > Number(payload.exp)) return null;
    if (!/^[a-fA-F0-9]{24}$/.test(payload.sid)) return null;
    return { id: payload.sid };
  } catch (e) {
    return null;
  }
}

module.exports = { signToken: signToken, verifySessionToken: verifySessionToken };
