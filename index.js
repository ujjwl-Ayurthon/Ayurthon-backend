const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const app = express();

app.set('trust proxy', 1);

app.use(cors({
  origin: function(origin, callback) {
    if (!origin) return callback(null, true);
    if (origin.endsWith('.vercel.app')) return callback(null, true);
    var allowed = [process.env.FRONTEND_URL, 'http://localhost:5173', 'http://localhost:3000'];
    if (allowed.indexOf(origin) !== -1) return callback(null, true);
    return callback(null, true);
  },
  credentials: true,
}));

app.use(express.json({ limit: '10mb' }));

var limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  validate: false,
});
app.use(limiter);

mongoose.connect(process.env.MONGODB_URI)
  .then(function() {
    console.log('MongoDB Connected');
    // Student login indexes (Google accounts may have no Telegram username)
    require('./Student').ensureAuthIndexes()
      .then(function(note) { if (note) console.log('Student indexes: ' + note); })
      .catch(function(e) { console.error('Student index error:', e.message); });
    // Questions saved before bank tags existed get default tags once (safe to re-run)
    return require('./questionTags').ensureQuestionDefaults(require('./Question'))
      .then(function(n) { if (n) console.log('Question tags defaulted on ' + n + ' updates'); })
      .catch(function(e) { console.error('Question defaults error:', e.message); });
  })
  .catch(function(err) { console.error('MongoDB Error:', err.message); });

// FLAT STRUCTURE — all files in root
app.use('/api/admin',            require('./admin'));
app.use('/api/questions',        require('./questions'));
app.use('/api/students',         require('./students'));
app.use('/api/results',          require('./results'));
app.use('/api/student/dashboard',require('./studentDashboard'));
app.use('/api/resources',        require('./resources'));
app.use('/api/daily-quiz',       require('./dailyQuiz'));

// auth.js exports { router } or the router directly
var authModule = require('./auth');
app.use('/api/auth', authModule.router || authModule);

// tests.js — specific routes before dynamic /:id
var testsModule = require('./tests');
app.use('/api/tests', testsModule);

app.get('/health', function(req, res) {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

var PORT = process.env.PORT || 5000;
app.listen(PORT, function() {
  console.log('Server running on port ' + PORT);
});
