import test from 'node:test';
import assert from 'node:assert/strict';
import { makeActions, makePageActions } from '../src/actions.js';
import { saveConfig } from '../src/service.js';

async function setup({ projects = ['PUMP'], editable = ['PUMP-1'], admin = ['PUMP'], pages = ['1', '2'] } = {}) {
  const store = new Map();
  const calls = [];
  const issue = { key: 'PUMP-1', summary: 'Bench test', description: 'Verifies SRS-1.', labels: [], type: 'Task', done: true };
  const page = { id: '1', title: 'Pump SRS', version: 1, body: '<p>SRS-1: The pump shall stop within 200 ms.</p>' };
  const deps = {
    access: {
      seeProject: async (k) => projects.includes(k),
      editIssue: async (k) => editable.includes(k),
      administer: async (k) => admin.includes(k),
      seePage: async (id) => pages.includes(id),
      issueKeys: async () => editable,
    },
    store: { get: async (k) => structuredClone(store.get(k)), set: async (k, v) => { store.set(k, structuredClone(v)); } },
    confluence: { getPage: async () => { calls.push('page'); return { ...page }; } },
    jira: {
      searchIssues: async () => { calls.push('search'); return [{ ...issue }]; },
      getConfirmed: async () => issue.confirmed,
      setConfirmed: async (k, c) => { issue.confirmed = c; },
      comment: async (k, text) => { calls.push(`comment ${text}`); },
    },
  };
  await saveConfig(deps, 'PUMP', { pageIds: ['1'] });
  return { act: makeActions(deps), ui: makePageActions(deps), deps, page, calls, issue, store };
}

test('actions answer nothing about a project the person cannot open', async () => {
  const { act, calls } = await setup({ projects: [] });
  for (const name of ['getTraceStatus', 'listSuspects', 'impact', 'explainChange', 'matrix']) {
    const res = await act[name]({ projectKey: 'PUMP', requirementId: 'SRS-1' });
    assert.deepEqual(res, { error: 'There is no project PUMP, or you do not have access to it.' }, name);
  }
  assert.deepEqual(calls, []);
});

test('a failing access check stops the action', async () => {
  const { act, deps, calls } = await setup();
  deps.access.seeProject = async () => { throw new Error('needs consent'); };
  await assert.rejects(act.matrix({ projectKey: 'PUMP' }), /needs consent/);
  assert.deepEqual(calls, []);
});

test('actions pick up an edit made a moment ago, using the project in context', async () => {
  const { act, page } = await setup();
  const ctx = { context: { jira: { projectKey: 'PUMP' } } };
  assert.equal((await act.getTraceStatus(ctx)).stats.suspectLinks, 0);
  Object.assign(page, { version: 2, body: page.body.replace('200', '100') });
  assert.deepEqual((await act.explainChange({ ...ctx, requirementId: 'srs-1' })).lastChange.reasons, ['200 ms became 100 ms']);
  assert.equal((await act.listSuspects(ctx)).suspects.length, 1);
  assert.match(await act.matrix(ctx), /SRS-1/);
});

test('only someone who can edit the issue can confirm it', async () => {
  const { act, deps, page, issue } = await setup();
  await act.getTraceStatus({ projectKey: 'PUMP' });
  Object.assign(page, { version: 2, body: page.body.replace('200', '100') });
  await act.getTraceStatus({ projectKey: 'PUMP' });
  const editIssue = deps.access.editIssue;
  deps.access.editIssue = async () => false;
  const refused = await act.confirm({ issueKey: 'PUMP-1', requirementId: 'SRS-1' });
  assert.equal(refused.ok, false);
  assert.equal(issue.confirmed['SRS-1'], 1);
  deps.access.editIssue = editIssue;
  assert.equal((await act.confirm({ issueKey: 'pump-1', requirementId: 'SRS-1' }, { principal: { accountId: 'a1' } })).ok, true);
  assert.equal(issue.confirmed['SRS-1'], 2);
});

test('odd input gets an answer instead of an error', async () => {
  const { act } = await setup();
  assert.match((await act.getTraceStatus(undefined)).error, /Which Jira project/);
  assert.match((await act.getTraceStatus({ projectKey: 'PUMP/../X' })).error, /no project/);
  assert.equal((await act.confirm({ issueKey: 'nope' })).ok, false);
});

test('the project page has the same limits as the agent', async () => {
  const { ui, page, issue, act } = await setup({ editable: [] });
  await act.getTraceStatus({ projectKey: 'PUMP' });
  Object.assign(page, { version: 2, body: page.body.replace('200', '100') });
  await act.getTraceStatus({ projectKey: 'PUMP' });
  const res = await ui.confirm('PUMP', { issueKey: 'PUMP-1', requirementId: 'SRS-1', revision: 2 }, 'viewer');
  assert.match(res.reason, /not allowed to edit/);
  assert.equal(res.status.stats.suspectLinks, 1);
  assert.equal(issue.confirmed['SRS-1'], 1);
});

test('settings: only admins, and only pages and issues they can open', async () => {
  const { ui, deps, store } = await setup();
  const before = store.get('config:PUMP');
  assert.match((await ui.saveConfig('PUMP', { pageIds: ['1', '99'] })).reason, /no page 99/);
  deps.access.issueKeys = async () => [];
  assert.match((await ui.saveConfig('PUMP', { pageIds: ['1'], jql: 'project = SECRET' })).reason, /1 issue you do not have access to/);
  deps.access.administer = async () => false;
  assert.match((await ui.saveConfig('PUMP', { pageIds: ['1'] })).reason, /project admins/);
  assert.match((await ui.loadSample('PUMP', 'IPD')).reason, /project admins/);
  assert.deepEqual(store.get('config:PUMP'), before);
});

test('settings: an admin can add a page they can open', async () => {
  const { ui, store } = await setup();
  assert.equal((await ui.saveConfig('PUMP', { pageIds: ['1', '2'] })).ok, true);
  assert.deepEqual(store.get('config:PUMP').pageIds, ['1', '2']);
});
