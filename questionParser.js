/**
 * Samhita Shots Question Parser
 * Parses bulk pasted questions in Hindi/Sanskrit/Devanagari
 * Supports: One answer (mcq), Statement based, Assertion-Reason, Match the Following
 * Optional tag lines inside a block (any order, after the options):
 *   Type: statement | assertion_reason | match_following | one_answer
 *   Shloka: Ch.Chi.3/36        (श्लोक:)
 *   Difficulty: easy | medium | hard   (कठिनाई:)
 *   Source: notes | pyq | book | other  (स्रोत:)
 */
const { normalizeType, normalizeDifficulty, normalizeSource } = require('./questionTags');

function detectQuestionType(text) {
  const lower = text.toLowerCase();
  // Assertion–Reason first: "अभिकथन" contains "कथन", so it must win over statement
  if (text.includes('अभिकथन') || lower.includes('assertion') || /reason\s*\(\s*r\s*\)/i.test(text) ||
      /तर्क\s*\(\s*(r|R|आर)\s*\)/.test(text)) return 'assertion_reason';
  const matchKeywords = ['सुमेलित', 'match', 'मिलान', 'column', 'सूची-i', 'सूची i', 'list-i', 'list i'];
  if (matchKeywords.some(k => lower.includes(k))) return 'match_following';
  // Statement based: "निम्नलिखित कथनों पर विचार करें", "Consider the following statements"
  if (text.includes('कथन') || lower.includes('statement')) return 'statement';
  return 'mcq';
}

function parseQuestions(rawText) {
  const questions = [];
  const errors = [];

  // Normalize line endings
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Split into individual question blocks
  // Split on blank line OR when next question starts
  const blocks = splitIntoBlocks(normalized);

  blocks.forEach((block, index) => {
    try {
      const parsed = parseBlock(block.trim());
      if (parsed) {
        questions.push(parsed);
      }
    } catch (e) {
      errors.push({ block_index: index + 1, error: e.message, text: block.substring(0, 100) });
    }
  });

  return { questions, errors, total: questions.length };
}

// Lines that belong to the end of a question block (never start a new question)
const TAIL_LINE = /^(Answer|Ans|उत्तर|Explanation|Expl|व्याख्या|Reference|Ref|संदर्भ|Type|प्रकार|Shloka|Shlok|श्लोक|Difficulty|Level|कठिनाई|Source|स्रोत)\s*(ref|reference)?\s*[:\-]/i;

function splitIntoBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  let currentBlock = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Detect start of new question
    const isNewQuestion = (
      /^(Q\d+\.|Q\.\s|\d+\.\s|\d+\))/i.test(line) ||
      (line.length > 10 && currentBlock.length > 0 &&
        hasAnswerLine(currentBlock) && !line.startsWith('A.') &&
        !line.startsWith('B.') && !line.startsWith('C.') &&
        !line.startsWith('D.') && !line.toLowerCase().startsWith('answer') &&
        !line.toLowerCase().startsWith('explanation') &&
        !line.startsWith('Ans') && !TAIL_LINE.test(line) && line.length > 5)
    );

    if (isNewQuestion && currentBlock.length > 0 && hasAnswerLine(currentBlock)) {
      blocks.push(currentBlock.join('\n'));
      currentBlock = [line];
    } else if (line === '' && currentBlock.length > 0 && hasAnswerLine(currentBlock)) {
      // Empty line after a complete block
      const nextNonEmpty = lines.slice(i + 1).find(l => l.trim() !== '');
      if (nextNonEmpty && !TAIL_LINE.test(nextNonEmpty.trim()) &&
          (/^(Q\d+\.|Q\.\s|\d+\.\s|\d+\)|Question\s*[:\-]|प्रश्न\s*[:\-])/i.test(nextNonEmpty.trim()))) {
        blocks.push(currentBlock.join('\n'));
        currentBlock = [];
      } else {
        currentBlock.push(line);
      }
    } else if (line !== '' || currentBlock.length > 0) {
      currentBlock.push(line);
    }
  }

  if (currentBlock.length > 0 && hasAnswerLine(currentBlock)) {
    blocks.push(currentBlock.join('\n'));
  }

  return blocks.filter(b => b.trim().length > 20);
}

function hasAnswerLine(lines) {
  return lines.some(l =>
    /^(Answer|Ans|उत्तर)\s*:/i.test(l.trim()) ||
    /^(Answer|Ans)\s*[:-]\s*[ABCD]/i.test(l.trim())
  );
}

