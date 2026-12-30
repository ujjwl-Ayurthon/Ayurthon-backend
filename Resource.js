// Resource.js — Samhita Shots free library items shown on the landing page
// kind:    "book" (notes / reading material) | "paper" (previous year questions / paper)
// samhita: shelf key the landing page groups by, e.g. "charak", "sushrut", "kashyap", "other"
//          (the list of shelves lives in the frontend: src/samhitas.js)
var mongoose = require('mongoose');

var ResourceSchema = new mongoose.Schema({
  kind:       { type: String, enum: ['book', 'paper'], required: true },
  title:      { type: String, required: true, trim: true },
  samhita:    { type: String, default: 'other', trim: true, lowercase: true },
  subtitle:   { type: String, default: '', trim: true },   // e.g. "Sutrasthana" or "PYQ 2019–2025"
  url:        { type: String, required: true, trim: true }, // Telegram post / Drive / PDF link
  order:      { type: Number, default: 0 },
  active:     { type: Boolean, default: true },
  created_at: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Resource', ResourceSchema);
