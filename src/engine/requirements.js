// Requirement extraction and requirement-level diffing for Confluence pages.
//
// A requirement is a line (paragraph, list item or table row) that starts with
// an identifier such as "SRS-012", "REQ-SW-7", "HAZ-3" or "RC-14", followed by
// its statement. Pages come in as plain text, see toPlainText() in storage.js.

const ID_RE = /^\s*(?:[-*•]\s*)?\[?([A-Z][A-Z0-9]{1,7}(?:-[A-Z][A-Z0-9]{0,7})?-\d{1,5})\]?(?:\s*[:)|]\s*|\s*[.\-–—]\s+|\s+)(.+?)\s*$/;

const KIND_BY_PREFIX = [
  [/^(HAZ|HZ|H)-/, 'hazard'],
  [/^(RC|RCM|MIT)-/, 'riskControl'],
  [/^(SYS|SYR|URS|UN)-/, 'system'],
];

export function kindOf(id) {
  for (const [re, kind] of KIND_BY_PREFIX) if (re.test(id)) return kind;
  return 'software';
}

// Returns Map<id, {id, kind, text, refs}>. `refs` are other requirement IDs
// cited in the statement ("mitigates HAZ-3"), used as upstream trace links.
export function extractRequirements(text) {
  const out = new Map();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\s*\|\s*/g, ' | ').replace(/^\|\s*/, '');
    const m = ID_RE.exec(line);
    if (!m) continue;
    const id = m[1];
    const statement = m[2].replace(/^\|\s*/, '').replace(/\s*\|\s*$/, '').trim();
    if (!statement || out.has(id)) continue;
    const refs = [...statement.matchAll(/\b([A-Z][A-Z0-9]{1,7}(?:-[A-Z][A-Z0-9]{0,7})?-\d{1,5})\b/g)]
      .map((r) => r[1])
      .filter((r) => r !== id);
    out.set(id, { id, kind: kindOf(id), text: statement, refs: [...new Set(refs)] });
  }
  return out;
}

const MODALS = ['shall not', 'must not', 'shall', 'must', 'should', 'may', 'will'];

// "1,000" and "1000" are the same number, and so are "−5" and "-5".
const plainNumbers = (s) => s
  .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
  .replace(/[‐‑‒–—−]/g, '-')
  .replace(/(?<=\d)\s+-\s+(?=\d)/g, '-');

// Brackets only matter in intervals and formulas: [0, 5) is not (0, 5].
const BRACKETS_COUNT = /[[(]\s*-?[\d.]+\s*[,;]\s*-?[\d.]+\s*[\])]|[*×÷+=]|\s\/\s/;

