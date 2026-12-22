// Trace graph: requirements (from Confluence) linked to Jira work items and
// tests, suspect-link detection, change-impact analysis and coverage gaps.

import { classifyChange, wordDiff } from './requirements.js';

const REQ_ID = '[A-Z][A-Z0-9]{1,7}(?:-[A-Z][A-Z0-9]{0,7})?-\\d{1,5}(?!\\d)';
// IDs after a verb may be separated by commas, "and", slashes or spaces, or
// stand alone on the lines below it (a bullet list).
const NEXT_ID = `(?:(?:[ \\t]*(?:[,;/&]|\\band\\b))+[ \\t]*|[ \\t]+)${REQ_ID}|\\s*\\n\\s*(?:[-*•]\\s*)?${REQ_ID}(?=[ \\t]*[.,;]?[ \\t]*(?:\\n|$))`;
const VERB_RE = new RegExp(`\\b(implements|implement|realizes|verifies|verify|tests|validates|mitigates|controls)\\s*:?\\s+(?:[-*•]\\s*)?(${REQ_ID}(?:${NEXT_ID})*)`, 'gi');
// Standards and algorithms that look like requirement IDs.
const NOT_AN_ID = /^(?:SHA|UTF|AES|RSA|CRC|MD|ISO|IEC|IEEE|EN|RFC|RS|USB|CVE)-/;
const LABEL_RE = new RegExp(`^(implements|verifies|mitigates)[:_](${REQ_ID})$`, 'i');

const REL = {
  implements: 'implements', implement: 'implements', realizes: 'implements',
  verifies: 'verifies', verify: 'verifies', tests: 'verifies', validates: 'verifies',
  mitigates: 'mitigates', controls: 'mitigates',
};

const TEST_TYPES = /^(test|test case|test execution|verification|xray test)$/i;

// Extract trace links from a Jira issue's summary, description text and labels.
// Returns [{rel, target}] without duplicates. An ID typed in lower case only
// counts if `isKnown` recognises it, so "verify srs-9 later" adds no unknown ID.
export function parseTraces(issue, isKnown = () => false) {
  const seen = new Set();
  const out = [];
  const add = (rel, target) => {
    const k = `${rel}:${target}`;
    if (!seen.has(k)) { seen.add(k); out.push({ rel, target }); }
  };
  const text = `${issue.summary || ''}\n${issue.description || ''}`;
  for (const m of text.matchAll(VERB_RE)) {
    const rel = REL[m[1].toLowerCase()];
    for (const written of m[2].match(new RegExp(REQ_ID, 'gi')) || []) {
      const id = written.toUpperCase();
      if (isKnown(id) || (written === id && !NOT_AN_ID.test(id))) add(rel, id);
    }
  }
  for (const label of issue.labels || []) {
    const m = LABEL_RE.exec(label);
    if (m) add(REL[m[1].toLowerCase()], m[2].toUpperCase());
  }
  // Bare IDs in a test's summary ("SRS-012 occlusion stop time") count as verifies.
  if (TEST_TYPES.test(issue.type || '') && !out.length) {
    for (const id of (issue.summary || '').match(new RegExp(`\\b${REQ_ID}\\b`, 'g')) || []) add('verifies', id);
  }
  return out;
}

// Build the graph.
// reqs:   Map<id, {id, kind, text, refs, rev, pageId?, changedAt?, lastChange?}>
// issues: [{key, summary, type, status, done, traces, confirmed: {reqId: rev}}]
export function buildGraph(reqs, issues) {
  const links = [];
  for (const issue of issues) {
    for (const t of issue.traces) {
      const req = reqs.get(t.target);
      const confirmedRev = issue.confirmed?.[t.target] ?? 0;
      links.push({
        from: issue.key,
        to: t.target,
        rel: t.rel,
        dangling: !req,
        confirmedRev,
        suspect: !!req && confirmedRev < (req.rev ?? 1),
      });
    }
  }
  // Requirement-to-requirement links come from references in the statement:
  // a risk control "RC-4: ... mitigates HAZ-2" derives from HAZ-2.
  const derived = [];
  for (const r of reqs.values()) for (const ref of r.refs || []) if (reqs.has(ref)) derived.push({ from: r.id, to: ref });
  return { reqs, issues: new Map(issues.map((i) => [i.key, i])), links, derived };
}

