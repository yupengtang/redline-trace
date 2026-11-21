// Product logic on top of the engine. All I/O goes through `deps`, so the
// same code runs against Forge APIs in production and fakes in tests:
//   deps.confluence.getPage(pageId) -> {id, title, version, body} (no author IDs: the app stores no personal data)
//   deps.jira.searchIssues(jql)     -> [{key, summary, type, labels, description, done, confirmed}]
//   deps.jira.setConfirmed(key, map) / deps.jira.comment(key, text)
//   deps.store.get(key) / deps.store.set(key, value)

import { toPlainText, extractRequirements, diffRequirements } from './engine/requirements.js';
import { parseTraces, buildGraph, suspectLinks, impactOf, coverage, applyDiff, matrixCsv } from './engine/trace.js';
import { SAMPLE_PAGE_TITLE, SAMPLE_PAGE_BODY, SAMPLE_ISSUES } from './sample.js';

const k = {
  config: (p) => `config:${p}`,
  reqs: (p) => `reqs:${p}`,
  page: (p, id) => `page:${p}:${id}`,
  log: (p) => `log:${p}`,
  projects: 'projects',
};

const toMap = (obj) => new Map(Object.entries(obj || {}));
const toObj = (map) => Object.fromEntries(map);

export async function getConfig(deps, projectKey) {
  return (await deps.store.get(k.config(projectKey))) || { pageIds: [], jql: `project = ${projectKey}`, notify: true };
}

export async function saveConfig(deps, projectKey, cfg) {
  const clean = {
    pageIds: [...new Set((cfg.pageIds || []).map(String).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)))],
    jql: (cfg.jql || '').trim() || `project = ${projectKey}`,
    notify: cfg.notify !== false,
  };
  await deps.store.set(k.config(projectKey), clean);
  const projects = new Set((await deps.store.get(k.projects)) || []);
  projects.add(projectKey);
  await deps.store.set(k.projects, [...projects]);
  return clean;
}

// Re-read the configured requirement pages, diff each against the last
// snapshot, and fold substantive changes into requirement revisions.
// Returns the list of change events produced by this sync.
export async function syncRequirements(deps, projectKey, meta = {}) {
  const cfg = await getConfig(deps, projectKey);
  let stored = toMap(await deps.store.get(k.reqs(projectKey)));
  const events = [];
  for (const pageId of cfg.pageIds) {
    const page = await deps.confluence.getPage(pageId);
    const snap = await deps.store.get(k.page(projectKey, pageId));
    if (snap && snap.version >= page.version) continue;
    const extracted = extractRequirements(toPlainText(page.body));
    const before = toMap(snap?.reqs);
    const diff = diffRequirements(before, extracted);
    // Merge: requirements on other pages stay as they are.
    const onPage = new Map([...stored].filter(([, r]) => r.pageId === pageId));
    const merged = applyDiff(onPage, extracted, diff, { pageId, pageVersion: page.version, at: meta.at || new Date().toISOString(), by: page.by });
    stored = new Map([...[...stored].filter(([, r]) => r.pageId !== pageId), ...merged]);
    await deps.store.set(k.page(projectKey, pageId), { version: page.version, title: page.title, reqs: toObj(extracted) });
    if (snap) {
      for (const m of diff.modified) events.push({ type: 'changed', id: m.id, reasons: m.reasons, before: m.before, after: m.after, pageId, pageTitle: page.title, pageVersion: page.version, by: page.by });
      for (const a of diff.added) events.push({ type: 'added', id: a.id, after: a.text, pageId, pageTitle: page.title, pageVersion: page.version, by: page.by });
      for (const r of diff.removed) events.push({ type: 'removed', id: r.id, before: r.text, pageId, pageTitle: page.title, pageVersion: page.version, by: page.by });
    }
  }
  await deps.store.set(k.reqs(projectKey), toObj(stored));
  if (events.length) {
    const log = (await deps.store.get(k.log(projectKey))) || [];
    const at = meta.at || new Date().toISOString();
    await deps.store.set(k.log(projectKey), [...events.map((e) => ({ ...e, at })), ...log].slice(0, 200));
  }
  return events;
}

export async function loadGraph(deps, projectKey) {
  const cfg = await getConfig(deps, projectKey);
  const reqs = toMap(await deps.store.get(k.reqs(projectKey)));
  const issues = (await deps.jira.searchIssues(cfg.jql)).map((i) => {
    const traces = parseTraces(i);
    // A link seen for the first time is confirmed against the current revision:
    // only later changes make it suspect.
    const confirmed = { ...(i.confirmed || {}) };
    let fresh = false;
    for (const t of traces) {
      if (confirmed[t.target] === undefined && reqs.has(t.target)) { confirmed[t.target] = reqs.get(t.target).rev ?? 1; fresh = true; }
    }
    return { ...i, traces, confirmed, fresh };
  });
  return { graph: buildGraph(reqs, issues), issues, cfg };
}

