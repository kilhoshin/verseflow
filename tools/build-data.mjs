/**
 * VerseFlow data builder.
 *
 * Downloads every public-domain / CC0 translation listed in the spec plus the
 * OpenBible.info cross-reference set, then flattens them into the compact
 * static JSON the client reads:
 *
 *   public/data/manifest.json        translation + book metadata
 *   public/data/<trans>/<n>.json     [[ "verse 1", "verse 2", ... ], ...]  (chapter -> verses)
 *   public/data/xref/<n>.json        { "<chapter>.<verse>": [[book, ch, v1, v2, votes], ...] }
 *
 * Usage: node tools/build-data.mjs [--only krv,bsb] [--skip-xref]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { BOOKS, BY_OSIS, ALT_ALIASES } from './books.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data');
const CACHE = path.join(ROOT, '.cache');

/** Source of truth for what ships in the app. `getbible` = per-book API, `bolls` = one bulk file. */
const TRANSLATIONS = [
  { id: 'krv', src: 'getbible', key: 'korean', lang: 'ko', label: '개역한글',  full: '개역한글판',                 license: 'Public Domain' },
  { id: 'bsb', src: 'bolls',    key: 'BSB',    lang: 'en', label: 'BSB',      full: 'Berean Standard Bible',      license: 'CC0 (Public Domain)' },
  { id: 'web', src: 'getbible', key: 'web',    lang: 'en', label: 'WEB',      full: 'World English Bible',        license: 'Public Domain' },
  { id: 'kjv', src: 'getbible', key: 'kjv',    lang: 'en', label: 'KJV',      full: 'King James Version',         license: 'Public Domain' },
  { id: 'cuv', src: 'getbible', key: 'cut',    lang: 'zh', label: '和合本',    full: '聖經和合本 (1919)',           license: 'Public Domain' },
  { id: 'rvr', src: 'getbible', key: 'valera', lang: 'es', label: 'RVR1909',  full: 'Reina-Valera 1909',          license: 'Public Domain' },
];

const args = process.argv.slice(2);
const onlyArg = args.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7).split(',') : null;
const skipXref = args.includes('--skip-xref');

const log = (...m) => console.log('[build]', ...m);

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });

/** Fetch with retries + on-disk cache so re-runs are instant and network blips are survivable. */
async function fetchCached(url, cacheName, { json = true } = {}) {
  const file = path.join(CACHE, cacheName);
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8');
    return json ? JSON.parse(raw) : raw;
  }
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'VerseFlow/1.0 data-builder' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      return json ? JSON.parse(text) : text;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw new Error(`failed to fetch ${url}: ${lastErr.message}`);
}

const CJK = '\\u3000-\\u303f\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const CJK_GAP = new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, 'gu');

/** Trailing whitespace and stray markup show up in several of the upstream sets. */
function clean(text, lang) {
  let out = String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // The CUV source is typeset with a space between every glyph; collapse those.
  if (lang === 'zh') out = out.replace(CJK_GAP, '').trim();
  return out;
}

/** Run `tasks` with bounded concurrency so we stay polite to the upstream APIs. */
async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        results[i] = await worker(items[i], i);
      }
    })
  );
  return results;
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(data);
  fs.writeFileSync(file, text);
  return Buffer.byteLength(text);
}

// ---------------------------------------------------------------------------
// Translations
// ---------------------------------------------------------------------------

async function buildGetBible(t) {
  const localNames = {};
  const chapterCounts = {};
  let bytes = 0;

  await pool(BOOKS, 8, async (book) => {
    const data = await fetchCached(
      `https://api.getbible.net/v2/${t.key}/${book.n}.json`,
      `getbible/${t.key}/${book.n}.json`
    );
    const chapters = [];
    for (const ch of data.chapters) {
      const verses = [];
      for (const v of ch.verses) verses[v.verse - 1] = clean(v.text, t.lang);
      // Guard against gaps in the upstream numbering.
      for (let i = 0; i < verses.length; i++) if (verses[i] == null) verses[i] = '';
      chapters[ch.chapter - 1] = verses;
    }
    for (let i = 0; i < chapters.length; i++) if (!chapters[i]) chapters[i] = [];
    localNames[book.id] = clean(data.name, t.lang) || book.en;
    chapterCounts[book.id] = chapters.length;
    bytes += writeJson(path.join(OUT, t.id, `${book.n}.json`), chapters);
  });

  return { localNames, chapterCounts, bytes };
}

async function buildBolls(t) {
  log(`  downloading bulk ${t.key} (~7 MB)…`);
  const rows = await fetchCached(
    `https://bolls.life/static/translations/${t.key}.json`,
    `bolls/${t.key}.json`
  );

  const byBook = new Map();
  for (const r of rows) {
    if (!byBook.has(r.book)) byBook.set(r.book, []);
    const chapters = byBook.get(r.book);
    const ci = r.chapter - 1;
    if (!chapters[ci]) chapters[ci] = [];
    chapters[ci][r.verse - 1] = clean(r.text, t.lang);
  }

  const localNames = {};
  const chapterCounts = {};
  let bytes = 0;
  for (const book of BOOKS) {
    const chapters = byBook.get(book.n) || [];
    for (let c = 0; c < chapters.length; c++) {
      if (!chapters[c]) chapters[c] = [];
      for (let v = 0; v < chapters[c].length; v++) if (chapters[c][v] == null) chapters[c][v] = '';
    }
    localNames[book.id] = book.en;
    chapterCounts[book.id] = chapters.length;
    bytes += writeJson(path.join(OUT, t.id, `${book.n}.json`), chapters);
  }
  return { localNames, chapterCounts, bytes };
}

