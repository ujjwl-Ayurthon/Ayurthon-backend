const mongoose = require('mongoose');

// Question types:
//   mcq               → One answer (single best option)
//   statement         → Statement based ("कथन 1, 2, 3 ... में से कौन से सही हैं")
//   assertion_reason  → Assertion–Reason (अभिकथन / तर्क)
//   match_following   → Match the following (सुमेलित करें)
// All four are answered with one of A/B/C/D, so scoring stays +4/−1.

const QuestionSchema = new mongoose.Schema({
  text: {
    type: String,
    required: true,
    trim: true
  },
  type: {
    type: String,
    enum: ['mcq', 'statement', 'assertion_reason', 'match_following'],
    default: 'mcq'
  },
  options: {
    A: { type: String, required: true },
    B: { type: String, required: true },
    C: { type: String, required: true },
    D: { type: String, required: true }
  },
  correct_answer: {
    type: String,
    enum: ['A', 'B', 'C', 'D'],
    required: true
  },
  explanation: { type: String, default: '' },
  reference:   { type: String, default: '' },

  // ─── Taxonomy (granth → sthana → adhyaya) ─────────────
  category: {
    type: String,
    enum: ['samhita', 'short_subject', 'modern'],
    required: true
  },
  subject: {
    type: String,
    required: true
    // Granth / subject, e.g. "Charak Samhita", "Rasashastra", "Physiology"
  },
  sthan: {
    type: String,
    default: ''
    // e.g. "Chikitsa Sthan", "Part A"
  },
  chapter: {
    type: String,
    default: ''
    // Display label, e.g. "Ch.3 - Jwara". Kept in step with adhyaya_no/adhyaya_name.
  },
  adhyaya_no:   { type: Number, default: null },
  adhyaya_name: { type: String, default: '' },
  range_start: { type: Number, default: null },
  range_end:   { type: Number, default: null },

  // ─── Bank tags ────────────────────────────────────────
  difficulty: { type: String, enum: ['easy', 'medium', 'hard'], default: 'medium' },
  shloka_ref: { type: String, default: '' },           // e.g. "Ch.Chi.3/36"
  source:     { type: String, enum: ['notes', 'pyq', 'book', 'other'], default: 'other' },
  source_detail: { type: String, default: '' },        // e.g. "AIAPGET 2023" or book name
  status:     { type: String, enum: ['draft', 'verified'], default: 'draft' },
  use:        { type: String, enum: ['daily', 'test', 'both'], default: 'both' },

  // Daily quiz rotation
  last_used_at:     { type: Date, default: null },
  daily_used_count: { type: Number, default: 0 },

  is_duplicate:  { type: Boolean, default: false },
  used_in_tests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Test' }],
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now }
});

// Index for fast filtering
QuestionSchema.index({ subject: 1, sthan: 1, chapter: 1 });
QuestionSchema.index({ subject: 1, sthan: 1, adhyaya_no: 1 });
QuestionSchema.index({ category: 1 });
QuestionSchema.index({ status: 1, use: 1, last_used_at: 1 });

module.exports = mongoose.model('Question', QuestionSchema);
