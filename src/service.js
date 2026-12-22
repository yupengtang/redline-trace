// Product logic on top of the engine. All I/O goes through `deps`, so the
// same code runs against Forge APIs in production and fakes in tests:
//   deps.confluence.getPage(pageId) -> {id, title, version, body} (no author IDs: the app stores no personal data)
//   deps.jira.searchIssues(jql)     -> [{key, summary, type, labels, description, done, confirmed}]
//   deps.jira.getConfirmed(key) / deps.jira.setConfirmed(key, map) / deps.jira.comment(key, text)
//   deps.store.get(key) / deps.store.set(key, value)

import { toPlainText, PARSER_VERSION } from './engine/storage.js';
import { extractRequirements, diffRequirements } from './engine/requirements.js';
import { parseTraces, buildGraph, suspectLinks, impactOf, coverage, applyDiff, matrixCsv } from './engine/trace.js';
import { SAMPLE_PAGE_TITLE, SAMPLE_PAGE_BODY, SAMPLE_ISSUES, sampleIssueType } from './sample.js';

const k = {
  config: (p) => `config:${p}`,
  reqs: (p) => `reqs:${p}`,
  page: (p, id) => `page:${p}:${id}`,
  log: (p) => `log:${p}`,
  retired: (p) => `retired:${p}`,
  pending: (p) => `pending:${p}`,
  projects: 'projects',
};

const toMap = (obj) => new Map(Object.entries(obj || {}));
const toObj = (map) => Object.fromEntries(map);

export async function getConfig(deps, projectKey) {
  return (await deps.store.get(k.config(projectKey))) || { pageIds: [], jql: `project = ${projectKey}`, notify: true };
}

// Accepts a page ID or the page's address.
const pageIdOf = (s) => /\/pages\/(?:[a-z][\w-]*\/)*(\d+)|[?&]pageId=(\d+)/i.exec(s)?.slice(1).find(Boolean) ?? s;

export function cleanConfig(projectKey, cfg) {
  return {
    pageIds: [...new Set((cfg?.pageIds || []).map((s) => pageIdOf(String(s).trim())).filter((s) => /^\d+$/.test(s)))],
    jql: String(cfg?.jql || '').trim() || `project = ${projectKey}`,
    notify: cfg?.notify !== false,
  };
}

export async function saveConfig(deps, projectKey, cfg) {
  const clean = cleanConfig(projectKey, cfg);
  await deps.store.set(k.config(projectKey), clean);
  const projects = new Set((await deps.store.get(k.projects)) || []);
  projects.add(projectKey);
  await deps.store.set(k.projects, [...projects]);
  return clean;
}

