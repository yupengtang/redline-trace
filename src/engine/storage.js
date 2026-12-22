// Confluence storage format and Jira ADF to plain text.

// Bump when toPlainText or extractRequirements reads pages differently. Pages
// are then read again without treating the difference as an edit.
export const PARSER_VERSION = 2;

const ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", deg: '°', plusmn: '±', micro: 'µ', mu: 'µ', Omega: 'Ω',
  le: '≤', ge: '≥', ne: '≠', times: '×', divide: '÷', minus: '−', middot: '·', bull: '•', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', sup2: '²', sup3: '³', frac12: '½',
};

function decodeEntities(s) {
  return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    if (code === 160) return ' ';
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const escapeMarkup = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const superscript = (s) => [...s].map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻'['0123456789+-'.indexOf(c)]).join('');

const BLOCK = 'p|li|ul|ol|tr|h[1-6]|div|table|tbody|blockquote|ac:rich-text-body|ac:task|ac:task-body|ac:layout-cell';
const BLOCK_TAG = new RegExp(`</?(?:${BLOCK})(?:\\s[^>]*)?/?>`, 'gi');
const CELL = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
const SOFT_BREAK = '\v';
const ID = '[A-Z][A-Z0-9]{1,7}(?:-[A-Z][A-Z0-9]{0,7})?-\\d{1,5}\\b';
const ID_LINE = new RegExp(`\\v(?=\\s*(?:[-*•]\\s*)?\\[?${ID})`, 'g');
// Inside a cell only "ID:" starts a new line: a cell may simply list IDs.
const ID_IN_CELL = new RegExp(`\\v(?=\\s*(?:[-*•]\\s*)?${ID}\\s*:)`, 'g');
const BR = /<br\s*\/?>/gi;

const cellText = (inner) => inner
  .replace(BLOCK_TAG, SOFT_BREAK)
  .replace(BR, SOFT_BREAK)
  .replace(/<[^>]+>/g, '')
  .replace(/\v[\s\v]*/g, SOFT_BREAK)
  .replace(/^\v/, '')
  .replace(ID_IN_CELL, '\n')
  .replace(/\v/g, ' ');

// Storage format as lines of text. A table row becomes "ID | statement": the
// editor wraps every cell in <p>, so block tags inside a cell become spaces.
// A <br> only starts a new line when an identifier follows it.
export function toPlainText(storage) {
  if (!storage) return '';
  const text = storage
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, s) => escapeMarkup(s))
    .replace(/\s+/g, ' ')
    // <td /> and friends, so that the pairs below match up.
    .replace(/<(t[dh]|del|s|strike|ac:[\w-]+)((?:\s[^>]*?)?)\s*\/>/gi, '<$1$2></$1>')
    // Macro settings (colours, panel titles) are not page text. A status
    // lozenge's title is.
    .replace(/<ac:structured-macro\b[^>]*ac:name="status"[^>]*>([\s\S]*?)<\/ac:structured-macro>/gi,
      (_, inner) => ` ${/<ac:parameter[^>]*ac:name="title"[^>]*>([\s\S]*?)<\/ac:parameter>/i.exec(inner)?.[1] ?? ''} `)
    .replace(/<(ac:parameter|ac:task-id|ac:task-uuid|ac:task-status)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    // Struck-out text no longer applies.
    .replace(/<(del|s|strike)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, '')
    .replace(/<time\b[^>]*datetime="([^"]*)"[^>]*>/gi, ' $1 ')
    .replace(/<sup(?:\s[^>]*)?>([-+\d]+)<\/sup>/gi, (_, s) => superscript(s))
    .replace(CELL, (_, tag, attrs, inner) => `<${tag}${attrs}>${cellText(inner)}</${tag}>`)
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, ' | ')
    .replace(BR, SOFT_BREAK)
    .replace(BLOCK_TAG, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(text)
    .replace(ID_LINE, '\n')
    .replace(/[ \t\v\u00a0]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

// Jira description (ADF) as text, enough for finding trace links.
export function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  const inline = node.type === 'paragraph' || node.type === 'heading';
  const inner = (node.content || []).map(adfText).join(inline ? '' : '\n');
  return inline ? `${inner}\n` : inner;
}
