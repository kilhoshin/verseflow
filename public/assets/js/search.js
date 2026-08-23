/**
 * Keyword search across a whole translation.
 *
 * The corpus is downloaded once per translation (66 small JSON files, then
 * cached in IndexedDB), held in memory and scanned linearly. 31k verses is
 * small enough that a plain scan returns in a few milliseconds — no index to
 * build, no stemming to get wrong across five languages.
 */

import { loadFullTranslation, booksByNumber } from './data.js';

/** transId -> book-indexed corpus (`corpus[bookNumber][chapter-1][verse-1]`). */
const corpora = new Map();
const loading = new Map();

export function isReady(transId) {
  return corpora.has(transId);
}

export async function ensureCorpus(transId, onProgress) {
  if (corpora.has(transId)) return corpora.get(transId);
  if (loading.has(transId)) return loading.get(transId);

  const task = loadFullTranslation(transId, onProgress).then((corpus) => {
    corpora.set(transId, corpus);
    loading.delete(transId);
    return corpus;
  });
  loading.set(transId, task);
  return task;
}

/**
 * Splits the query into terms. Quoted runs stay together so a pastor can pin
 * an exact phrase: `"독생자를 주셨으니"`.
 */
function terms(query) {
  const out = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(query))) {
    const term = (m[1] ?? m[2]).toLowerCase();
    if (term) out.push(term);
  }
  return out;
}

/**
 * @returns {{results: Array, total: number, truncated: boolean}}
 *          Results are ordered canonically (Genesis → Revelation).
 */
export function search(transId, query, { limit = 60 } = {}) {
  const corpus = corpora.get(transId);
  const words = terms(query);
  if (!corpus || !words.length) return { results: [], total: 0, truncated: false };

  const results = [];
  let total = 0;

  for (let n = 1; n <= 66; n++) {
    const chapters = corpus[n];
    if (!chapters) continue;
    for (let c = 0; c < chapters.length; c++) {
      const verses = chapters[c];
      for (let v = 0; v < verses.length; v++) {
        const text = verses[v];
        if (!text) continue;
        const lower = text.toLowerCase();
        let hit = true;
        for (const w of words) {
          if (!lower.includes(w)) { hit = false; break; }
        }
        if (!hit) continue;
        total++;
        if (results.length < limit) {
          results.push({ book: booksByNumber.get(n), chapter: c + 1, verse: v + 1, text });
        }
      }
    }
  }
  return { results, total, truncated: total > results.length };
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ESC[c]);

/**
 * Escapes `text` and wraps every query term in `<mark>`.
 * @returns {string} HTML
 */
export function highlight(text, query) {
  const words = terms(query).filter(Boolean);
  if (!words.length) return escapeHtml(text);

  const pattern = words
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');

  const parts = String(text).split(new RegExp(`(${pattern})`, 'gi'));
  return parts
    .map((part, i) => (i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join('');
}

/**
 * Trims a long verse around its first match so the palette row shows the hit
 * rather than the opening of the verse.
 */
export function snippet(text, query, radius = 46) {
  const words = terms(query);
  if (!words.length) return text;
  const lower = text.toLowerCase();
  let at = -1;
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  if (at <= radius) return text;
  return `…${text.slice(Math.max(0, at - radius))}`;
}
