// Forge entry points: thin adapters from Forge APIs to src/service.js.

import * as forgeApi from '@forge/api';
import { kvs } from '@forge/kvs';
import * as resolverNs from '@forge/resolver';

// The package is ESM ("type": "module") while @forge/api and @forge/resolver
// are CommonJS; unwrap their default exports either way.
const api = forgeApi.default?.asApp ? forgeApi.default : forgeApi;
const { route } = forgeApi;
const Resolver = [resolverNs.default?.default, resolverNs.default, resolverNs].find((x) => typeof x === 'function');
import * as svc from './service.js';
import { adfText } from './engine/storage.js';

const PROPERTY = 'redline-trace';

async function json(res, what) {
  if (!res.ok) throw new Error(`${what} failed: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const deps = {
  store: {
    get: (key) => kvs.get(key),
    set: (key, value) => kvs.set(key, value),
  },
  confluence: {
    async getPage(pageId) {
      const p = await json(await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`), `read page ${pageId}`);
      return { id: p.id, title: p.title, version: p.version?.number ?? 1, body: p.body?.storage?.value ?? '' };
    },
    async createPage(spaceKey, title, body) {
      const spaces = await json(await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`), `find space ${spaceKey}`);
      const space = spaces.results?.[0];
      if (!space) throw new Error(`Confluence space ${spaceKey} not found`);
      const p = await json(await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ spaceId: space.id, status: 'current', title, body: { representation: 'storage', value: body } }) }), 'create page');
      return { id: String(p.id), url: p._links?.base && p._links?.webui ? `${p._links.base}${p._links.webui}` : null };
    },
  },
  jira: {
    async createIssue(projectKey, issue) {
      const description = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: issue.description }] }] };
      const res = await json(await api.asApp().requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { name: 'Task' }, summary: issue.summary, description, labels: issue.labels || [] } }) }), 'create issue');
      return res.key;
    },
    async markDone(key) {
      const t = await json(await api.asApp().requestJira(route`/rest/api/3/issue/${key}/transitions`), `transitions of ${key}`);
      const done = (t.transitions || []).find((x) => x.to?.statusCategory?.key === 'done');
      if (done) await json(await api.asApp().requestJira(route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transition: { id: done.id } }) }), `transition ${key}`);
    },
    async searchIssues(jql) {
      const out = [];
      let nextPageToken;
      do {
        const body = { jql, maxResults: 100, fields: ['summary', 'issuetype', 'labels', 'description', 'status'], properties: [PROPERTY], nextPageToken };
        const page = await json(await api.asApp().requestJira(route`/rest/api/3/search/jql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 'search issues');
        for (const i of page.issues || []) {
          out.push({
            key: i.key,
            summary: i.fields.summary,
            type: i.fields.issuetype?.name,
            labels: i.fields.labels || [],
            description: adfText(i.fields.description),
            status: i.fields.status?.name,
            done: i.fields.status?.statusCategory?.key === 'done',
            confirmed: i.properties?.[PROPERTY]?.confirmed,
          });
        }
        nextPageToken = page.nextPageToken;
      } while (nextPageToken && out.length < 2000);
      return out;
    },
    async getConfirmed(key) {
      const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${PROPERTY}`);
      if (res.status === 404) return null; // not set yet
      return (await json(res, `read property of ${key}`))?.value?.confirmed;
    },
    async setConfirmed(key, confirmed) {
      await json(await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${PROPERTY}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed }) }), `set property on ${key}`);
    },
    async comment(key, text) {
      // [~accountid:X] becomes an ADF mention node so the person shows as @name.
      const inline = (line) => line.split(/(\[~accountid:[^\]]+\])/).filter(Boolean).map((part) => {
        const m = /^\[~accountid:([^\]]+)\]$/.exec(part);
        return m ? { type: 'mention', attrs: { id: m[1] } } : { type: 'text', text: part };
      });
      const content = text.split('\n').map((line) => ({ type: 'paragraph', content: line ? inline(line) : [] }));
      await json(await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: { type: 'doc', version: 1, content } }) }), `comment on ${key}`);
    },
  },
};

// ---- UI resolver ----
const r = new Resolver();
const projectOf = (req) => req.context?.extension?.project?.key || req.payload?.projectKey;

r.define('status', async (req) => svc.sweepAndStatus(deps, projectOf(req)));
r.define('saveConfig', async (req) => svc.saveConfig(deps, projectOf(req), req.payload.config));
r.define('impact', async (req) => svc.impact(deps, projectOf(req), req.payload.requirementId));
r.define('getConfig', async (req) => svc.getConfig(deps, projectOf(req)));
r.define('confirm', async (req) => svc.confirmAndStatus(deps, projectOf(req), req.payload.issueKey, req.payload.requirementId, req.context?.accountId, req.payload.revision));
r.define('loadSample', async (req) => svc.loadSample(deps, projectOf(req), String(req.payload.spaceKey || '').trim()));
r.define('matrix', async (req) => svc.matrix(deps, projectOf(req)));
export const resolver = r.getDefinitions();

// ---- Scheduled sweep ----
export async function onSchedule() {
  const results = await svc.sweepAll(deps);
  console.log('sweep', JSON.stringify(results));
  return results;
}

// ---- Rovo actions / MCP tools ----
// Inputs come from the LLM, so the project falls back to the context and the
// write action re-checks scope inside svc.confirm.
const projectFromAction = (payload) =>
  (payload?.projectKey || payload?.context?.jira?.projectKey || '').toString().trim().toUpperCase();

async function withProject(payload, fn, { sweep = true } = {}) {
  const p = projectFromAction(payload);
  if (!p) return { error: 'Which Jira project? Pass projectKey, for example PUMP.' };
  if (sweep) await svc.sweep(deps, p);
  return fn(p);
}

export const actGetTraceStatus = (payload) => withProject(payload, async (p) => {
  const s = await svc.sweepAndStatus(deps, p);
  return { projectKey: p, stats: s.stats, gaps: s.gaps, dangling: s.dangling, recentChanges: s.log.slice(0, 10), warnings: s.warnings };
}, { sweep: false });
export const actListSuspects = (payload) => withProject(payload, async (p) => {
  const s = await svc.sweepAndStatus(deps, p);
  if (!s.config.pageIds.length) s.warnings.push('No requirement pages are set up yet. Add them in the Settings tab of the Redline Trace project page.');
  return { suspects: s.suspects, warnings: s.warnings };
}, { sweep: false });
export const actImpact = (payload) => withProject(payload, (p) => svc.impact(deps, p, payload.requirementId));
export const actExplainChange = (payload) => withProject(payload, (p) => svc.explainChange(deps, p, payload.requirementId));
export const actMatrix = (payload) => withProject(payload, (p) => svc.matrix(deps, p));
export async function actConfirm(payload, context) {
  const key = String(payload.issueKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key) || !payload.requirementId) return { ok: false, reason: 'Pass issueKey and requirementId, for example PUMP-12 and SRS-1.' };
  return svc.confirmAnywhere(deps, key, payload.requirementId, context?.principal?.accountId || payload?.context?.accountId);
}