function parseBlock(block) {
  const lines = block.split('\n').map(l => l.trim()).filter(l => l);

  let questionLines = [];
  let optionA = '', optionB = '', optionC = '', optionD = '';
  let correctAnswer = '';
  let explanation = '';
  let reference = '';
  let explicitType = '';
  let shlokaRef = '';
  let difficulty = '';
  let source = '';
  let parsingOptions = false;
  let parsingExplanation = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Tag lines — checked first so they never leak into question text or explanation
    const typeLine = line.match(/^(Type|प्रकार)\s*[:\-]\s*(.+)$/i);
    if (typeLine && normalizeType(typeLine[2])) { explicitType = normalizeType(typeLine[2]); continue; }
    const shlokaLine = line.match(/^(Shloka|Shlok|श्लोक)\s*(ref|reference)?\s*[:\-]\s*(.+)$/i);
    if (shlokaLine) { shlokaRef = shlokaLine[3].trim(); parsingExplanation = false; continue; }
    const diffLine = line.match(/^(Difficulty|Level|कठिनाई)\s*[:\-]\s*(.+)$/i);
    if (diffLine && normalizeDifficulty(diffLine[2])) { difficulty = normalizeDifficulty(diffLine[2]); continue; }
    const srcLine = line.match(/^(Source|स्रोत)\s*[:\-]\s*(.+)$/i);
    if (srcLine && normalizeSource(srcLine[2])) { source = normalizeSource(srcLine[2]); continue; }

    // Option lines
    if (/^A[\.\)]\s/.test(line)) { optionA = line.replace(/^A[\.\)]\s*/, '').trim(); parsingOptions = true; parsingExplanation = false; continue; }
    if (/^B[\.\)]\s/.test(line)) { optionB = line.replace(/^B[\.\)]\s*/, '').trim(); continue; }
    if (/^C[\.\)]\s/.test(line)) { optionC = line.replace(/^C[\.\)]\s*/, '').trim(); continue; }
    if (/^D[\.\)]\s/.test(line)) { optionD = line.replace(/^D[\.\)]\s*/, '').trim(); continue; }

    // Answer line
    const answerMatch = line.match(/^(Answer|Ans|उत्तर)\s*[:\-]\s*([ABCD])/i);
    if (answerMatch) {
      correctAnswer = answerMatch[2].toUpperCase();
      // Check if explanation is on same line
      const explPart = line.replace(/^(Answer|Ans|उत्तर)\s*[:\-]\s*[ABCD]\s*/i, '').trim();
      if (explPart) explanation = explPart;
      parsingExplanation = true;
      continue;
    }

    // Explanation line
    if (/^(Explanation|Expl|व्याख्या)\s*[:\-]/i.test(line)) {
      explanation = line.replace(/^(Explanation|Expl|व्याख्या)\s*[:\-]\s*/i, '').trim();
      parsingExplanation = true;
      continue;
    }

    // Reference line
    if (/^(Reference|Ref|संदर्भ)\s*[:\-]/i.test(line)) {
      reference = line.replace(/^(Reference|Ref|संदर्भ)\s*[:\-]\s*/i, '').trim();
      parsingExplanation = false;
      continue;
    }

    // If parsing explanation, append to it
    if (parsingExplanation && correctAnswer && !line.match(/^[ABCD][\.\)]/)) {
      explanation += ' ' + line;
      continue;
    }

    // Otherwise it's part of the question text
    if (!parsingOptions) {
      // Remove question number prefix — only on the first line, so numbered
      // statements (1. … 2. … 3. …) inside the question keep their numbers
      const cleaned = questionLines.length === 0
        ? line.replace(/^(Question\s*[:\-]\s*|प्रश्न\s*[:\-]\s*|Q\d+\.|Q\.\s*|\d+[\.\)]\s*)/i, '').trim()
        : line;
      if (cleaned) questionLines.push(cleaned);
    }
  }

  const questionText = questionLines.join('\n').trim();

  // Validation
  if (!questionText) throw new Error('Question text missing');
  if (!optionA || !optionB || !optionC || !optionD) throw new Error('One or more options missing');
  if (!correctAnswer) throw new Error('Correct answer missing');

  const out = {
    text: questionText,
    type: explicitType || detectQuestionType(questionText),
    options: { A: optionA, B: optionB, C: optionC, D: optionD },
    correct_answer: correctAnswer,
    explanation: explanation.trim(),
    reference: reference.trim()
  };
  if (shlokaRef)  out.shloka_ref = shlokaRef;
  if (difficulty) out.difficulty = difficulty;
  if (source)     out.source = source;
  return out;
}

module.exports = { parseQuestions, detectQuestionType };
