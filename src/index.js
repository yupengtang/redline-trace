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
import { makeActions, makePageActions } from './actions.js';
import { adfText } from './engine/storage.js';

const PROPERTY = 'redline-trace';

async function json(res, what) {
  if (!res.ok) throw new Error(`${what} failed: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// "Not found" and "forbidden" both mean no. Anything else that goes wrong is an error.
async function allowed(request, what) {
  const res = await request;
  if (res.status === 403 || res.status === 404) return false;
  await json(res, what);
  return true;
}
async function holds(res, permission) {
  if (res.status === 403 || res.status === 404) return false;
  return (await json(res, 'check permissions')).permissions?.[permission]?.havePermission === true;
}

const deps = {
  // Asked as the person making the request, never as the app.
  access: {
    seeProject: (key) => allowed(api.asUser().requestJira(route`/rest/api/3/project/${key}`), `open project ${key}`),
    seePage: (id) => allowed(api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}`), `open page ${id}`),
    async administer(key) {
      const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${key}&permissions=ADMINISTER_PROJECTS`);
      return holds(res, 'ADMINISTER_PROJECTS');
    },
    async editIssue(key) {
      const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?issueKey=${key}&permissions=EDIT_ISSUES`);
      return holds(res, 'EDIT_ISSUES');
    },
    async issueKeys(jql) {
      const keys = [];
      let nextPageToken;
      do {
        const body = { jql, maxResults: 100, fields: ['summary'], nextPageToken };
        const page = await json(await api.asUser().requestJira(route`/rest/api/3/search/jql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 'search issues');
        keys.push(...(page.issues || []).map((i) => i.key));
        nextPageToken = page.nextPageToken;
      } while (nextPageToken && keys.length < 2000);
      return keys;
    },
  },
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
    async issueTypes(projectKey) {
      return (await json(await api.asApp().requestJira(route`/rest/api/3/project/${projectKey}`), `open project ${projectKey}`)).issueTypes || [];
    },
    async createIssue(projectKey, issue, typeId) {
      const description = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: issue.description }] }] };
      const res = await json(await api.asApp().requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { project: { key: projectKey }, issuetype: { id: typeId }, summary: issue.summary, description, labels: issue.labels || [] } }) }), 'create issue');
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
const page = makePageActions(deps);
// Forge fills in the context, so this is the project whose page is open.
const projectOf = (req) => {
  const key = req.context?.extension?.project?.key;
  if (!key) throw new Error('Open Redline Trace from a Jira project.');
  return key;
};

r.define('status', async (req) => svc.sweepAndStatus(deps, projectOf(req)));
r.define('saveConfig', async (req) => page.saveConfig(projectOf(req), req.payload.config));
r.define('impact', async (req) => svc.impact(deps, projectOf(req), req.payload.requirementId));
r.define('getConfig', async (req) => svc.getConfig(deps, projectOf(req)));
r.define('confirm', async (req) => page.confirm(projectOf(req), req.payload, req.context?.accountId));
r.define('loadSample', async (req) => page.loadSample(projectOf(req), String(req.payload.spaceKey || '').trim()));
r.define('matrix', async (req) => svc.matrix(deps, projectOf(req)));
export const resolver = r.getDefinitions();

// ---- Scheduled sweep ----
export async function onSchedule() {
  const results = await svc.sweepAll(deps);
  console.log('sweep', JSON.stringify(results));
  return results;
}

// ---- Rovo actions and MCP tools ----
const actions = makeActions(deps);
export const actGetTraceStatus = actions.getTraceStatus;
export const actListSuspects = actions.listSuspects;
export const actImpact = actions.impact;
export const actExplainChange = actions.explainChange;
export const actMatrix = actions.matrix;
export const actConfirm = actions.confirm;
