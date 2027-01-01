const express  = require('express');
const router   = express.Router();
const Student  = require('./Student');
const crypto   = require('crypto');
const { signToken, verifySessionToken } = require('./session');
const { verifyGoogleIdToken, getClientIds } = require('./googleAuth');

// Password hashing is unchanged in this step (separate fix planned)
function hashPassword(password) {
  return crypto.createHash('sha256')
    .update(password + process.env.ADMIN_PASSWORD)
    .digest('hex');
}

function generateToken(student) {
  return signToken(student._id);
}

// Returns { id } or null. Only signed (v2) tokens are accepted.
function verifyToken(token) {
  return verifySessionToken(token);
}

var AVATAR_COLORS = ['#E8750A','#2D6A4F','#1565C0','#6A1B9A','#C62828','#00695C'];
function randomColor() { return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]; }

var TG_RE = /^[a-zA-Z0-9_]{4,32}$/;
function cleanTelegram(v) { return (v || '').toString().toLowerCase().replace('@', '').trim(); }

// What the app is allowed to see about a student (never hashes or Google ids)
function publicStudent(s) {
  return {
    _id:               s._id,
    name:              s.name,
    telegram_username: s.telegram_username || '',
    email:             s.email || '',
    auth_provider:     s.auth_provider || 'password',
    google_linked:     !!s.google_sub,
    has_password:      !!s.password_hash,
    phone:             s.phone || '',
    college:           s.college || '',
    graduation_year:   s.graduation_year || '',
    avatar_color:      s.avatar_color,
    streak:            s.streak,
    badges:            s.badges,
    is_active:         s.is_active,
    joined_at:         s.joined_at
  };
}

// ── Student Auth Middleware ────────────────────────────────
function studentAuth(req, res, next) {
  const token = req.headers['x-student-token'];
  if (!token) return res.status(401).json({ error: 'Login required' });
  const decoded = verifyToken(token);
  if (!decoded) return res.status(401).json({ error: 'Session expired. Please login again.' });
  req.studentId = decoded.id;
  next();
}

function touchLogin(student) {
  student.last_login_at = new Date();
  return student.save().catch(function() {});
}

// ── Public config (Google client id is not a secret) ───────
router.get('/config', function(req, res) {
  var ids = getClientIds();
  res.json({ success: true, google_client_id: ids[0] || '' });
});

