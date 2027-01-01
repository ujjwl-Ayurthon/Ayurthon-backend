const mongoose = require('mongoose');

// Students sign in two ways:
//  - 'password': Telegram username + password (original way)
//  - 'google'  : "Continue with Google" (telegram_username optional, no password)
// A password account can link Google later from its profile (explicit action only).
const StudentSchema = new mongoose.Schema({
  name:              { type: String, required: true, trim: true },
  telegram_username: { type: String, lowercase: true, trim: true },
  password_hash:     { type: String },
  email:             { type: String, lowercase: true, trim: true },
  google_sub:        { type: String },
  auth_provider:     { type: String, enum: ['password', 'google'], default: 'password' },
  phone:             { type: String, default: '' },
  college:           { type: String, default: '' },
  graduation_year:   { type: String, default: '' },
  avatar_color:      { type: String, default: '#E8750A' },
  attempts:          [{ type: mongoose.Schema.Types.ObjectId, ref: 'Result' }],
  streak:            { type: Number, default: 0 },
  last_attempt_date: { type: Date, default: null },
  badges:            [{ type: String }],
  is_active:         { type: Boolean, default: true },
  last_login_at:     { type: Date, default: null },
  joined_at:         { type: Date, default: Date.now }
}, { autoIndex: false });

// Unique only when the field is present, so Google accounts without a
// Telegram username don't clash with each other.
StudentSchema.index(
  { telegram_username: 1 },
  { name: 'telegram_username_unique', unique: true, partialFilterExpression: { telegram_username: { $type: 'string' } } }
);
StudentSchema.index(
  { google_sub: 1 },
  { name: 'google_sub_unique', unique: true, partialFilterExpression: { google_sub: { $type: 'string' } } }
);

const Student = mongoose.model('Student', StudentSchema);

// Run once after MongoDB connects. Replaces the old non-partial unique index
// on telegram_username (it would block more than one account without a
// Telegram username). Safe to run on every start.
Student.ensureAuthIndexes = async function() {
  var coll = Student.collection;
  var existing = [];
  try { existing = await coll.indexes(); } catch (e) { existing = []; }
  var names = existing.map(function(ix) { return ix.name; });
  var note = '';
  var old = existing.filter(function(ix) { return ix.name === 'telegram_username_1'; })[0];
  if (old && !old.partialFilterExpression) {
    // Same key pattern as the new index, so drop it first (code also checks uniqueness).
    await coll.dropIndex('telegram_username_1');
    note = 'replaced old telegram_username index';
  }
  if (names.indexOf('telegram_username_unique') === -1 || names.indexOf('google_sub_unique') === -1) {
    await Student.createIndexes();
    note = note || 'created auth indexes';
  }
  return note;
};

module.exports = Student;
