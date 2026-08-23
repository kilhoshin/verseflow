/**
 * VerseFlow — application controller.
 */

import * as data from './data.js';
import * as refs from './refs.js';
import * as searchIndex from './search.js';
import { state, loadPrefs, savePrefs, applyUrl, clampChapter, syncUrl, urlFor } from './state.js';
import { buildClipboardText, copyText } from './copy.js';

const el = (id) => document.getElementById(id);
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ICON = {
  link: '<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.1.1l2.8-2.8a5 5 0 0 0-7.1-7.1L11.3 4.7"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2.8 2.8a5 5 0 0 0 7.1 7.1l1.4-1.4"/></svg>',
  jump: '<svg viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M9 3v16"/></svg>',
  quote: '<svg viewBox="0 0 24 24"><path d="M9 7H5v5h4c0 2.5-1 3.6-3 4M19 7h-4v5h4c0 2.5-1 3.6-3 4"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 4.5 4.5L19 7"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  arrowL: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  arrowR: '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>',
};

/* ── Session-scoped view state ─────────────────────────────────────────── */

/** transId -> verse text array for the chapter on screen. */
let currentChapters = new Map();
let currentVerseCount = 0;
/** Cross-reference bucket for the current book: "ch.v" -> refs. */
let currentXrefs = {};
/** Selected verse numbers in the chapter on screen. */
const selection = new Set();
let lastSelectedVerse = null;
let copyFormat = 'cited';
let sidebarTestament = 'ot';
/** Guards against an out-of-order render when the user pages quickly. */
let renderToken = 0;

/* ── Toast ─────────────────────────────────────────────────────────────── */

function toast(message, icon = ICON.check) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.innerHTML = `${icon}<span></span>`;
  $('span', node).textContent = message;
  el('toastWrap').appendChild(node);
  setTimeout(() => {
    node.classList.add('is-out');
    node.addEventListener('animationend', () => node.remove(), { once: true });
  }, 2000);
}

/* ── Theme & type scale ────────────────────────────────────────────────── */

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', state.theme === 'light' ? '#f6f4ef' : '#0a0b12');
}

function applyFontScale() {
  document.documentElement.style.setProperty('--verse-size', `${(1.0625 * state.fontScale).toFixed(3)}rem`);
}

/* ── Sidebar: books & chapters ─────────────────────────────────────────── */

function renderBookList() {
  const query = el('bookFilter').value.trim();
  const list = el('bookList');
  const matches = query
    ? new Set(refs.suggestBooks(query, 66).map((b) => b.id))
    : null;

  const visible = data.manifest.books.filter((b) => {
    if (matches) return matches.has(b.id);
    return b.testament === sidebarTestament;
  });

  if (!visible.length) {
    list.innerHTML = '<div class="book-empty">일치하는 책이 없습니다</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const b of visible) {
    const btn = document.createElement('button');
    btn.className = 'book-item' + (b.id === state.bookId ? ' is-current' : '');
    btn.dataset.book = b.id;
    btn.innerHTML = `<span class="book-abbr"></span><span class="book-name"></span><span class="book-chaps"></span>`;
    $('.book-abbr', btn).textContent = b.koAb[0];
    $('.book-name', btn).textContent = b.ko;
    $('.book-chaps', btn).textContent = `${b.chapters}장`;
    frag.appendChild(btn);
  }
  list.replaceChildren(frag);
}

function openChapterPanel(bookId) {
  const book = data.books.get(bookId);
  if (!book) return;
  el('chapterPanelTitle').textContent = book.ko;

  const grid = el('chapterGrid');
  const frag = document.createDocumentFragment();
  for (let c = 1; c <= book.chapters; c++) {
    const cell = document.createElement('button');
    cell.className = 'chapter-cell' + (bookId === state.bookId && c === state.chapter ? ' is-current' : '');
    cell.dataset.chapter = String(c);
    cell.dataset.book = bookId;
    cell.textContent = String(c);
    frag.appendChild(cell);
  }
  grid.replaceChildren(frag);
  el('chapterPanel').hidden = false;
  grid.querySelector('.is-current')?.scrollIntoView({ block: 'center' });
}

const closeChapterPanel = () => { el('chapterPanel').hidden = true; };

function closeSidebar() {
  document.body.classList.remove('nav-open');
  el('sidebarScrim').hidden = true;
  el('navToggle').setAttribute('aria-expanded', 'false');
}

/* ── Column headers ────────────────────────────────────────────────────── */

function applyGridVars() {
  const wrap = el('gridWrap');
  wrap.style.setProperty('--grid-cols', `repeat(${state.langs.length}, minmax(0, 1fr))`);
  wrap.style.setProperty('--num-w', '2.6rem');
  wrap.style.setProperty('--col-gap', state.langs.length > 3 ? '16px' : '26px');
  wrap.dataset.cols = String(state.langs.length);
}

