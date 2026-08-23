/**
 * Clipboard formatting.
 *
 * The output is what goes straight into a slide or a manuscript, so the
 * citation is built in each translation's own language:
 *
 *   "하나님이 세상을 이처럼 사랑하사…" (요한복음 3:16 개역한글)
 *   "For God so loved the world…" (John 3:16 BSB)
 */

import { formatRef, groupRuns, formatRunList } from './refs.js';
import { bookName, translations } from './data.js';

/**
 * @param {object} args
 * @param {string} args.bookId
 * @param {number} args.chapter
 * @param {number[]} args.verses      selected verse numbers (any order)
 * @param {string[]} args.langs       translation ids, in column order
 * @param {Map<string,string[]>} args.chapters  transId -> verse text array
 * @param {'cited'|'plain'|'numbered'} args.format
 * @returns {string}
 */
export function buildClipboardText({ bookId, chapter, verses, langs, chapters, format = 'cited' }) {
  const sorted = [...new Set(verses)].sort((a, b) => a - b);
  if (!sorted.length) return '';

  const runs = groupRuns(sorted);
  const blocks = [];

  for (const transId of langs) {
    const texts = chapters.get(transId) || [];
    const trans = translations.get(transId);

    const pieces = sorted
      .map((v) => {
        const body = (texts[v - 1] || '').trim();
        if (!body) return null;
        return format === 'numbered' ? `${v} ${body}` : body;
      })
      .filter(Boolean);

    if (!pieces.length) continue;
    const body = pieces.join(' ');

    if (format === 'plain') {
      blocks.push(body);
      continue;
    }

    const name = bookName(transId, bookId);
    const citation =
      sorted.length === 1
        ? formatRef(transId, bookId, chapter, sorted[0])
        : `${name} ${formatRunList(chapter, runs)}`;

    blocks.push(`"${body}" (${citation} ${trans?.label || transId})`);
  }

  return blocks.join('\n');
}

/**
 * Copies text with a `document.execCommand` fallback for browsers that block
 * the async Clipboard API outside a secure context (e.g. plain-http intranet).
 */
export async function copyText(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