// Drops case, quotes, punctuation and hyphens between words. Marks that carry
// a value stay: decimal points (0.5, .5), "1,5", "10:30", minus signs, "!=".
function normalise(s) {
  return plainNumbers(s)
    .toLowerCase()
    .replace(/[“”"'‘’`]/g, '')
    .replace(/[[\]()]/g, BRACKETS_COUNT.test(s) ? ' $& ' : ' ')
    .replace(/\.(?!\d)|(?<!\d)[,:]|[,:](?!\d)|!(?=\s|$)|[;?…]/g, ' ')
    .replace(/(?<=[a-z]{2})-(?=[a-z]{2})/g, ' ')
    .replace(/(?<!\d)\s-\s(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Same statement once "200ms" / "200 ms" and "≥ 5" / "≥5" are written alike.
const compact = (s) => normalise(s).replace(/(?<=\d) (?=[a-zµμωΩ°%])/g, '').replace(/ ?([≤≥<>=±]) ?/g, '$1');

// Case is ignored except where it changes a unit: 5 mW is not 5 MW, 10 MB is
// not 10 Mb, 5 mM is not 5 mm.
const NOT_A_UNIT = /^(?:min|mins|max|may|must|more|most|mol|mil|mils)$/i;
function unitCase(s) {
  return [...s.matchAll(/(?<=\d\s*)([A-Za-zµμΩΩ]{1,5})(?![A-Za-z])/g)].map(([u]) => {
    if (/^[kmgt]?b(?:ps|it)?$/i.test(u)) return u.replace(/^k/i, 'k');
    if (u.length < 2 || NOT_A_UNIT.test(u) || !/^m/i.test(u)) return '';
    return u[0] + (/^m$/i.test(u[1]) ? u[1] : '');
  }).join();
}

const isEditorial = (a, b) => compact(a) === compact(b) && unitCase(a) === unitCase(b);

const UNIT = '(%|°[CF]?|[a-zµ]{1,4}(?:\\/[a-z]{1,4})?)';

// Quantities in a statement ("200 ms", "65 dB", "3.5%"), ignoring digits that
// belong to identifiers such as HAZ-1.
function numbersWithUnits(s) {
  const clean = plainNumbers(s).replace(/\b[A-Z][A-Z0-9]{1,7}(?:-[A-Z][A-Z0-9]{0,7})?-\d{1,5}\b/g, ' ');
  return [...clean.matchAll(new RegExp(`(?<![\\w.])(\\d*\\.?\\d+)\\s*${UNIT}?(?![\\w])`, 'gi'))].map((m) => (m[2] ? `${m[1]} ${m[2]}` : m[1]));
}

// Multiset difference: values in a that are not matched in b.
function minus(a, b) {
  const left = [...b];
  return a.filter((x) => {
    const i = left.indexOf(x);
    if (i === -1) return true;
    left.splice(i, 1);
    return false;
  });
}

function modalOf(s) {
  const n = ` ${normalise(s)} `;
  for (const m of MODALS) if (n.includes(` ${m} `)) return m;
  return null;
}

function tokens(s) {
  return normalise(s).split(' ').filter(Boolean);
}

// Word-level LCS diff, returned as [{op: '=', '-', '+', text}].
export function wordDiff(a, b) {
  const x = a.split(/\s+/).filter(Boolean);
  const y = b.split(/\s+/).filter(Boolean);
  const n = x.length;
  const m = y.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  const push = (op, w) => {
    const last = ops[ops.length - 1];
    if (last && last.op === op) last.text += ` ${w}`;
    else ops.push({ op, text: w });
  };
  while (i < n && j < m) {
    if (x[i] === y[j]) { push('=', x[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push('-', x[i++]);
    else push('+', y[j++]);
  }
  while (i < n) push('-', x[i++]);
  while (j < m) push('+', y[j++]);
  return ops;
}

// Classify how a requirement statement changed. Editorial changes (case,
// punctuation, whitespace, quote style) do not invalidate verification;
// everything else does. Returns {substantive, reasons[]}.
export function classifyChange(before, after) {
  if (before === after) return { substantive: false, reasons: [] };
  if (isEditorial(before, after)) return { substantive: false, reasons: ['editorial'] };
  const reasons = [];
  const mb = modalOf(before);
  const ma = modalOf(after);
  if (mb !== ma) reasons.push(!mb ? `"${ma}" was added` : !ma ? `"${mb}" was removed` : `"${mb}" became "${ma}"`);
  const nb = numbersWithUnits(before);
  const na = numbersWithUnits(after);
  const gone = minus(nb, na);
  const came = minus(na, nb);
  if (gone.length || came.length) reasons.push(!gone.length ? `${came.join(', ')} was added` : !came.length ? `${gone.join(', ')} was removed` : `${gone.join(', ')} became ${came.join(', ')}`);
  const tb = new Set(tokens(before));
  const ta = new Set(tokens(after));
  // Words the reasons above already cover.
  const named = new Set([...(mb !== ma ? `${mb} ${ma}`.split(' ') : []), ...[...gone, ...came].flatMap((q) => q.toLowerCase().split(' '))]);
  const added = [...ta].filter((t) => !tb.has(t) && !/^\d/.test(t) && !named.has(t));
  const removed = [...tb].filter((t) => !ta.has(t) && !/^\d/.test(t) && !named.has(t));
  if (added.length || removed.length) {
    const quote = (ws) => ws.slice(0, 5).map((w) => `"${w}"`).join(', ') + (ws.length > 5 ? ' and more' : '');
    reasons.push(['wording changed', removed.length && `${quote(removed)} removed`, added.length && `${quote(added)} added`].filter(Boolean).join(', '));
  }
  return { substantive: true, reasons: reasons.length ? reasons : ['wording changed'] };
}

// Diff two requirement maps. Returns {added, removed, modified, editorial}.
export function diffRequirements(oldReqs, newReqs) {
  const added = [];
  const removed = [];
  const modified = [];
  const editorial = [];
  for (const [id, r] of newReqs) {
    const prev = oldReqs.get(id);
    if (!prev) { added.push(r); continue; }
    if (prev.text === r.text) continue;
    const c = classifyChange(prev.text, r.text);
    const entry = { id, kind: r.kind, before: prev.text, after: r.text, reasons: c.reasons, diff: wordDiff(prev.text, r.text) };
    (c.substantive ? modified : editorial).push(entry);
  }
  for (const [id, r] of oldReqs) if (!newReqs.has(id)) removed.push(r);
  return { added, removed, modified, editorial };
}