// What changed between the text a link was verified against and the text now.
// After two edits that is more than the last change.
function changeSince(req, confirmedRev) {
  const before = req.texts?.[confirmedRev];
  if (!req.lastChange || before === undefined || before === req.lastChange.before) return req.lastChange ?? null;
  const { substantive, reasons } = classifyChange(before, req.text);
  return { ...req.lastChange, before, after: req.text, reasons: substantive ? reasons : ['changed, then changed back'], diff: wordDiff(before, req.text) };
}

// Links whose requirement changed substantively after the link was last
// confirmed. Each suspect carries the change since then.
export function suspectLinks(graph) {
  return graph.links
    .filter((l) => l.suspect)
    .map((l) => {
      const req = graph.reqs.get(l.to);
      const issue = graph.issues.get(l.from);
      return { ...l, issueSummary: issue?.summary, issueType: issue?.type, change: changeSince(req, l.confirmedRev), reqRev: req.rev };
    });
}

// Everything that would need review if `id` changed: derived requirements
// (transitively), then the Jira items that implement or verify any of them.
// Returns [{node, type, depth, via}] in BFS order.
export function impactOf(graph, id) {
  if (!graph.reqs.has(id)) return [];
  const children = new Map();
  for (const d of graph.derived) {
    if (!children.has(d.to)) children.set(d.to, []);
    children.get(d.to).push(d.from);
  }
  const out = [];
  const seen = new Set([id]);
  const queue = [{ node: id, depth: 0, via: null }];
  while (queue.length) {
    const cur = queue.shift();
    for (const child of children.get(cur.node) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const item = { node: child, type: 'requirement', depth: cur.depth + 1, via: cur.node };
      out.push(item);
      queue.push(item);
    }
  }
  const reqSet = new Set([id, ...out.map((o) => o.node)]);
  const depthOf = new Map([[id, 0], ...out.map((o) => [o.node, o.depth])]);
  const issueSeen = new Set();
  for (const l of graph.links) {
    if (!reqSet.has(l.to) || issueSeen.has(`${l.from}:${l.to}`)) continue;
    issueSeen.add(`${l.from}:${l.to}`);
    out.push({ node: l.from, type: l.rel === 'verifies' ? 'verification' : 'implementation', depth: depthOf.get(l.to) + 1, via: l.to });
  }
  return out;
}

