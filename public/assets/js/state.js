/**
 * App state: the reading position plus the column configuration.
 *
 * The whole state round-trips through the query string exactly as the spec
 * describes (`?book=GEN&chapter=22&verse=2&langs=krv,bsb&columns=2`), which is
 * what makes "open a cross-reference in a new tab, keep my parallel setup"
 * work without any storage handoff between tabs.
 */

import { translations, books } from './data.js';

const PREF_KEY = 'verseflow:prefs';
const DEFAULT_LANGS = ['krv', 'bsb'];

export const state = {
  bookId: 'JHN',
  chapter: 3,
  /** Verse to scroll to + flash on load; cleared once consumed. */
  targetVerse: null,
  langs: [...DEFAULT_LANGS],
  /** Layout hint from the URL; null = derive from langs.length. */
  columns: null,
  theme: 'dark',
  fontScale: 1,
};

export function loadPrefs() {
  let prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
  } catch { /* corrupted prefs are simply ignored */ }

  if (prefs.theme === 'dark' || prefs.theme === 'light') state.theme = prefs.theme;
  else state.theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';

  if (Number.isFinite(prefs.fontScale)) state.fontScale = Math.min(1.7, Math.max(0.8, prefs.fontScale));
  if (Array.isArray(prefs.langs) && prefs.langs.length) state.langs = prefs.langs;
  if (prefs.bookId && prefs.chapter) {
    state.bookId = prefs.bookId;
    state.chapter = prefs.chapter;
  }
  return prefs;
}

export function savePrefs() {
  try {
    localStorage.setItem(
      PREF_KEY,
      JSON.stringify({
        theme: state.theme,
        fontScale: state.fontScale,
        langs: state.langs,
        bookId: state.bookId,
        chapter: state.chapter,
      })
    );
  } catch { /* storage full or blocked — prefs are a nicety, not a requirement */ }
}

/** Applies `?book=…&langs=…` over the current state. Call after `data.init()`. */
export function applyUrl(search = location.search) {
  const q = new URLSearchParams(search);

  const bookParam = (q.get('book') || '').toUpperCase();
  if (bookParam) {
    // Accept both the USFM code (GEN) and the plain ordinal (1).
    const byId = books.get(bookParam);
    const byNumber = /^\d+$/.test(bookParam)
      ? [...books.values()].find((b) => b.n === Number(bookParam))
      : null;
    const book = byId || byNumber;
    if (book) state.bookId = book.id;
  }

  const chapter = Number(q.get('chapter') || q.get('ch'));
  if (Number.isFinite(chapter) && chapter > 0) state.chapter = chapter;

  const verse = Number(q.get('verse') || q.get('v'));
  state.targetVerse = Number.isFinite(verse) && verse > 0 ? verse : null;

  const langs = (q.get('langs') || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((id) => translations.has(id));
  if (langs.length) state.langs = [...new Set(langs)];

  const columns = Number(q.get('columns'));
  state.columns = Number.isFinite(columns) && columns > 0 ? columns : null;

  clampChapter();
}

/** Keeps `state.chapter` inside the current book. */
export function clampChapter() {
  const total = books.get(state.bookId)?.chapters || 1;
  state.chapter = Math.min(Math.max(1, state.chapter), total);
}

/** Serialises the state the way the spec's example URL does. */
export function toQuery({ verse = null, bookId = state.bookId, chapter = state.chapter } = {}) {
  const q = new URLSearchParams();
  q.set('book', bookId);
  q.set('chapter', String(chapter));
  if (verse) q.set('verse', String(verse));
  q.set('langs', state.langs.join(','));
  q.set('columns', String(state.columns || state.langs.length));
  return q.toString();
}

/** Absolute URL for a target — used when opening a cross-reference in a new tab. */
export function urlFor(bookId, chapter, verse) {
  return `${location.origin}${location.pathname}?${toQuery({ bookId, chapter, verse })}`;
}

/** Reflects the current state into the address bar without a navigation. */
export function syncUrl({ verse = null, replace = true } = {}) {
  const url = `${location.pathname}?${toQuery({ verse })}`;
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
}