function renderColumnHead() {
  const head = el('colHead');
  const frag = document.createDocumentFragment();

  // Spacer aligning the header row with the verse-number gutter.
  frag.appendChild(document.createElement('div'));

  for (const id of state.langs) {
    const t = data.translations.get(id);
    const chip = document.createElement('div');
    chip.className = 'col-chip';
    chip.innerHTML = `<b></b><span></span>${
      state.langs.length > 1
        ? `<button class="col-drop" data-drop="${id}" aria-label="${t.label} 컬럼 닫기" title="닫기">${ICON.close}</button>`
        : ''
    }`;
    $('b', chip).textContent = t.label;
    $('span', chip).textContent = t.full;
    frag.appendChild(chip);
  }
  head.replaceChildren(frag);

  const summary = state.langs.map((id) => data.translations.get(id).label).join(' · ');
  el('transSummary').textContent = summary;
  el('transOpen').title = `대조 중: ${summary}`;
}

/* ── Reader ────────────────────────────────────────────────────────────── */

function showSkeleton() {
  const grid = el('verseGrid');
  const rows = Array.from({ length: 14 }, () => '<div></div>').join('');
  grid.innerHTML = `<div class="skeleton">${rows}</div>`;
  el('chapterFoot').replaceChildren();
}

async function renderChapter({ scrollTo = null, keepScroll = false } = {}) {
  const token = ++renderToken;
  const book = data.books.get(state.bookId);
  clampChapter();

  updateCrumbs();
  applyGridVars();
  renderColumnHead();
  markCurrentBook();

  const scrollTop = keepScroll ? el('gridWrap').scrollTop : 0;
  const needsFetch = !state.langs.every((id) => data.isChapterHot(id, book.n));
  if (needsFetch) showSkeleton();

  let chapters, xrefs;
  try {
    [chapters, xrefs] = await Promise.all([
      Promise.all(state.langs.map((id) => data.getChapter(id, book.n, state.chapter))),
      data.getXrefBook(book.n).catch(() => ({})),
    ]);
  } catch (err) {
    if (token !== renderToken) return;
    el('verseGrid').innerHTML =
      '<div class="pal-empty">본문을 불러오지 못했습니다.<br />네트워크를 확인한 뒤 새로고침해 주세요.</div>';
    console.error(err);
    return;
  }
  if (token !== renderToken) return;

  currentChapters = new Map(state.langs.map((id, i) => [id, chapters[i]]));
  currentXrefs = xrefs || {};
  currentVerseCount = Math.max(0, ...chapters.map((c) => c.length));

  selection.clear();
  lastSelectedVerse = null;
  updateDock();

  const frag = document.createDocumentFragment();
  for (let v = 1; v <= currentVerseCount; v++) {
    frag.appendChild(buildVerseRow(v, chapters));
  }
  el('verseGrid').replaceChildren(frag);
  renderChapterFoot();

  const wrap = el('gridWrap');
  if (keepScroll) wrap.scrollTop = scrollTop;
  else wrap.scrollTop = 0;

  const target = scrollTo ?? state.targetVerse;
  if (target) {
    state.targetVerse = null;
    requestAnimationFrame(() => flashVerse(target));
  }

  savePrefs();
  data.prefetchNeighbours(state.langs, book.n);
}

function buildVerseRow(verseNumber, chapters) {
  const row = document.createElement('div');
  row.className = 'verse-row';
  row.dataset.verse = String(verseNumber);

  const hasXrefs = Boolean(currentXrefs[`${state.chapter}.${verseNumber}`]?.length);
  const gutter = document.createElement('div');
  gutter.className = 'verse-gutter';
  gutter.innerHTML =
    `<span class="verse-num">${verseNumber}</span>` +
    `<button class="xref-btn" data-verse="${verseNumber}" data-empty="${hasXrefs ? '0' : '1'}" ` +
    `aria-label="${verseNumber}절 관련 성구" tabindex="-1">${ICON.link}</button>`;
  row.appendChild(gutter);

  state.langs.forEach((id, i) => {
    const trans = data.translations.get(id);
    const cell = document.createElement('div');
    cell.className = 'verse-cell';
    cell.dataset.lang = trans.lang;
    cell.dataset.label = trans.label; // surfaced as a caption in the stacked mobile layout
    cell.textContent = chapters[i][verseNumber - 1] || '';
    row.appendChild(cell);
  });
  return row;
}

