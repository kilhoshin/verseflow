/**
 * Reference parsing and formatting.
 *
 * Turns everything a pastor actually types — `요 3:16`, `창1`, `jn 3:16-18`,
 * `1co 13`, `約翰福音 3` — into a `{ book, chapter, verse, endVerse }` target,
 * and turns a selection back into the citation string that gets copied.
 */

import { manifest, books, bookName } from './data.js';

/** alias (normalised) -> book record. Longest alias wins when several match. */
let aliasIndex = [];

const normalise = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[\s.·,'’]/g, '')
    .trim();

/** Builds the alias table from the manifest: canonical names, abbreviations
 *  and every localised book name shipped by the translations. */
export function buildIndex() {
  const map = new Map();
  const add = (alias, book) => {
    const key = normalise(alias);
    if (!key) return;
    // First writer wins so canonical/abbreviated forms outrank stray localised
    // collisions, but a longer alias is always preferred at match time.
    if (!map.has(key)) map.set(key, book);
  };

  for (const b of manifest.books) {
    add(b.id, b);
    add(b.en, b);
    add(b.enAb, b);
    add(b.osis, b);
    add(b.ko, b);
    for (const ab of b.koAb) add(ab, b);
    for (const ab of b.alt || []) add(ab, b);
    // "1 Corinthians" is also typed as "1corinthians" / "1 cor"
    add(b.en.replace(/^(\d)\s*/, '$1'), b);
    const words = b.en.split(' ');
    if (words.length > 1) add(words.join(''), b);
  }

  for (const t of manifest.translations) {
    for (const [bookId, name] of Object.entries(t.names || {})) {
      const book = books.get(bookId);
      if (book) add(name, book);
    }
  }

  aliasIndex = [...map.entries()].sort((a, b) => b[0].length - a[0].length);
}

/**
 * Parses a reference query.
 * @returns {{book:object, chapter:number, verse:number|null, endVerse:number|null, exact:boolean}|null}
 */
export function parseReference(query) {
  const raw = String(query || '').trim();
  if (!raw) return null;

  const compact = normalise(raw);
  if (!compact) return null;

  for (const [alias, book] of aliasIndex) {
    if (!compact.startsWith(alias)) continue;
    const rest = compact.slice(alias.length);

    // Bare book name → chapter 1.
    if (!rest) return { book, chapter: 1, verse: null, endVerse: null, exact: false };

    // chapter[:verse[-endVerse]] — ':' may also be typed as '.', ' ' or '장/절'.
    const m = rest.match(/^(\d{1,3})(?:[:\-–장]?(\d{1,3}))?(?:[-–~](\d{1,3}))?절?$/);
    if (!m) continue;

    const chapter = Number(m[1]);
    if (!chapter) continue;
    const total = book.chapters || 1;
    if (chapter > total) continue;

    // `창1-3` (no verse) is a chapter range we treat as its first chapter.
    const verse = m[2] ? Number(m[2]) : null;
    const endVerse = m[3] ? Number(m[3]) : null;

    return {
      book,
      chapter,
      verse,
      endVerse: endVerse && verse && endVerse >= verse ? endVerse : null,
      exact: true,
    };
  }
  return null;
}

/** Book records whose name/abbreviation starts with `query`, for suggestions. */
export function suggestBooks(query, limit = 8) {
  const q = normalise(query);
  if (!q) return [];
  const seen = new Set();
  const out = [];
  for (const [alias, book] of aliasIndex) {
    if (out.length >= limit) break;
    if (seen.has(book.id)) continue;
    if (alias.startsWith(q)) {
      seen.add(book.id);
      out.push(book);
    }
  }
  return out;
}

/** `요한복음 3:16` / `요한복음 3:16-18` / `요한복음 3` in a translation's language. */
export function formatRef(transId, bookId, chapter, verse, endVerse) {
  const name = bookName(transId, bookId);
  if (!verse) return `${name} ${chapter}`;
  if (endVerse && endVerse !== verse) return `${name} ${chapter}:${verse}-${endVerse}`;
  return `${name} ${chapter}:${verse}`;
}

/** Compact display label using the UI's Korean names, e.g. `요한복음 3:16-18`. */
export function displayRef(bookId, chapter, verse, endVerse) {
  const b = books.get(bookId);
  const name = b?.ko || b?.en || bookId;
  if (!verse) return `${name} ${chapter}장`;
  if (endVerse && endVerse !== verse) return `${name} ${chapter}:${verse}-${endVerse}`;
  return `${name} ${chapter}:${verse}`;
}

/**
 * Collapses sorted verse numbers into contiguous runs so a citation reads
 * `3:16-18, 20` instead of `3:16, 3:17, 3:18, 3:20`.
 */
export function groupRuns(sortedVerses) {
  const runs = [];
  for (const v of sortedVerses) {
    const last = runs[runs.length - 1];
    if (last && v === last[1] + 1) last[1] = v;
    else runs.push([v, v]);
  }
  return runs;
}

/** `3:16-18, 20` — the verse part of a citation for a multi-run selection. */
export function formatRunList(chapter, runs) {
  return runs
    .map(([a, b], i) => {
      const head = i === 0 ? `${chapter}:` : '';
      return b > a ? `${head}${a}-${b}` : `${head}${a}`;
    })
    .join(', ');
}