// Coverage rules (IEC 62304 5.1 / 5.7 and ISO 14971 7.2 in spirit):
//  - every software/system requirement is implemented and verified;
//  - every hazard has at least one risk control requirement that cites it;
//  - every risk control is implemented and verified (effectiveness check);
//  - a verification only counts when its test item is done and not suspect.
// Returns {rows, gaps, dangling, stats}.
export function coverage(graph) {
  const rows = [];
  const gaps = [];
  const byReq = new Map();
  for (const l of graph.links) {
    if (l.dangling) continue;
    if (!byReq.has(l.to)) byReq.set(l.to, []);
    byReq.get(l.to).push(l);
  }
  const controlsOf = new Map();
  for (const d of graph.derived) {
    if (!controlsOf.has(d.to)) controlsOf.set(d.to, []);
    controlsOf.get(d.to).push(d.from);
  }
  for (const r of graph.reqs.values()) {
    const ls = byReq.get(r.id) || [];
    const impl = ls.filter((l) => l.rel !== 'verifies');
    const ver = ls.filter((l) => l.rel === 'verifies');
    const passed = ver.filter((l) => graph.issues.get(l.from)?.done && !l.suspect);
    const suspect = ls.filter((l) => l.suspect);
    const row = {
      id: r.id, kind: r.kind, text: r.text, rev: r.rev ?? 1,
      implementedBy: impl.map((l) => l.from), verifiedBy: ver.map((l) => l.from),
      passedBy: passed.map((l) => l.from), suspect: suspect.map((l) => l.from),
      controls: controlsOf.get(r.id) || [], status: 'covered',
    };
    const problems = [];
    if (r.kind === 'hazard') {
      if (!row.controls.length) problems.push('no risk control cites this hazard');
    } else {
      if (!impl.length) problems.push('not implemented by any Jira item');
      if (!ver.length) problems.push('no verification item');
      else if (ver.some((l) => l.suspect)) problems.push('verification is suspect after a change');
      else if (!passed.length) problems.push('verification not passed yet');
      if (impl.some((l) => l.suspect)) problems.push('implementation is suspect after a change');
    }
    if (problems.length) gaps.push({ id: r.id, kind: r.kind, problems });
    if (suspect.length) row.status = 'suspect';
    else if (problems.length) row.status = 'gap';
    rows.push(row);
  }
  const dangling = graph.links.filter((l) => l.dangling).map((l) => ({ issue: l.from, target: l.to, rel: l.rel }));
  const stats = {
    requirements: rows.filter((r) => r.kind !== 'hazard').length,
    hazards: rows.filter((r) => r.kind === 'hazard').length,
    covered: rows.filter((r) => r.status === 'covered').length,
    gaps: gaps.length,
    suspect: rows.filter((r) => r.status === 'suspect').length,
    suspectLinks: graph.links.filter((l) => l.suspect).length,
    dangling: dangling.length,
  };
  stats.coveragePct = rows.length ? Math.round((100 * stats.covered) / rows.length) : 0;
  return { rows, gaps, dangling, stats };
}

// Apply a page diff to stored requirement state: substantive changes bump the
// requirement revision (which turns existing links suspect); editorial ones
// only update the text. `meta` describes the page, or is a function id -> meta
// when the requirements come from several pages. Returns the new Map.
export function applyDiff(stored, extracted, diff, meta = {}) {
  const metaOf = typeof meta === 'function' ? meta : () => meta;
  const next = new Map();
  const modified = new Map(diff.modified.map((m) => [m.id, m]));
  for (const [id, r] of extracted) {
    const prev = stored.get(id);
    const m = modified.get(id);
    const page = metaOf(id);
    const prevRev = prev?.rev ?? 1;
    const rev = m ? prevRev + 1 : prevRev;
    // The wording of the last ten revisions, to show what a link was verified against.
    const texts = { ...(prev ? prev.texts ?? { [prevRev]: prev.text } : {}), [rev]: r.text };
    for (const old of Object.keys(texts)) if (Number(old) <= rev - 10) delete texts[old];
    next.set(id, {
      ...r,
      pageId: page.pageId ?? prev?.pageId,
      rev,
      texts,
      lastChange: m
        ? { before: m.before, after: m.after, reasons: m.reasons, diff: m.diff, pageVersion: page.pageVersion, at: page.at }
        : prev?.lastChange ?? null,
    });
  }
  return next;
}

// Traceability matrix as CSV (one row per requirement).
export function matrixCsv(cov) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['ID', 'Kind', 'Revision', 'Statement', 'Risk controls', 'Implemented by', 'Verified by', 'Passed', 'Suspect', 'Status'];
  const lines = [head.map(esc).join(',')];
  for (const r of cov.rows) {
    lines.push([r.id, r.kind, r.rev, r.text, r.controls.join(' '), r.implementedBy.join(' '), r.verifiedBy.join(' '), r.passedBy.join(' '), r.suspect.join(' '), r.status].map(esc).join(','));
  }
  return lines.join('\n');
}