function renderChapterFoot() {
  const foot = el('chapterFoot');
  const prev = neighbourChapter(-1);
  const next = neighbourChapter(1);
  const frag = document.createDocumentFragment();

  const make = (target, dir) => {
    const btn = document.createElement('button');
    btn.className = 'foot-btn' + (dir > 0 ? ' right' : '');
    btn.dataset.book = target.bookId;
    btn.dataset.chapter = String(target.chapter);
    const label = `${data.books.get(target.bookId).ko} ${target.chapter}장`;
    btn.innerHTML = dir < 0
      ? `${ICON.arrowL}<span>이전 · <b></b></span>`
      : `<span>다음 · <b></b></span>${ICON.arrowR}`;
    $('b', btn).textContent = label;
    return btn;
  };

  if (prev) frag.appendChild(make(prev, -1));
  if (next) frag.appendChild(make(next, 1));
  foot.replaceChildren(frag);
}

/** Chapter `delta` steps away, rolling over book boundaries. */
function neighbourChapter(delta) {
  const book = data.books.get(state.bookId);
  const target = state.chapter + delta;
  if (target >= 1 && target <= book.chapters) return { bookId: book.id, chapter: target };

  const nextBook = data.booksByNumber.get(book.n + delta);
  if (!nextBook) return null;
  return { bookId: nextBook.id, chapter: delta > 0 ? 1 : nextBook.chapters };
}

function updateCrumbs() {
  const book = data.books.get(state.bookId);
  $('span', el('crumbBook')).textContent = book.ko;
  $('span', el('crumbChapter')).textContent = `${state.chapter}장`;
  document.title = `${book.ko} ${state.chapter}장 · VerseFlow`;
}

function markCurrentBook() {
  $$('.book-item').forEach((b) => b.classList.toggle('is-current', b.dataset.book === state.bookId));
}

function flashVerse(verseNumber) {
  const row = el('verseGrid').querySelector(`.verse-row[data-verse="${verseNumber}"]`);
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.classList.remove('is-target');
  void row.offsetWidth; // restart the CSS animation
  row.classList.add('is-target');
}

/** Central navigation entry point. */
function goto(bookId, chapter, verse = null, { push = false } = {}) {
  const changed = bookId !== state.bookId;
  state.bookId = bookId;
  state.chapter = chapter;
  clampChapter();

  if (!changed && !document.querySelector('.skeleton') && verse && sameChapterOnScreen(bookId, chapter)) {
    flashVerse(verse);
    syncUrl({ verse, replace: !push });
    return;
  }
  state.targetVerse = verse;
  syncUrl({ verse, replace: !push });
  renderChapter();
  if (changed) renderBookList();
  closeChapterPanel();
  closeSidebar();
}

function sameChapterOnScreen(bookId, chapter) {
  return bookId === state.bookId && chapter === state.chapter && currentVerseCount > 0;
}

function step(delta) {
  const target = neighbourChapter(delta);
  if (!target) return;
  goto(target.bookId, target.chapter);
}

/* ── Selection & copy dock ─────────────────────────────────────────────── */

function setSelected(verseNumber, on) {
  const row = el('verseGrid').querySelector(`.verse-row[data-verse="${verseNumber}"]`);
  if (on) selection.add(verseNumber);
  else selection.delete(verseNumber);
  row?.classList.toggle('is-selected', on);
}

function selectRange(from, to) {
  const [a, b] = from <= to ? [from, to] : [to, from];
  for (let v = a; v <= b; v++) setSelected(v, true);
}

function clearSelection() {
  selection.clear();
  lastSelectedVerse = null;
  $$('.verse-row.is-selected').forEach((r) => r.classList.remove('is-selected'));
  updateDock();
}

function updateDock() {
  const dock = el('dock');
  if (!selection.size) {
    dock.hidden = true;
    return;
  }
  dock.hidden = false;
  el('dockCount').textContent = String(selection.size);

  const sorted = [...selection].sort((a, b) => a - b);
  const runs = refs.groupRuns(sorted);
  const book = data.books.get(state.bookId);
  const label = `${book.ko} ${refs.formatRunList(state.chapter, runs)}`;
  const trans = state.langs.map((id) => data.translations.get(id).label).join(' + ');
  el('dockRef').textContent = `${label} · ${trans}`;
}

async function doCopy() {
  if (!selection.size) return;
  const text = buildClipboardText({
    bookId: state.bookId,
    chapter: state.chapter,
    verses: [...selection],
    langs: state.langs,
    chapters: currentChapters,
    format: copyFormat,
  });
  const ok = await copyText(text);
  toast(ok ? `${selection.size}절 복사 완료 · 붙여넣기 준비됨` : '복사에 실패했습니다', ICON.quote);
}