// ── Register ───────────────────────────────────────────────
router.post('/register', async (req, res) => {
  try {
    const { name, telegram_username, password, phone, college, graduation_year } = req.body;

    if (!name || !telegram_username || !password) {
      return res.status(400).json({ error: 'Name, username aur password required hai' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password kam se kam 6 characters ka hona chahiye' });
    }

    const cleanTg = cleanTelegram(telegram_username);
    if (!TG_RE.test(cleanTg)) {
      return res.status(400).json({ error: 'Valid Telegram username dein (4-32 characters, only letters/numbers/_)' });
    }

    const existing = await Student.findOne({ telegram_username: cleanTg });
    if (existing) {
      return res.status(400).json({ error: 'Yeh Telegram username already registered hai' });
    }

    const student = new Student({
      name:              name.trim(),
      telegram_username: cleanTg,
      password_hash:     hashPassword(password),
      auth_provider:     'password',
      phone:             phone             || '',
      college:           college           || '',
      graduation_year:   graduation_year   || '',
      avatar_color:      randomColor(),
      last_login_at:     new Date()
    });
    await student.save();

    res.json({ success: true, token: generateToken(student), student: publicStudent(student) });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Login (Telegram username + password) ───────────────────
router.post('/login', async (req, res) => {
  try {
    const { telegram_username, password } = req.body;
    if (!telegram_username || !password) {
      return res.status(400).json({ error: 'Username aur password required hai' });
    }

    const cleanTg = cleanTelegram(telegram_username);
    const student  = await Student.findOne({ telegram_username: cleanTg });

    if (!student) {
      return res.status(401).json({ error: 'Username nahi mila. Pehle register karein.' });
    }
    if (!student.password_hash) {
      return res.status(401).json({ error: 'Yeh account Google se bana hai. "Continue with Google" se login karein.' });
    }
    if (student.password_hash !== hashPassword(password)) {
      return res.status(401).json({ error: 'Galat password hai' });
    }
    if (!student.is_active) {
      return res.status(403).json({ error: 'Account inactive hai. Admin se contact karein.' });
    }

    await touchLogin(student);
    res.json({ success: true, token: generateToken(student), student: publicStudent(student) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Continue with Google (sign up or log in) ───────────────
// Finds the student by Google account id only. Never merges into an existing
// username account automatically — that is done by /google/link while logged in.
router.post('/google', async (req, res) => {
  try {
    var g;
    try { g = await verifyGoogleIdToken(req.body && req.body.credential); }
    catch (e) { return res.status(401).json({ error: e.googleAuth ? e.message : 'Google login verify nahi hua' }); }

    var student = await Student.findOne({ google_sub: g.sub });
    var isNew = false;
    if (!student) {
      var name = (g.name || '').trim() || g.email.split('@')[0];
      student = new Student({
        name:          name,
        email:         g.email,
        google_sub:    g.sub,
        auth_provider: 'google',
        avatar_color:  randomColor()
      });
      isNew = true;
    } else if (!student.is_active) {
      return res.status(403).json({ error: 'Account inactive hai. Admin se contact karein.' });
    }
    if (g.email && student.email !== g.email) student.email = g.email;
    student.last_login_at = new Date();
    await student.save();

    res.json({ success: true, is_new: isNew, token: generateToken(student), student: publicStudent(student) });
  } catch (err) {
    console.error('Google login error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Link Google to the logged-in account (explicit action) ─
router.post('/google/link', studentAuth, async (req, res) => {
  try {
    var g;
    try { g = await verifyGoogleIdToken(req.body && req.body.credential); }
    catch (e) { return res.status(401).json({ error: e.googleAuth ? e.message : 'Google verify nahi hua' }); }

    var student = await Student.findById(req.studentId);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (student.google_sub && student.google_sub !== g.sub) {
      return res.status(409).json({ error: 'Is account se pehle hi doosra Google account juda hai' });
    }
    var other = await Student.findOne({ google_sub: g.sub });
    if (other && String(other._id) !== String(student._id)) {
      return res.status(409).json({ error: 'Yeh Google account kisi aur Samhita Shots account se juda hai' });
    }
    student.google_sub = g.sub;
    student.email = g.email;
    await student.save();
    res.json({ success: true, student: publicStudent(student) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Get My Profile ─────────────────────────────────────────
router.get('/me', studentAuth, async (req, res) => {
  try {
    const student = await Student.findById(req.studentId);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (!student.is_active) return res.status(403).json({ error: 'Account inactive hai. Admin se contact karein.' });
    res.json({ success: true, student: publicStudent(student) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Update Profile ─────────────────────────────────────────
router.put('/profile', studentAuth, async (req, res) => {
  try {
    const { name, phone, college, graduation_year, telegram_username } = req.body;
    const student = await Student.findById(req.studentId);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    if (name)             student.name             = name.trim();
    if (phone)            student.phone            = phone;
    if (college)          student.college          = college;
    if (graduation_year)  student.graduation_year  = graduation_year;

    if (telegram_username !== undefined && telegram_username !== null && String(telegram_username).trim() !== '') {
      var cleanTg = cleanTelegram(telegram_username);
      if (cleanTg !== (student.telegram_username || '')) {
        if (!TG_RE.test(cleanTg)) {
          return res.status(400).json({ error: 'Valid Telegram username dein (4-32 characters, only letters/numbers/_)' });
        }
        var taken = await Student.findOne({ telegram_username: cleanTg });
        if (taken && String(taken._id) !== String(student._id)) {
          return res.status(400).json({ error: 'Yeh Telegram username kisi aur account par hai' });
        }
        student.telegram_username = cleanTg;
      }
    }

    await student.save();
    res.json({ success: true, student: publicStudent(student) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Change / Set Password ──────────────────────────────────
// Google accounts without a password can set one (no old password needed).
router.put('/change-password', studentAuth, async (req, res) => {
  try {
    const { old_password, new_password } = req.body;
    const student = await Student.findById(req.studentId);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    if (student.password_hash && student.password_hash !== hashPassword(old_password || '')) {
      return res.status(401).json({ error: 'Purana password galat hai' });
    }
    if (!new_password || new_password.length < 6) {
      return res.status(400).json({ error: 'Naya password kam se kam 6 characters ka hona chahiye' });
    }

    student.password_hash = hashPassword(new_password);
    await student.save();
    res.json({ success: true, message: 'Password change ho gaya!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, studentAuth, verifyToken, publicStudent };
