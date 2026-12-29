// Top-ten table, kept in this browser's localStorage.

export const MAX_SCORES = 10;
export const MAX_NAME = 16;

const SCORES_KEY = 'crumbleblocks.scores';
const NAME_KEY = 'crumbleblocks.name';

// Used as-is when storage is blocked, so scores still last until the tab closes.
const memory = new Map();

function read(key) {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key, value) {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or a full disk: the in-memory copy above still works.
  }
}

export function getScores() {
  try {
    const parsed = JSON.parse(read(SCORES_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.name === 'string' && Number.isFinite(s.score))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SCORES);
  } catch {
    return [];
  }
}

export function qualifies(score) {
  if (score <= 0) return false;
  const scores = getScores();
  return scores.length < MAX_SCORES || score > scores[scores.length - 1].score;
}

/** Saves the score and returns its position in the table, starting at 0. */
export function addScore({ name, score, level, lines }) {
  const cleanName = name.trim().slice(0, MAX_NAME) || 'Anonymous';
  const entry = { name: cleanName, score, level, lines, date: new Date().toISOString() };
  const scores = [...getScores(), entry].sort((a, b) => b.score - a.score).slice(0, MAX_SCORES);
  write(SCORES_KEY, JSON.stringify(scores));
  write(NAME_KEY, cleanName);
  return scores.indexOf(entry);
}

export function getLastName() {
  return read(NAME_KEY) ?? '';
}