/* ── Cross-reference hover popup ───────────────────────────────────────── */

let xrefTimer = null;
let xrefHideTimer = null;
let xrefAnchor = null;

function scheduleXref(button) {
  clearTimeout(xrefHideTimer);
  if (xrefAnchor === button) return;
  clearTimeout(xrefTimer);
  xrefTimer = setTimeout(() => openXref(button), 110);
}

function scheduleXrefHide() {
  clearTimeout(xrefTimer);
  clearTimeout(xrefHideTimer);
  xrefHideTimer = setTimeout(closeXref, 220);
}

function closeXref() {
  el('xrefPop').hidden = true;
  xrefAnchor?.classList.remove('is-open');
  xrefAnchor = null;
}

async function openXref(button) {
  const verse = Number(button.dataset.verse);
  const list = currentXrefs[`${state.chapter}.${verse}`] || [];
  if (!list.length) return;

  xrefAnchor?.classList.remove('is-open');
  xrefAnchor = button;
  button.classList.add('is-open');

  const pop = el('xrefPop');
  el('xrefTitle').textContent = `${refs.displayRef(state.bookId, state.chapter, verse)} 관련 성구 ${list.length}`;
  el('xrefBody').innerHTML = '<div class="xref-loading">불러오는 중…</div>';
  pop.hidden = false;
  positionXref(button);

  // Preview text comes from the first column so the popup speaks the user's language.
  const previewTrans = state.langs[0];
  const items = await Promise.all(
    list.map(async ([bookN, chapter, from, to]) => {
      const target = data.booksByNumber.get(bookN);
      if (!target) return null;
      let text = '';
      try {
        const verses = await data.getChapter(previewTrans, bookN, chapter);
        const end = to || from;
        text = verses.slice(from - 1, end).join(' ');
      } catch { /* preview is optional */ }
      return { target, chapter, from, to: to || from, text };
    })
  );

  if (xrefAnchor !== button) return; // the pointer moved on while we fetched

  const frag = document.createDocumentFragment();
  for (const item of items) {
    if (!item) continue;
    const btn = document.createElement('button');
    btn.className = 'xref-item';
    btn.dataset.book = item.target.id;
    btn.dataset.chapter = String(item.chapter);
    btn.dataset.verse = String(item.from);
    btn.innerHTML = `<span class="xr-ref"><span></span>${ICON.jump}</span><span class="xr-text"></span>`;
    $('.xr-ref span', btn).textContent = refs.displayRef(
      item.target.id, item.chapter, item.from, item.to
    );
    $('.xr-text', btn).textContent = item.text || '—';
    frag.appendChild(btn);
  }
  el('xrefBody').replaceChildren(
    frag.childNodes.length ? frag : Object.assign(document.createElement('div'), {
      className: 'xref-none', textContent: '관련 성구가 없습니다',
    })
  );
  positionXref(button);
}