// Re-read the configured requirement pages, compare every requirement with the
// text we hold for it, and fold substantive changes into revisions.
// Returns {events, warnings}.
//
// An ID on two pages belongs to the page listed first in Settings. IDs that
// disappear (deleted line, page taken out of Settings) are kept as "retired"
// with their revision and carry on from there if they come back, so cutting and
// pasting a line cannot clear a suspect link.
export async function syncRequirements(deps, projectKey, meta = {}) {
  const at = meta.at || new Date().toISOString();
  const cfg = await getConfig(deps, projectKey);
  const stored = toMap(await deps.store.get(k.reqs(projectKey)));
  const retired = toMap(await deps.store.get(k.retired(projectKey)));
  const warnings = [];

  const pages = await inBatches(cfg.pageIds, async (pageId) => {
    const snap = await deps.store.get(k.page(projectKey, pageId));
    let page;
    try {
      page = await deps.confluence.getPage(pageId);
    } catch (err) {
      // Keep what we know about a page we cannot read right now.
      warnings.push(`Page ${pageId} could not be read (${err.message.slice(0, 160)}). Check the page IDs in Settings.`);
      return { pageId, snap, title: snap?.title, version: snap?.version, reqs: toMap(snap?.reqs) };
    }
    const upToDate = snap && snap.version >= page.version && snap.parser === PARSER_VERSION;
    return {
      pageId, snap, title: page.title, version: page.version, save: !upToDate,
      reqs: upToDate ? toMap(snap.reqs) : extractRequirements(toPlainText(page.body)),
      // Same page version, newer parser: any difference is ours, not an edit.
      reparsed: !!snap && snap.version >= page.version && !upToDate,
    };
  });

  const current = new Map();
  const pageOf = new Map();
  for (const page of pages) {
    const skipped = [];
    for (const [id, r] of page.reqs) {
      if (current.has(id)) skipped.push(id);
      else { current.set(id, r); pageOf.set(id, page); }
    }
    if (skipped.length) {
      const names = `${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ` and ${skipped.length - 5} more` : ''}`;
      const first = pageOf.get(skipped[0]).title;
      warnings.push(`"${page.title}" repeats ${names}, already defined on "${first}". Only the copy on "${first}" is tracked.`);
    }
  }
  const known = new Map(stored);
  for (const id of current.keys()) if (!known.has(id) && retired.has(id)) known.set(id, retired.get(id));

  const diff = diffRequirements(known, current);
  diff.modified = diff.modified.filter((m) => !(pageOf.get(m.id).reparsed && stored.get(m.id)?.pageId === pageOf.get(m.id).pageId));
  const merged = applyDiff(known, current, diff, (id) => ({ pageId: pageOf.get(id).pageId, pageVersion: pageOf.get(id).version, at }));

  const event = (type, id, page, extra) => ({ type, id, ...extra, pageId: page.pageId, pageTitle: page.title, pageVersion: page.version, at });
  const events = [
    ...diff.modified.map((m) => event('changed', m.id, pageOf.get(m.id), { reasons: m.reasons, before: m.before, after: m.after })),
    ...diff.added.filter((r) => pageOf.get(r.id).snap).map((r) => event('added', r.id, pageOf.get(r.id), { after: r.text })),
  ];
  for (const r of diff.removed) {
    retired.set(r.id, r);
    const page = pages.find((x) => x.pageId === r.pageId);
    if (page) events.push(event('removed', r.id, page, { before: r.text }));
  }
  for (const id of merged.keys()) retired.delete(id);

  await deps.store.set(k.reqs(projectKey), toObj(merged));
  await deps.store.set(k.retired(projectKey), toObj(retired));
  if (events.length) {
    const log = (await deps.store.get(k.log(projectKey))) || [];
    await deps.store.set(k.log(projectKey), [...events, ...log].slice(0, 200));
  }
  const changed = events.filter((e) => e.type === 'changed');
  if (changed.length) {
    const pending = (await deps.store.get(k.pending(projectKey))) || {};
    await deps.store.set(k.pending(projectKey), { ...pending, ...Object.fromEntries(changed.map((e) => [e.id, e])) });
  }
  // Snapshots last: if anything above failed, the next sync reads the page again.
  for (const page of pages) {
    if (page.save) await deps.store.set(k.page(projectKey, page.pageId), { version: page.version, title: page.title, reqs: toObj(page.reqs), parser: PARSER_VERSION });
  }
  return { events, warnings };
}

// A few requests at a time: fast enough for the 25 s resolver limit without
// running into Jira's rate limits.
async function inBatches(items, fn, size = 5) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

// Search results lag behind property writes, so callers that already have the
// issues pass them as `loaded` instead of searching again. With `persist`, links
// seen for the first time are saved as confirmed against the current revision:
// only later changes make them suspect.
export async function loadGraph(deps, projectKey, { loaded, persist = false } = {}) {
  const cfg = await getConfig(deps, projectKey);
  const reqs = toMap(await deps.store.get(k.reqs(projectKey)));
  const warnings = [];
  const issues = await inBatches(loaded || await deps.jira.searchIssues(cfg.jql), async (i) => {
    const traces = parseTraces(i, (id) => reqs.has(id));
    const baseline = Object.fromEntries(traces
      .filter((t) => i.confirmed?.[t.target] === undefined && reqs.has(t.target))
      .map((t) => [t.target, reqs.get(t.target).rev ?? 1]));
    let confirmed = { ...baseline, ...i.confirmed };
    if (persist && Object.keys(baseline).length) {
      try {
        const saved = (await deps.jira.getConfirmed(i.key)) || {};
        confirmed = { ...confirmed, ...saved };
        if (Object.keys(baseline).some((id) => saved[id] === undefined)) await deps.jira.setConfirmed(i.key, confirmed);
      } catch (err) {
        warnings.push(`${i.key} could not be saved (${err.message.slice(0, 160)}). Changes to its requirements will not be flagged.`);
      }
    }
    return { ...i, traces, confirmed };
  });
  return { graph: buildGraph(reqs, issues), issues, cfg, warnings };
}

