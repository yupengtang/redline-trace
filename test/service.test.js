import test from 'node:test';
import assert from 'node:assert/strict';
import * as svc from '../src/service.js';
import { SRS_V1, SRS_V2, ISSUES } from './fixtures.js';

function fakes() {
  const kv = new Map();
  const page = { id: '100', title: 'Pump SRS', version: 1, by: 'Dana', body: SRS_V1 };
  const props = new Map();
  const comments = [];
  return {
    page, props, comments, kv,
    deps: {
      store: { get: async (key) => structuredClone(kv.get(key)), set: async (key, v) => void kv.set(key, structuredClone(v)) },
      confluence: { getPage: async () => ({ ...page }) },
      jira: {
        searchIssues: async () => ISSUES.map((i) => ({ ...i, confirmed: props.get(i.key) })),
        setConfirmed: async (key, map) => void props.set(key, { ...map }),
        comment: async (key, text) => void comments.push({ key, text }),
      },
    },
  };
}

test('end to end: baseline, page edit, suspect comments, confirm clears', async () => {
  const f = fakes();
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100', 'abc'] });
  assert.deepEqual((await svc.getConfig(f.deps, 'PUMP')).pageIds, ['100']);

  assert.deepEqual(await svc.syncRequirements(f.deps, 'PUMP'), []);
  let st = await svc.status(f.deps, 'PUMP');
  assert.equal(st.stats.suspectLinks, 0);
  assert.equal(f.props.get('PUMP-12')['SRS-1'], 1); // baseline persisted

  // Someone edits the SRS page: 200 ms -> 100 ms, should -> shall, editorial on SRS-2.
  f.page.version = 2;
  f.page.body = SRS_V2;
  const res = await svc.onPageUpdated(f.deps, '100');
  assert.deepEqual(res, [{ project: 'PUMP', changed: 2, suspects: 3 }]);
  assert.deepEqual(f.comments.map((c) => c.key).sort(), ['PUMP-11', 'PUMP-12', 'PUMP-14']);
  assert.match(f.comments.find((c) => c.key === 'PUMP-12').text, /SRS-1 \(verifies\) changed in "Pump SRS" v2: parameter: 200ms → 100ms/);

  st = await svc.status(f.deps, 'PUMP');
  assert.equal(st.stats.suspectLinks, 3);
  assert.equal(st.log[0].type, 'changed');

  const ex = await svc.explainChange(f.deps, 'PUMP', 'srs-1');
  assert.equal(ex.revision, 2);
  assert.match(ex.lastChange.before, /200 ms/);

  const imp = await svc.impact(f.deps, 'PUMP', 'HAZ-1');
  assert.deepEqual(imp.impact.map((i) => i.node), ['SRS-1', 'PUMP-11', 'PUMP-12']);

  const bad = await svc.confirm(f.deps, 'PUMP', 'PUMP-13', 'SRS-1');
  assert.equal(bad.ok, false);
  const ok = await svc.confirm(f.deps, 'PUMP', 'PUMP-12', 'SRS-1', 'acc-1');
  assert.deepEqual(ok, { ok: true, issueKey: 'PUMP-12', requirementId: 'SRS-1', revision: 2 });
  st = await svc.status(f.deps, 'PUMP');
  assert.equal(st.stats.suspectLinks, 2);

  // Re-running the trigger for the same version is a no-op.
  f.comments.length = 0;
  assert.deepEqual(await svc.onPageUpdated(f.deps, '100'), [{ project: 'PUMP', changed: 0 }]);
  assert.equal(f.comments.length, 0);
  assert.match(await svc.matrix(f.deps, 'PUMP'), /"SRS-1","software","2"/);
});
