// googleAuth.js — verify "Sign in with Google" ID tokens without extra packages.
// Checks: RS256 signature against Google's public keys, issuer, audience
// (GOOGLE_CLIENT_ID), expiry, and that the email is verified.
var crypto = require('crypto');

var CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
var ISSUERS   = ['accounts.google.com', 'https://accounts.google.com'];
var SKEW_SEC  = 300;

var cache = { keys: null, until: 0 };
var fetchImpl = null; // tests can replace

function setFetch(fn) { fetchImpl = fn; cache = { keys: null, until: 0 }; }

function getClientIds() {
  return (process.env.GOOGLE_CLIENT_ID || '').split(',')
    .map(function(s) { return s.trim(); })
    .filter(function(s) { return s.length > 0; });
}

function fromB64url(str) {
  var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

async function loadKeys(force) {
  if (!force && cache.keys && Date.now() < cache.until) return cache.keys;
  var f = fetchImpl || fetch;
  var res = await f(CERTS_URL);
  if (!res.ok) throw new Error('Google keys fetch failed (' + res.status + ')');
  var data = await res.json();
  var maxAge = 3600;
  try {
    var cc = res.headers && res.headers.get ? (res.headers.get('cache-control') || '') : '';
    var m = /max-age=(\d+)/.exec(cc);
    if (m) maxAge = parseInt(m[1], 10);
  } catch (e) {}
  var keys = {};
  (data.keys || []).forEach(function(jwk) { if (jwk.kid) keys[jwk.kid] = jwk; });
  cache = { keys: keys, until: Date.now() + Math.max(60, maxAge) * 1000 };
  return keys;
}

function fail(msg) { var e = new Error(msg); e.googleAuth = true; return e; }

// Returns { sub, email, email_verified, name, picture }
async function verifyGoogleIdToken(idToken) {
  var clientIds = getClientIds();
  if (!clientIds.length) throw fail('Google login abhi set nahi hua hai');
  if (!idToken || typeof idToken !== 'string') throw fail('Google token missing');

  var parts = idToken.split('.');
  if (parts.length !== 3) throw fail('Google token sahi format mein nahi hai');

  var header, payload;
  try {
    header  = JSON.parse(fromB64url(parts[0]).toString('utf8'));
    payload = JSON.parse(fromB64url(parts[1]).toString('utf8'));
  } catch (e) { throw fail('Google token padha nahi ja saka'); }

  if (header.alg !== 'RS256' || !header.kid) throw fail('Google token ka algorithm galat hai');

  var keys = await loadKeys(false);
  var jwk = keys[header.kid];
  if (!jwk) { keys = await loadKeys(true); jwk = keys[header.kid]; }
  if (!jwk) throw fail('Google key nahi mili');

  var pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  var ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), pub, fromB64url(parts[2]));
  if (!ok) throw fail('Google token verify nahi hua');

  if (ISSUERS.indexOf(payload.iss) === -1) throw fail('Google token ka issuer galat hai');
  var aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  var audOk = aud.some(function(a) { return clientIds.indexOf(a) !== -1; });
  if (!audOk) throw fail('Google token is app ke liye nahi hai');
  var now = Math.floor(Date.now() / 1000);
  if (!payload.exp || now > Number(payload.exp) + SKEW_SEC) throw fail('Google login expire ho gaya, dobara try karein');
  if (payload.iat && Number(payload.iat) > now + SKEW_SEC) throw fail('Google token ka time galat hai');
  if (!payload.sub) throw fail('Google account id missing');
  var verified = payload.email_verified === true || payload.email_verified === 'true';
  if (!payload.email || !verified) throw fail('Google email verified nahi hai');

  return {
    sub:     String(payload.sub),
    email:   String(payload.email).toLowerCase(),
    name:    payload.name || payload.given_name || '',
    picture: payload.picture || ''
  };
}

module.exports = { verifyGoogleIdToken: verifyGoogleIdToken, getClientIds: getClientIds, setFetch: setFetch };
