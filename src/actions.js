// What people can ask the app to do, from the project page, from Rovo or from
// an MCP client. The app reads Jira and Confluence with its own access, so each
// request that takes input from outside first checks the person making it:
//   deps.access.seeProject(projectKey)      -> can they open the project?
//   deps.access.administer(projectKey)      -> are they an admin of the project?
//   deps.access.editIssue(issueKey)         -> can they edit the issue?
//   deps.access.seePage(pageId)             -> can they open the Confluence page?
//   deps.access.issueKeys(jql)              -> the issues they find with this JQL
// Errors from these checks are not caught, so a check that fails never lets a
// request through, and Forge can ask the person for consent.

import * as svc from './service.js';

const cannotEdit = (key) => `There is no issue ${key}, or you are not allowed to edit it.`;

// ---- Project page ----
export function makePageActions(deps) {
  return {
    async confirm(projectKey, { issueKey, requirementId, revision }, accountId) {
      const key = String(issueKey || '').trim().toUpperCase();
      if (!(await deps.access.editIssue(key))) return { ok: false, reason: cannotEdit(key), status: await svc.status(deps, projectKey) };
      return svc.confirmAndStatus(deps, projectKey, key, requirementId, accountId, revision);
    },
    async saveConfig(projectKey, config) {
      if (!(await deps.access.administer(projectKey))) return { ok: false, reason: 'Only project admins can change these settings.' };
      const next = svc.cleanConfig(projectKey, config);
      const known = (await svc.getConfig(deps, projectKey)).pageIds;
      for (const id of next.pageIds.filter((x) => !known.includes(x))) {
        if (!(await deps.access.seePage(id))) return { ok: false, reason: `There is no page ${id}, or you do not have access to it.` };
      }
      // Otherwise the app could show issues that its admin cannot open.
      const visible = new Set(await deps.access.issueKeys(next.jql));
      const hidden = (await deps.jira.searchIssues(next.jql)).filter((i) => !visible.has(i.key));
      if (hidden.length) return { ok: false, reason: `This JQL finds ${hidden.length} issue${hidden.length > 1 ? 's' : ''} you do not have access to. Narrow it down and save again.` };
      return { ok: true, config: await svc.saveConfig(deps, projectKey, next) };
    },
    async loadSample(projectKey, spaceKey) {
      if (!(await deps.access.administer(projectKey))) return { ok: false, reason: 'Only project admins can load the sample.' };
      return { ok: true, ...await svc.loadSample(deps, projectKey, spaceKey) };
    },
  };
}

// ---- Rovo actions and MCP tools ----
const projectFrom = (payload) =>
  String(payload?.projectKey || payload?.context?.jira?.projectKey || '').trim().toUpperCase();

export function makeActions(deps) {
  const inProject = (fn) => async (payload) => {
    const p = projectFrom(payload);
    if (!p) return { error: 'Which Jira project? Pass projectKey, for example PUMP.' };
    if (!/^[A-Z][A-Z0-9_]*$/.test(p) || !(await deps.access.seeProject(p))) {
      return { error: `There is no project ${p}, or you do not have access to it.` };
    }
    return fn(p, payload);
  };
  // Look at the pages first, so the answer covers the latest edits.
  const fresh = (fn) => inProject(async (p, payload) => {
    await svc.sweep(deps, p);
    return fn(p, payload);
  });

  return {
    getTraceStatus: inProject(async (p) => {
      const s = await svc.sweepAndStatus(deps, p);
      return { projectKey: p, stats: s.stats, gaps: s.gaps, dangling: s.dangling, recentChanges: s.log.slice(0, 10), warnings: s.warnings };
    }),
    listSuspects: inProject(async (p) => {
      const s = await svc.sweepAndStatus(deps, p);
      if (!s.config.pageIds.length) s.warnings.push('No requirement pages are set up yet. Add them in the Settings tab of the Redline Trace project page.');
      return { suspects: s.suspects, warnings: s.warnings };
    }),
    impact: fresh((p, payload) => svc.impact(deps, p, payload.requirementId)),
    explainChange: fresh((p, payload) => svc.explainChange(deps, p, payload.requirementId)),
    matrix: fresh((p) => svc.matrix(deps, p)),
    async confirm(payload, context) {
      const key = String(payload?.issueKey || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key) || !payload.requirementId) return { ok: false, reason: 'Pass issueKey and requirementId, for example PUMP-12 and SRS-1.' };
      if (!(await deps.access.editIssue(key))) return { ok: false, reason: cannotEdit(key) };
      return svc.confirmAnywhere(deps, key, payload.requirementId, context?.principal?.accountId || payload.context?.accountId);
    },
  };
}