// ---------------------------------------------------------------------------
// Cross references
// ---------------------------------------------------------------------------

const MAX_XREFS_PER_VERSE = 16;

async function buildXrefs() {
  const zipPath = path.join(CACHE, 'cross-references.zip');
  const txtPath = path.join(CACHE, 'cross_references.txt');

  if (!fs.existsSync(txtPath)) {
    if (!fs.existsSync(zipPath)) {
      log('  downloading OpenBible cross-references (~2 MB)…');
      const res = await fetch('https://a.openbible.info/data/cross-references.zip');
      if (!res.ok) throw new Error(`cross-references download failed: HTTP ${res.status}`);
      fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
    }
    // Minimal ZIP reader: the archive holds a single deflated entry.
    const buf = fs.readFileSync(zipPath);
    const nameLen = buf.readUInt16LE(26);
    const extraLen = buf.readUInt16LE(28);
    const start = 30 + nameLen + extraLen;
    const method = buf.readUInt16LE(8);
    const body = buf.subarray(start);
    const out = method === 0 ? body : zlib.inflateRawSync(body);
    fs.writeFileSync(txtPath, out);
  }

  const text = fs.readFileSync(txtPath, 'utf8');
  const lines = text.split('\n');
  /** bookN -> { "chapter.verse": [[book, ch, v1, v2, votes], ...] } */
  const byBook = new Map();
  let parsed = 0;
  let skipped = 0;

  const parseRef = (ref) => {
    const parts = ref.split('.');
    if (parts.length !== 3) return null;
    const book = BY_OSIS.get(parts[0]);
    if (!book) return null;
    const ch = Number(parts[1]);
    const v = Number(parts[2]);
    if (!Number.isFinite(ch) || !Number.isFinite(v)) return null;
    return { n: book.n, ch, v };
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const [from, to, votesRaw] = line.split('\t');
    const votes = Number(votesRaw);
    if (!Number.isFinite(votes) || votes <= 0) { skipped++; continue; }

    const src = parseRef(from);
    if (!src) { skipped++; continue; }

    const [toStart, toEnd] = to.split('-');
    const a = parseRef(toStart);
    if (!a) { skipped++; continue; }
    const b = toEnd ? parseRef(toEnd) : null;
    // Ranges that span chapters are rare; clamp them to the opening chapter.
    const endVerse = b && b.n === a.n && b.ch === a.ch ? b.v : a.v;

    if (!byBook.has(src.n)) byBook.set(src.n, {});
    const bucket = byBook.get(src.n);
    const key = `${src.ch}.${src.v}`;
    (bucket[key] ||= []).push([a.n, a.ch, a.v, endVerse, votes]);
    parsed++;
  }

  let bytes = 0;
  let kept = 0;
  for (const book of BOOKS) {
    const bucket = byBook.get(book.n) || {};
    for (const key of Object.keys(bucket)) {
      bucket[key].sort((x, y) => y[4] - x[4]);
      if (bucket[key].length > MAX_XREFS_PER_VERSE) bucket[key] = bucket[key].slice(0, MAX_XREFS_PER_VERSE);
      // Votes are only used for ordering, which is now baked in — drop the column.
      bucket[key] = bucket[key].map(([n, c, v1, v2]) => (v1 === v2 ? [n, c, v1] : [n, c, v1, v2]));
      kept += bucket[key].length;
    }
    bytes += writeJson(path.join(OUT, 'xref', `${book.n}.json`), bucket);
  }

  log(`  cross-references: ${parsed.toLocaleString()} parsed, ${skipped.toLocaleString()} skipped, ${kept.toLocaleString()} kept`);
  return bytes;
}

// ---------------------------------------------------------------------------

async function main() {
  const targets = TRANSLATIONS.filter((t) => !only || only.includes(t.id));
  const manifestTranslations = [];
  let canonicalChapters = null;

  for (const t of targets) {
    log(`translation ${t.id} (${t.full})…`);
    const started = Date.now();
    const built = t.src === 'bolls' ? await buildBolls(t) : await buildGetBible(t);
    log(`  ${(built.bytes / 1e6).toFixed(1)} MB in ${((Date.now() - started) / 1000).toFixed(1)}s`);

    manifestTranslations.push({
      id: t.id, lang: t.lang, label: t.label, full: t.full, license: t.license,
      names: built.localNames,
      chapters: built.chapterCounts,
    });
    if (t.id === 'krv') canonicalChapters = built.chapterCounts;
    canonicalChapters ||= built.chapterCounts;
  }

  if (!skipXref) {
    log('cross-references…');
    const bytes = await buildXrefs();
    log(`  ${(bytes / 1e6).toFixed(1)} MB`);
  }

  // Merge into any existing manifest so `--only` runs don't drop other translations.
  const manifestPath = path.join(OUT, 'manifest.json');
  let existing = [];
  if (fs.existsSync(manifestPath)) {
    try { existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).translations || []; } catch { /* rebuild */ }
  }
  const merged = new Map(existing.map((t) => [t.id, t]));
  for (const t of manifestTranslations) merged.set(t.id, t);
  const ordered = TRANSLATIONS.map((t) => merged.get(t.id)).filter(Boolean);

  writeJson(manifestPath, {
    version: 1,
    builtAt: new Date().toISOString(),
    books: BOOKS.map((b) => ({
      id: b.id, n: b.n, osis: b.osis, en: b.en, enAb: b.enAb, ko: b.ko, koAb: b.koAb,
      alt: ALT_ALIASES[b.id] || [],
      chapters: (canonicalChapters || {})[b.id] ?? 0,
      testament: b.n <= 39 ? 'ot' : 'nt',
    })),
    translations: ordered,
  });

  log(`manifest written with ${ordered.length} translations. Done.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
