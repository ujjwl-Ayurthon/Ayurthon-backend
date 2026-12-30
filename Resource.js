// Resource.js — Samhita Shots free library items shown on the landing page
// kind: "book" (notes / reading material) | "paper" (AIAPGET previous year paper)
var mongoose = require('mongoose');

var ResourceSchema = new mongoose.Schema({
  kind:       { type: String, enum: ['book', 'paper'], required: true },
  title:      { type: String, required: true, trim: true },
  subtitle:   { type: String, default: '', trim: true },   // e.g. "BAMS 1st Year" or "2024"
  url:        { type: String, required: true, trim: true }, // Telegram post / Drive / PDF link
  order:      { type: Number, default: 0 },
  active:     { type: Boolean, default: true },
  created_at: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Resource', ResourceSchema);