// Persist baselines for newly seen links so they are tracked from now on.
async function persistBaselines(deps, issues) {
  for (const i of issues) if (i.fresh) await deps.jira.setConfirmed(i.key, i.confirmed);
}

export async function status(deps, projectKey) {
  const { graph, issues, cfg } = await loadGraph(deps, projectKey);
  await persistBaselines(deps, issues);
  const cov = coverage(graph);
  const log = (await deps.store.get(k.log(projectKey))) || [];
  return { projectKey, config: cfg, stats: cov.stats, gaps: cov.gaps, dangling: cov.dangling, rows: cov.rows, suspects: suspectLinks(graph), log: log.slice(0, 20) };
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

// Mark one link as re-verified against the requirement's current revision.
export async function confirm(deps, projectKey, issueKey, requirementId, accountId) {
  const { graph, issues } = await loadGraph(deps, projectKey);
  const id = String(requirementId).trim().toUpperCase();
  const issue = issues.find((i) => i.key === issueKey);
  const req = graph.reqs.get(id);
  if (!issue || !req) return { ok: false, reason: !issue ? `issue ${issueKey} is not in scope` : `unknown requirement ${id}` };
  if (!issue.traces.some((t) => t.target === id)) return { ok: false, reason: `${issueKey} does not trace to ${id}` };
  const confirmed = { ...issue.confirmed, [id]: req.rev ?? 1 };
  await deps.jira.setConfirmed(issueKey, confirmed);
  await deps.jira.comment(issueKey, `Redline Trace: link to ${id} re-verified against revision ${req.rev ?? 1}${accountId ? ` by [~accountid:${accountId}]` : ''}.\nCurrent text: "${req.text}"`);
  return { ok: true, issueKey, requirementId: id, revision: req.rev ?? 1 };
}

// Create the sample requirements page and Jira items, point the project at
// the page and take the baseline. Returns what was created.
export async function loadSample(deps, projectKey, spaceKey) {
  const page = await deps.confluence.createPage(spaceKey, SAMPLE_PAGE_TITLE, SAMPLE_PAGE_BODY);
  const keys = [];
  for (const issue of SAMPLE_ISSUES) {
    const key = await deps.jira.createIssue(projectKey, issue);
    if (issue.done) await deps.jira.markDone(key);
    keys.push(key);
  }
  const cfg = await getConfig(deps, projectKey);
  await saveConfig(deps, projectKey, { ...cfg, pageIds: [...cfg.pageIds, page.id] });
  await syncRequirements(deps, projectKey);
  await status(deps, projectKey);
  return { pageId: page.id, pageUrl: page.url, issues: keys };
}

// One sweep of a project: re-read its requirement pages, fold in changes,
// and tell the owners of newly suspect items what changed. Runs when the
// project page opens, on a schedule, and from the Rovo actions.
export async function sweep(deps, p) {
  const cfg = await getConfig(deps, p);
  const events = await syncRequirements(deps, p);
  const changed = new Map(events.filter((e) => e.type === 'changed').map((e) => [e.id, e]));
  if (!changed.size) return { project: p, changed: 0 };
  const { graph, issues } = await loadGraph(deps, p);
  await persistBaselines(deps, issues);
  const suspects = suspectLinks(graph).filter((s) => changed.has(s.to));
  if (cfg.notify) {
    const byIssue = new Map();
    for (const s of suspects) {
      if (!byIssue.has(s.from)) byIssue.set(s.from, []);
      byIssue.get(s.from).push(s);
    }
    for (const [key, list] of byIssue) {
      const lines = list.map((s) => {
        const e = changed.get(s.to);
        return `* ${s.to} (${s.rel}) changed in "${e.pageTitle}" v${e.pageVersion}: ${e.reasons.join('; ')}.\n  Before: "${e.before}"\n  After: "${e.after}"`;
      });
      await deps.jira.comment(key, `Redline Trace: this item's trace link is now SUSPECT.\n${lines.join('\n')}\nRe-review or re-verify, then confirm the link in the Redline Trace project page or ask the Redline agent.`);
    }
  }
  return { project: p, changed: changed.size, suspects: suspects.length };
}

// Sweep every configured project (scheduled trigger), or only those that
// watch `pageId` when given.
export async function sweepAll(deps, pageId) {
  const projects = (await deps.store.get(k.projects)) || [];
  const results = [];
  for (const p of projects) {
    if (pageId !== undefined && !(await getConfig(deps, p)).pageIds.includes(String(pageId))) continue;
    results.push(await sweep(deps, p));
  }
  return results;
}