function positionXref(button) {
  const pop = el('xrefPop');
  const anchor = button.getBoundingClientRect();
  const box = pop.getBoundingClientRect();
  const margin = 10;

  let left = anchor.right + 12;
  if (left + box.width > innerWidth - margin) left = Math.max(margin, anchor.left - box.width - 12);

  let top = anchor.top - 8;
  if (top + box.height > innerHeight - margin) top = Math.max(margin, innerHeight - box.height - margin);

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

/* ── Translation picker ────────────────────────────────────────────────── */

function renderTransGrid() {
  const grid = el('transGrid');
  const frag = document.createDocumentFragment();
  for (const t of data.manifest.translations) {
    const order = state.langs.indexOf(t.id);
    const card = document.createElement('button');
    card.className = 'trans-card' + (order >= 0 ? ' is-on' : '');
    card.dataset.trans = t.id;
    card.innerHTML =
      `<span class="trans-tick">${ICON.check}</span>` +
      `<span class="trans-info"><span class="trans-label"><span class="tl-name"></span>` +
      `<span class="trans-lang">${t.lang.toUpperCase()}</span></span>` +
      `<span class="trans-full"></span></span>` +
      (order >= 0 ? `<span class="trans-order">${order + 1}</span>` : '');
    $('.tl-name', card).textContent = t.label;
    $('.trans-full', card).textContent = t.full;
    frag.appendChild(card);
  }
  grid.replaceChildren(frag);
}

function toggleTranslation(id) {
  const at = state.langs.indexOf(id);
  if (at >= 0) {
    if (state.langs.length === 1) {
      toast('최소 한 개의 번역본은 열려 있어야 합니다');
      return;
    }
    state.langs.splice(at, 1);
  } else {
    if (state.langs.length >= 6) {
      toast('최대 6개까지 대조할 수 있습니다');
      return;
    }
    state.langs.push(id);
  }
  state.columns = state.langs.length;
  renderTransGrid();
  savePrefs();
  syncUrl();
  renderChapter({ keepScroll: true });
}

/* ── Command palette ───────────────────────────────────────────────────── */

let paletteItems = [];
let paletteActive = 0;
let paletteTimer = null;
let paletteRun = 0;

function openPalette(initial = '') {
  const overlay = el('omniOverlay');
  overlay.hidden = false;
  const input = el('omniInput');
  input.value = initial;
  input.focus();
  input.select();
  runPalette();
}

function closePalette() {
  el('omniOverlay').hidden = true;
  el('omniBadge').textContent = '';
}

function paletteEmpty(html) {
  el('omniResults').innerHTML = `<div class="pal-empty">${html}</div>`;
  paletteItems = [];
}

function runPalette() {
  clearTimeout(paletteTimer);
  const query = el('omniInput').value.trim();
  const badge = el('omniBadge');

  if (!query) {
    badge.textContent = '';
    paletteEmpty(
      '구절 주소나 키워드를 입력하세요<br /><br />' +
      '<code>요 3:16</code> <code>창 1</code> <code>jn 3:16-18</code> <code>고전 13</code><br />' +
      '<code>사랑</code> <code>"독생자를 주셨으니"</code>'
    );
    return;
  }

  const parsed = refs.parseReference(query);
  const primary = state.langs[0];
  const primaryLabel = data.translations.get(primary).label;

  // Reference hits render immediately; the keyword scan is debounced.
  const immediate = [];
  if (parsed) {
    immediate.push({
      kind: 'goto',
      icon: ICON.jump,
      title: refs.displayRef(parsed.book.id, parsed.chapter, parsed.verse, parsed.endVerse),
      note: '바로가기',
      book: parsed.book.id,
      chapter: parsed.chapter,
      verse: parsed.verse,
    });
  }
  for (const book of refs.suggestBooks(query, parsed ? 3 : 6)) {
    if (parsed && book.id === parsed.book.id) continue;
    immediate.push({
      kind: 'book',
      icon: ICON.book,
      title: `${book.ko} 1장`,
      note: `${book.en} · ${book.chapters}장`,
      book: book.id,
      chapter: 1,
      verse: null,
    });
  }

  badge.textContent = primaryLabel;
  paintPalette(immediate, null);

  paletteTimer = setTimeout(async () => {
    const run = ++paletteRun;
    if (query.replace(/\s/g, '').length < 2) return;

    if (!searchIndex.isReady(primary)) {
      badge.textContent = '본문 준비 중 0%';
      await searchIndex.ensureCorpus(primary, (done, total) => {
        if (run === paletteRun) badge.textContent = `본문 준비 중 ${Math.round((done / total) * 100)}%`;
      });
      if (run !== paletteRun) return;
      badge.textContent = primaryLabel;
    }

    const found = searchIndex.search(primary, query, { limit: 60 });
    if (run !== paletteRun) return;

    const results = found.results.map((r) => ({
      kind: 'verse',
      icon: ICON.quote,
      title: refs.displayRef(r.book.id, r.chapter, r.verse),
      html: searchIndex.highlight(searchIndex.snippet(r.text, query), query),
      book: r.book.id,
      chapter: r.chapter,
      verse: r.verse,
    }));
    badge.textContent = found.total ? `${found.total.toLocaleString()}절 · ${primaryLabel}` : primaryLabel;
    paintPalette(immediate, results, found.truncated);
  }, 190);
}

function paintPalette(immediate, results, truncated = false) {
  const box = el('omniResults');
  paletteItems = [];
  const frag = document.createDocumentFragment();

  const addGroup = (label) => {
    const h = document.createElement('div');
    h.className = 'pal-group';
    h.textContent = label;
    frag.appendChild(h);
  };

  const addItem = (item) => {
    const index = paletteItems.length;
    paletteItems.push(item);
    const btn = document.createElement('button');
    btn.className = 'pal-item' + (index === 0 ? ' is-active' : '');
    btn.dataset.index = String(index);
    btn.innerHTML =
      `<span class="pal-icon">${item.icon}</span>` +
      `<span class="pal-main"><span class="pal-title"><span class="pt"></span><small></small></span>` +
      `<span class="pal-sub"></span></span><span class="pal-enter">↵</span>`;
    $('.pt', btn).textContent = item.title;
    $('small', btn).textContent = item.note || '';
    const sub = $('.pal-sub', btn);
    if (item.html) sub.innerHTML = item.html;
    else sub.remove();
    frag.appendChild(btn);
  };

  if (immediate.length) {
    addGroup('바로가기');
    immediate.forEach(addItem);
  }

  if (results === null) {
    if (!immediate.length) {
      box.replaceChildren(frag);
      paletteEmpty('본문을 검색하는 중…');
      return;
    }
  } else if (results.length) {
    addGroup(`본문 검색${truncated ? ' (상위 60절)' : ''}`);
    results.forEach(addItem);
  } else if (!immediate.length) {
    box.replaceChildren(frag);
    paletteEmpty('일치하는 구절이 없습니다.<br />다른 낱말이나 <code>요 3:16</code> 형식의 주소를 입력해 보세요.');
    return;
  }

  paletteActive = 0;
  box.replaceChildren(frag);
  box.scrollTop = 0;
}

function movePalette(delta) {
  if (!paletteItems.length) return;
  paletteActive = (paletteActive + delta + paletteItems.length) % paletteItems.length;
  const nodes = $$('.pal-item', el('omniResults'));
  nodes.forEach((n, i) => n.classList.toggle('is-active', i === paletteActive));
  nodes[paletteActive]?.scrollIntoView({ block: 'nearest' });
}

function activatePalette(index, newTab = false) {
  const item = paletteItems[index];
  if (!item) return;
  if (newTab) {
    window.open(urlFor(item.book, item.chapter, item.verse), '_blank', 'noopener');
    return;
  }
  closePalette();
  goto(item.book, item.chapter, item.verse, { push: true });
}

/* ── Overlays ──────────────────────────────────────────────────────────── */

function closeAllOverlays() {
  for (const id of ['omniOverlay', 'transOverlay', 'helpOverlay']) el(id).hidden = true;
  el('omniBadge').textContent = '';
}

const anyOverlayOpen = () =>
  ['omniOverlay', 'transOverlay', 'helpOverlay'].some((id) => !el(id).hidden);

function renderCredits() {
  const list = el('creditList');
  const frag = document.createDocumentFragment();
  for (const t of data.manifest.translations) {
    const li = document.createElement('li');
    li.textContent = `${t.label} — ${t.full} (${t.license})`;
    frag.appendChild(li);
  }
  list.replaceChildren(frag);
}

/* ── Events ────────────────────────────────────────────────────────────── */

function bindEvents() {
  // — sidebar —
  el('navToggle').addEventListener('click', () => {
    const open = !document.body.classList.contains('nav-open');
    document.body.classList.toggle('nav-open', open);
    el('sidebarScrim').hidden = !open;
    el('navToggle').setAttribute('aria-expanded', String(open));
  });
  el('sidebarScrim').addEventListener('click', closeSidebar);

  $$('.side-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      sidebarTestament = tab.dataset.testament;
      $$('.side-tab').forEach((t) => {
        const on = t === tab;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', String(on));
      });
      el('bookFilter').value = '';
      renderBookList();
    });
  });

  el('bookFilter').addEventListener('input', renderBookList);
  el('bookFilter').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const first = $('.book-item', el('bookList'));
    if (first) openChapterPanel(first.dataset.book);
  });

  el('bookList').addEventListener('click', (e) => {
    const item = e.target.closest('.book-item');
    if (item) openChapterPanel(item.dataset.book);
  });

  el('chapterBack').addEventListener('click', closeChapterPanel);
  el('chapterGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('.chapter-cell');
    if (cell) goto(cell.dataset.book, Number(cell.dataset.chapter), null, { push: true });
  });

  // — reader chrome —
  el('crumbBook').addEventListener('click', () => {
    document.body.classList.add('nav-open');
    el('sidebarScrim').hidden = innerWidth > 900;
    el('bookFilter').value = '';
    sidebarTestament = data.books.get(state.bookId).testament;
    $$('.side-tab').forEach((t) => t.classList.toggle('is-active', t.dataset.testament === sidebarTestament));
    renderBookList();
    closeChapterPanel();
    $(`.book-item[data-book="${state.bookId}"]`, el('bookList'))?.scrollIntoView({ block: 'center' });
  });
  el('crumbChapter').addEventListener('click', () => {
    document.body.classList.add('nav-open');
    el('sidebarScrim').hidden = innerWidth > 900;
    openChapterPanel(state.bookId);
  });

  el('prevChapter').addEventListener('click', () => step(-1));
  el('nextChapter').addEventListener('click', () => step(1));
  el('chapterFoot').addEventListener('click', (e) => {
    const btn = e.target.closest('.foot-btn');
    if (btn) goto(btn.dataset.book, Number(btn.dataset.chapter), null, { push: true });
  });

  el('fontUp').addEventListener('click', () => {
    state.fontScale = Math.min(1.7, state.fontScale + 0.08);
    applyFontScale(); savePrefs();
  });
  el('fontDown').addEventListener('click', () => {
    state.fontScale = Math.max(0.8, state.fontScale - 0.08);
    applyFontScale(); savePrefs();
  });
  el('selectAll').addEventListener('click', selectWholeChapter);

  el('colHead').addEventListener('click', (e) => {
    const drop = e.target.closest('.col-drop');
    if (drop) toggleTranslation(drop.dataset.drop);
  });

  bindVerseInteractions();

  // — dock —
  $$('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      copyFormat = btn.dataset.format;
      $$('.seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });
  el('dockClear').addEventListener('click', clearSelection);
  el('dockCopy').addEventListener('click', doCopy);

  // — palette —
  el('omniOpen').addEventListener('click', () => openPalette());
  el('omniInput').addEventListener('input', runPalette);
  el('omniInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); activatePalette(paletteActive, e.ctrlKey || e.metaKey); }
  });
  el('omniResults').addEventListener('click', (e) => {
    const item = e.target.closest('.pal-item');
    if (item) activatePalette(Number(item.dataset.index), e.ctrlKey || e.metaKey);
  });
  el('omniResults').addEventListener('mousemove', (e) => {
    const item = e.target.closest('.pal-item');
    if (!item) return;
    const index = Number(item.dataset.index);
    if (index === paletteActive) return;
    paletteActive = index;
    $$('.pal-item', el('omniResults')).forEach((n, i) => n.classList.toggle('is-active', i === index));
  });

  // — sheets —
  el('transOpen').addEventListener('click', () => { renderTransGrid(); el('transOverlay').hidden = false; });
  el('transClose').addEventListener('click', () => { el('transOverlay').hidden = true; });
  el('transDone').addEventListener('click', () => { el('transOverlay').hidden = true; });
  el('transGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.trans-card');
    if (card) toggleTranslation(card.dataset.trans);
  });

  el('helpOpen').addEventListener('click', () => { el('helpOverlay').hidden = false; });
  el('helpClose').addEventListener('click', () => { el('helpOverlay').hidden = true; });

  for (const id of ['omniOverlay', 'transOverlay', 'helpOverlay']) {
    el(id).addEventListener('mousedown', (e) => { if (e.target === el(id)) el(id).hidden = true; });
  }

  el('themeToggle').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(); savePrefs();
  });

  // — cross-reference popup —
  const pop = el('xrefPop');
  pop.addEventListener('mouseenter', () => clearTimeout(xrefHideTimer));
  pop.addEventListener('mouseleave', scheduleXrefHide);
  pop.addEventListener('click', (e) => {
    const item = e.target.closest('.xref-item');
    if (!item) return;
    // The spec's core promise: the new tab inherits the whole column setup.
    window.open(
      urlFor(item.dataset.book, Number(item.dataset.chapter), Number(item.dataset.verse)),
      '_blank',
      'noopener'
    );
    closeXref();
  });
  el('gridWrap').addEventListener('scroll', () => { if (xrefAnchor) closeXref(); }, { passive: true });

  // — history —
  addEventListener('popstate', () => {
    applyUrl();
    renderChapter();
    renderBookList();
  });

  addEventListener('keydown', onGlobalKey);
  addEventListener('resize', () => { if (xrefAnchor) positionXref(xrefAnchor); });
}