export async function status(deps, projectKey, { loaded, warnings = [] } = {}) {
  const { graph, cfg, warnings: more } = await loadGraph(deps, projectKey, { loaded, persist: true });
  const cov = coverage(graph);
  const log = (await deps.store.get(k.log(projectKey))) || [];
  return { projectKey, config: cfg, stats: cov.stats, gaps: cov.gaps, dangling: cov.dangling, rows: cov.rows, suspects: suspectLinks(graph), log: log.slice(0, 20), warnings: [...new Set([...warnings, ...more])] };
}

export async function impact(deps, projectKey, requirementId) {
  const { graph } = await loadGraph(deps, projectKey);
  const id = String(requirementId || '').trim().toUpperCase();
  const req = graph.reqs.get(id);
  if (!req) return { requirementId: id, found: false, known: [...graph.reqs.keys()].slice(0, 50) };
  return { requirementId: id, found: true, text: req.text, kind: req.kind, revision: req.rev, impact: impactOf(graph, id) };
}

export async function explainChange(deps, projectKey, requirementId) {
  const reqs = toMap(await deps.store.get(k.reqs(projectKey)));
  const id = String(requirementId || '').trim().toUpperCase();
  const req = reqs.get(id);
  if (!req) return { requirementId: id, found: false };
  return { requirementId: id, found: true, revision: req.rev, current: req.text, lastChange: req.lastChange || null };
}

export async function matrix(deps, projectKey) {
  const { graph } = await loadGraph(deps, projectKey);
  return matrixCsv(coverage(graph));
}

// Mark one link as re-verified. `expectedRev` is the revision the person was
// looking at: if the requirement has moved on since, nothing is confirmed.
export async function confirm(deps, projectKey, issueKey, requirementId, accountId, expectedRev) {
  return (await confirmLink(deps, projectKey, issueKey, requirementId, accountId, expectedRev)).result;
}

// Confirm, then report on the issues already in memory.
export async function confirmAndStatus(deps, projectKey, ...args) {
  const { result, issues } = await confirmLink(deps, projectKey, ...args);
  // Links confirmed a moment ago may still look suspect in the search results.
  const reqs = toMap(await deps.store.get(k.reqs(projectKey)));
  await inBatches(issues.filter((i) => suspectLinks(buildGraph(reqs, [i])).length), async (i) => {
    i.confirmed = { ...i.confirmed, ...await deps.jira.getConfirmed(i.key).catch(() => null) };
  });
  return { ...result, status: await status(deps, projectKey, { loaded: issues, warnings: result.warning ? [result.warning] : [] }) };
}

async function confirmLink(deps, projectKey, issueKey, requirementId, accountId, expectedRev) {
  const { graph, issues } = await loadGraph(deps, projectKey);
  const id = String(requirementId).trim().toUpperCase();
  const issue = issues.find((i) => i.key === issueKey);
  const req = graph.reqs.get(id);
  const refuse = (reason) => ({ result: { ok: false, reason }, issues });
  if (!issue) return refuse(`issue ${issueKey} is not in scope`);
  if (!req) return refuse(`unknown requirement ${id}`);
  if (!issue.traces.some((t) => t.target === id)) return refuse(`${issueKey} does not trace to ${id}`);
  const rev = req.rev ?? 1;
  if (expectedRev !== undefined && expectedRev !== rev) return refuse(`${id} changed again and is now at revision ${rev}. Check the new text first.`);

  issue.confirmed = { ...issue.confirmed, ...await deps.jira.getConfirmed(issueKey), [id]: rev };
  await deps.jira.setConfirmed(issueKey, issue.confirmed);
  const result = { ok: true, issueKey, requirementId: id, revision: rev };
  try {
    await deps.jira.comment(issueKey, `${accountId ? `[~accountid:${accountId}] checked this issue` : 'This issue was checked'} against ${id}, revision ${rev}.\nThe requirement now reads: ${req.text}`);
  } catch (err) {
    result.warning = `The link was confirmed, but no comment could be added to ${issueKey} (${err.message.slice(0, 160)}).`;
  }
  return { result, issues };
}

// The agent only knows the issue key. The issue may be tracked by another
// project's settings, so try its own project first and then the others.
export async function confirmAnywhere(deps, issueKey, requirementId, accountId) {
  const own = issueKey.split('-')[0];
  const others = ((await deps.store.get(k.projects)) || []).filter((p) => p !== own);
  let first;
  for (const p of [own, ...others]) {
    const result = await confirm(deps, p, issueKey, requirementId, accountId).catch((err) => ({ ok: false, reason: err.message }));
    if (result.ok) return result;
    first ??= result;
  }
  return first;
}

