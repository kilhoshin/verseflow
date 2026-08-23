/**
 * Data access layer.
 *
 * Reads the static JSON produced by `tools/build-data.mjs`, memoises it in RAM
 * for the session and mirrors it into IndexedDB so repeat/offline visits never
 * touch the network.
 */

import * as store from './store.js';

const DATA_URL = new URL('../../data/', import.meta.url);

/** Session-level memo, keyed the same way as the IndexedDB entries. */
const ram = new Map();
/** De-dupes concurrent requests for the same key (e.g. six columns at once). */
const inflight = new Map();

export let manifest = null;
/** id -> translation record from the manifest. */
export const translations = new Map();
/** book id (GEN) -> book record. */
export const books = new Map();
/** ordinal (1-66) -> book record. */
export const booksByNumber = new Map();

async function fetchJson(relPath) {
  const res = await fetch(new URL(relPath, DATA_URL), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${relPath}: HTTP ${res.status}`);
  return res.json();
}

/**
 * Resolve `key` from RAM, then IndexedDB, then the network — writing back to
 * each faster layer as it goes.
 */
function cached(key, relPath) {
  if (ram.has(key)) return Promise.resolve(ram.get(key));
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    const stored = await store.get(key);
    if (stored !== undefined) {
      ram.set(key, stored);
      return stored;
    }
    const fresh = await fetchJson(relPath);
    ram.set(key, fresh);
    store.set(key, fresh); // fire and forget
    return fresh;
  })();

  inflight.set(key, task);
  task.finally(() => inflight.delete(key));
  return task;
}

/** Loads the manifest and populates the lookup maps. Call once at boot. */
export async function init() {
  // The manifest is small and carries the build stamp, so always take the
  // network copy when it is reachable and fall back to the cache offline.
  let data;
  try {
    data = await fetchJson('manifest.json');
    store.set('manifest', data);
  } catch (err) {
    data = await store.get('manifest');
    if (!data) throw err;
  }

  manifest = data;
  ram.set('manifest', data);
  for (const t of data.translations) translations.set(t.id, t);
  for (const b of data.books) {
    books.set(b.id, b);
    booksByNumber.set(b.n, b);
  }
  return data;
}

/**
 * @returns {Promise<string[]>} the verses of one chapter (index 0 = verse 1),
 *          or an empty array when the translation lacks that chapter.
 */
export async function getChapter(transId, bookNumber, chapter) {
  const bookData = await cached(`t:${transId}:${bookNumber}`, `${transId}/${bookNumber}.json`);
  return bookData[chapter - 1] || [];
}

/** Whole book, used by keyword search. */
export function getBook(transId, bookNumber) {
  return cached(`t:${transId}:${bookNumber}`, `${transId}/${bookNumber}.json`);
}

/**
 * Every cross-reference of one book, keyed `"<chapter>.<verse>"`, each entry
 * being `[bookNumber, chapter, fromVerse, toVerse?]` ordered by vote strength.
 */
export function getXrefBook(bookNumber) {
  return cached(`x:${bookNumber}`, `xref/${bookNumber}.json`);
}

/** Cross-references for a single verse. */
export async function getCrossRefs(bookNumber, chapter, verse) {
  const bucket = await getXrefBook(bookNumber);
  return bucket[`${chapter}.${verse}`] || [];
}

/** True when the chapter is already resolvable without hitting the network. */
export function isChapterHot(transId, bookNumber) {
  return ram.has(`t:${transId}:${bookNumber}`);
}

/**
 * Warms the neighbouring books so ← / → chapter paging feels instant.
 * Failures are intentionally silent — this is pure prefetch.
 */
export function prefetchNeighbours(transIds, bookNumber) {
  const targets = [bookNumber - 1, bookNumber + 1].filter((n) => n >= 1 && n <= 66);
  const run = () => {
    for (const t of transIds) for (const n of targets) getBook(t, n).catch(() => {});
    getCrossRefs(bookNumber, 1, 1).catch(() => {});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 800);
}

/**
 * Downloads every book of a translation for keyword search, reporting progress.
 * Books already cached resolve instantly, so a second search is free.
 */
export async function loadFullTranslation(transId, onProgress) {
  const out = new Array(67);
  let done = 0;
  const numbers = Array.from({ length: 66 }, (_, i) => i + 1);
  const CONCURRENCY = 8;
  let cursor = 0;

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (cursor < numbers.length) {
        const n = numbers[cursor++];
        out[n] = await getBook(transId, n);
        onProgress?.(++done, numbers.length);
      }
    })
  );
  return out;
}

/** Number of chapters in a book for the active translation (manifest-backed). */
export function chapterCount(transId, bookId) {
  const t = translations.get(transId);
  const fromTrans = t?.chapters?.[bookId];
  if (fromTrans) return fromTrans;
  return books.get(bookId)?.chapters || 1;
}

/** Localised book name for a translation, falling back to the English name. */
export function bookName(transId, bookId) {
  const t = translations.get(transId);
  return t?.names?.[bookId] || books.get(bookId)?.en || bookId;
}