/* ── Verse pointer interactions (click, shift-click, drag range) ───────── */

function bindVerseInteractions() {
  const grid = el('verseGrid');
  let anchor = null;
  let dragging = false;
  let baseSelection = null;

  grid.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.xref-btn')) return;
    const row = e.target.closest('.verse-row');
    if (!row) return;

    anchor = Number(row.dataset.verse);
    dragging = false;
    baseSelection = e.ctrlKey || e.metaKey ? new Set(selection) : null;

    // Shift-click natively extends the *text* selection, which would then look
    // like "the user is selecting text" and suppress our range handling.
    if (e.shiftKey) {
      e.preventDefault();
      getSelection()?.removeAllRanges();
    }
  });

  grid.addEventListener('pointermove', (e) => {
    if (anchor === null || !(e.buttons & 1)) return;
    const row = e.target.closest?.('.verse-row');
    if (!row) return;
    const verse = Number(row.dataset.verse);
    if (!dragging && verse === anchor) return;

    if (!dragging) {
      dragging = true;
      grid.style.userSelect = 'none';
      getSelection()?.removeAllRanges();
      // A drag always starts a fresh range unless Ctrl is held to add to it.
      if (!baseSelection) clearSelection();
    }
    // Re-project the range from scratch so shrinking the drag deselects.
    selection.clear();
    $$('.verse-row.is-selected', grid).forEach((r) => r.classList.remove('is-selected'));
    if (baseSelection) for (const v of baseSelection) setSelected(v, true);
    selectRange(anchor, verse);
    updateDock();
  });

  const finish = (e) => {
    if (anchor === null) return;
    const startedAt = anchor;
    const wasDragging = dragging;
    anchor = null;
    dragging = false;
    grid.style.userSelect = '';

    if (wasDragging) {
      lastSelectedVerse = Number(e.target.closest?.('.verse-row')?.dataset.verse) || startedAt;
      updateDock();
      return;
    }

    // A plain click — but never steal a real text selection the user just made.
    if (!e.shiftKey && String(getSelection() || '').length > 1) return;
    const row = e.target.closest?.('.verse-row');
    if (!row || Number(row.dataset.verse) !== startedAt) return;

    if (e.shiftKey && lastSelectedVerse !== null) {
      selectRange(lastSelectedVerse, startedAt);
    } else {
      const on = !selection.has(startedAt);
      if (!on || !(e.ctrlKey || e.metaKey)) {
        // Plain click on an unselected verse in a multi-selection replaces it.
        if (on && selection.size && !e.ctrlKey && !e.metaKey) clearSelection();
      }
      setSelected(startedAt, on);
    }
    lastSelectedVerse = startedAt;
    updateDock();
  };

  grid.addEventListener('pointerup', finish);
  grid.addEventListener('pointercancel', () => { anchor = null; dragging = false; grid.style.userSelect = ''; });

  // Hover-to-open cross references — no click required, per the spec.
  grid.addEventListener('mouseover', (e) => {
    const btn = e.target.closest('.xref-btn');
    if (btn && btn.dataset.empty !== '1') scheduleXref(btn);
    else if (xrefAnchor && !e.target.closest('.xref-pop')) scheduleXrefHide();
  });
  grid.addEventListener('mouseleave', scheduleXrefHide);
  grid.addEventListener('click', (e) => {
    // Touch devices have no hover: tapping the icon opens the same popup.
    const btn = e.target.closest('.xref-btn');
    if (btn && btn.dataset.empty !== '1') openXref(btn);
  });
}