// Create the sample requirements page and Jira items, point the project at
// the page and take the baseline. Returns what was created.
export async function loadSample(deps, projectKey, spaceKey) {
  // Before anything is created, so a project that can't take the issues is left alone.
  const type = sampleIssueType(await deps.jira.issueTypes(projectKey));
  if (!type) throw new Error(`Project ${projectKey} has no issue type the sample can use.`);
  const page = await createSamplePage(deps, spaceKey);
  const keys = [];
  for (const issue of SAMPLE_ISSUES) keys.push(await deps.jira.createIssue(projectKey, issue, type.id));
  await inBatches(keys.filter((_, i) => SAMPLE_ISSUES[i].done), (key) => deps.jira.markDone(key));
  const cfg = await getConfig(deps, projectKey);
  await saveConfig(deps, projectKey, { ...cfg, pageIds: [...cfg.pageIds, page.id] });
  await syncRequirements(deps, projectKey);
  await status(deps, projectKey);
  return { pageId: page.id, pageUrl: page.url, issues: keys };
}

// Page titles are unique per space, so a second load needs another title.
async function createSamplePage(deps, spaceKey) {
  for (let n = 1; ; n++) {
    try {
      return await deps.confluence.createPage(spaceKey, n === 1 ? SAMPLE_PAGE_TITLE : `${SAMPLE_PAGE_TITLE} (${n})`, SAMPLE_PAGE_BODY);
    } catch (err) {
      if (n >= 9 || !/title/i.test(err.message)) throw err;
    }
  }
}

// One sweep of a project: re-read its requirement pages, fold in changes,
// and tell the owners of newly suspect items what changed. Runs when the
// project page opens, on a schedule, and from the Rovo actions.
export async function sweep(deps, p) {
  return (await runSweep(deps, p)).result;
}

// Sweep, then report on the same issues the sweep read.
export async function sweepAndStatus(deps, p) {
  const { issues, warnings } = await runSweep(deps, p);
  return status(deps, p, { loaded: issues, warnings });
}

async function runSweep(deps, p) {
  const cfg = await getConfig(deps, p);
  // Links added since the last sweep are baselined against the text they were
  // written for, before the pages are read again.
  const before = await loadGraph(deps, p, { persist: true });
  const { warnings } = await syncRequirements(deps, p);
  warnings.push(...before.warnings);
  // Changes whose comments are still to be sent, including any left over from a
  // sweep that broke off. Cleared before sending so nobody is told twice.
  const changed = toMap(await deps.store.get(k.pending(p)));
  if (!changed.size) return { result: { project: p, changed: 0 }, issues: before.issues, warnings };
  const { graph, issues } = await loadGraph(deps, p, { loaded: before.issues, persist: true });
  const suspects = suspectLinks(graph).filter((s) => changed.has(s.to));
  await deps.store.set(k.pending(p), {});
  const failed = [];
  if (cfg.notify) {
    const byIssue = new Map();
    for (const s of suspects) {
      if (!byIssue.has(s.from)) byIssue.set(s.from, []);
      byIssue.get(s.from).push(s);
    }
    await inBatches([...byIssue], async ([key, list]) => {
      const lines = list.map((s) => {
        const e = changed.get(s.to);
        return `${s.to}: ${e.reasons.join('; ')} (page "${e.pageTitle}", version ${e.pageVersion}).\nBefore: ${e.before}\nAfter: ${e.after}`;
      });
      // One issue that refuses comments must not stop the others.
      try {
        await deps.jira.comment(key, `${list.length > 1 ? 'Requirements' : 'A requirement'} linked to this issue changed, so it needs another look.\n${lines.join('\n')}\nOnce you have checked it, open Redline Trace in the project and click "Mark re-verified".`);
      } catch (err) {
        failed.push(`${key}: ${err.message}`);
      }
    });
  }
  const result = { project: p, changed: changed.size, suspects: suspects.length };
  if (failed.length) result.failed = failed;
  return { result, issues, warnings };
}

// Sweep every configured project (scheduled trigger), or only those that
// watch `pageId` when given.
export async function sweepAll(deps, pageId) {
  const projects = (await deps.store.get(k.projects)) || [];
  const results = [];
  for (const p of projects) {
    if (pageId !== undefined && !(await getConfig(deps, p)).pageIds.includes(String(pageId))) continue;
    try {
      results.push(await sweep(deps, p));
    } catch (err) {
      results.push({ project: p, error: err.message });
    }
  }
  return results;
}