function selectWholeChapter() {
  clearSelection();
  for (let v = 1; v <= currentVerseCount; v++) setSelected(v, true);
  lastSelectedVerse = currentVerseCount;
  updateDock();
}

/* ── Keyboard ──────────────────────────────────────────────────────────── */

function onGlobalKey(e) {
  const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable;
  const mod = e.ctrlKey || e.metaKey;

  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (el('omniOverlay').hidden) openPalette(el('omniInput').value);
    else closePalette();
    return;
  }

  if (e.key === 'Escape') {
    if (anyOverlayOpen()) { closeAllOverlays(); return; }
    if (!el('xrefPop').hidden) { closeXref(); return; }
    if (selection.size) { clearSelection(); return; }
    if (document.body.classList.contains('nav-open')) closeSidebar();
    return;
  }

  if (mod && e.key.toLowerCase() === 'c' && selection.size && !typing) {
    // Let a genuine text selection win; otherwise copy the chosen verses.
    if (String(getSelection() || '').length > 1) return;
    e.preventDefault();
    doCopy();
    return;
  }

  if (mod && e.key.toLowerCase() === 'a' && !typing && !anyOverlayOpen()) {
    e.preventDefault();
    selectWholeChapter();
    return;
  }

  if (typing || anyOverlayOpen()) return;

  if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  else if (e.key === 't' || e.key === 'T') {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(); savePrefs();
  } else if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
    el('helpOverlay').hidden = false;
  } else if (e.key === '/') {
    e.preventDefault();
    openPalette();
  }
}

/* ── Service worker ────────────────────────────────────────────────────── */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker
    .register(new URL('../../sw.js', import.meta.url), { scope: './' })
    .catch(() => { /* offline caching is a bonus, not a requirement */ });
}

/* ── Boot ──────────────────────────────────────────────────────────────── */

async function boot() {
  loadPrefs();
  applyTheme();
  applyFontScale();

  try {
    await data.init();
  } catch (err) {
    el('boot').innerHTML =
      '<div style="text-align:center;max-width:34ch;line-height:1.7">' +
      '성경 데이터를 찾을 수 없습니다.<br />' +
      '<code>node tools/build-data.mjs</code> 를 실행한 뒤 다시 열어 주세요.</div>';
    console.error(err);
    return;
  }

  refs.buildIndex();
  applyUrl();

  renderBookList();
  renderCredits();
  bindEvents();
  await renderChapter();

  el('boot').classList.add('is-done');
  setTimeout(() => el('boot').remove(), 400);

  registerServiceWorker();
}

boot();
