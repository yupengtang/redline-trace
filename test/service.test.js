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
        getConfirmed: async (key) => props.get(key),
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

  assert.deepEqual(await svc.syncRequirements(f.deps, 'PUMP'), { events: [], warnings: [] });
  let st = await svc.status(f.deps, 'PUMP');
  assert.equal(st.stats.suspectLinks, 0);
  assert.equal(f.props.get('PUMP-12')['SRS-1'], 1); // baseline persisted

  // Someone edits the SRS page: 200 ms -> 100 ms, should -> shall, editorial on SRS-2.
  f.page.version = 2;
  f.page.body = SRS_V2;
  const res = await svc.sweepAll(f.deps, '100');
  assert.deepEqual(res, [{ project: 'PUMP', changed: 2, suspects: 3 }]);
  assert.deepEqual(f.comments.map((c) => c.key).sort(), ['PUMP-11', 'PUMP-12', 'PUMP-14']);
  assert.match(f.comments.find((c) => c.key === 'PUMP-12').text, /SRS-1: 200 ms became 100 ms \(page "Pump SRS", version 2\)/);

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
  assert.deepEqual(await svc.sweepAll(f.deps, '100'), [{ project: 'PUMP', changed: 0 }]);
  assert.equal(f.comments.length, 0);
  assert.match(await svc.matrix(f.deps, 'PUMP'), /"SRS-1","software","2"/);
});

test('a link added after the last change is baselined by the sweep, then flagged', async () => {
  const f = fakes();
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100'] });
  await svc.sweepAll(f.deps);
  assert.equal(f.props.size, 0); // first read: no requirement revisions yet
  await svc.sweepAll(f.deps);
  assert.equal(f.props.get('PUMP-12')['SRS-1'], 1);
  f.page.version = 2;
  f.page.body = SRS_V2;
  assert.equal((await svc.sweepAll(f.deps))[0].suspects, 3);
});

test('stale search results right after a baseline do not hide a suspect link', async () => {
  const f = fakes();
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100'] });
  await svc.syncRequirements(f.deps, 'PUMP');
  await svc.status(f.deps, 'PUMP');
  f.deps.jira.searchIssues = async () => ISSUES.map((i) => ({ ...i })); // the index never catches up
  f.page.version = 2;
  f.page.body = SRS_V2;
  assert.equal((await svc.sweepAndStatus(f.deps, 'PUMP')).stats.suspectLinks, 3);
});

test('deleting a requirement and putting it back keeps the link suspect', async () => {
  const f = fakes();
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100'] });
  await svc.sweepAndStatus(f.deps, 'PUMP');
  const edit = async (body) => { f.page.version += 1; f.page.body = body; return svc.sweepAndStatus(f.deps, 'PUMP'); };
  const without = SRS_V1.replace(/<tr><td>SRS-1<.*?<\/tr>\n/, '');
  assert.ok(!without.includes('SRS-1<'));

  assert.equal((await edit(without)).stats.dangling, 3);
  assert.equal((await edit(SRS_V1)).stats.suspectLinks, 0); // same text: still verified
  await edit(without);
  assert.equal((await edit(SRS_V2)).stats.suspectLinks, 3); // different text: flagged
  assert.equal((await svc.explainChange(f.deps, 'PUMP', 'SRS-1')).revision, 2);
  await edit(without.replace('should show', 'shall show'));
  assert.equal((await edit(SRS_V2)).stats.suspectLinks, 3); // not cleared by the round trip
});

test('taking a page out of Settings and adding it back keeps revisions', async () => {
  const f = fakes();
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100'] });
  await svc.sweepAndStatus(f.deps, 'PUMP');
  f.page.version = 2;
  f.page.body = SRS_V2;
  await svc.sweepAndStatus(f.deps, 'PUMP');
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: [] });
  assert.equal((await svc.sweepAndStatus(f.deps, 'PUMP')).stats.requirements, 0);
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100'] });
  const st = await svc.sweepAndStatus(f.deps, 'PUMP');
  assert.equal(st.stats.suspectLinks, 3);
  assert.equal(st.rows.find((x) => x.id === 'SRS-1').rev, 2);
});

test('one failing project or issue does not stop the rest of the sweep', async () => {
  const f = fakes();
  await svc.saveConfig(f.deps, 'BAD', { pageIds: ['100'], jql: 'bad =' });
  await svc.saveConfig(f.deps, 'PUMP', { pageIds: ['100'] });
  const search = f.deps.jira.searchIssues;
  f.deps.jira.searchIssues = async (jql) => { if (jql === 'bad =') throw new Error('bad JQL'); return search(jql); };
  const first = await svc.sweepAll(f.deps);
  assert.deepEqual(first, [{ project: 'BAD', error: 'bad JQL' }, { project: 'PUMP', changed: 0 }]);
  await svc.status(f.deps, 'PUMP');
  const comment = f.deps.jira.comment;
  f.deps.jira.comment = async (key, text) => { if (key === 'PUMP-11') throw new Error('forbidden'); return comment(key, text); };
  f.page.version = 2;
  f.page.body = SRS_V2;
  const res = (await svc.sweepAll(f.deps))[1];
  assert.deepEqual(res.failed, ['PUMP-11: forbidden']);
  assert.deepEqual(f.comments.map((c) => c.key).sort(), ['PUMP-12', 'PUMP-14']);
});

// Several pages, each a list of [id, text], and issues that link to them.
function multi(pages, issues) {
  const f = fakes();
  const versions = {};
  const bodies = {};
  const put = (id, lines) => { versions[id] = (versions[id] || 0) + 1; bodies[id] = lines.map(([r, t]) => `<p>${r}: ${t}</p>`).join(''); };
  for (const [id, lines] of Object.entries(pages)) put(id, lines);
  f.deps.confluence.getPage = async (id) => { if (!bodies[id]) throw new Error(`404 page ${id}`); return { id, title: `Page ${id}`, version: versions[id], body: bodies[id] }; };
  f.deps.jira.searchIssues = async () => issues.map((i) => ({ ...i, confirmed: f.props.get(i.key) }));
  return { ...f, put, look: () => svc.sweepAndStatus(f.deps, 'P'), use: (...ids) => svc.saveConfig(f.deps, 'P', { pageIds: ids }) };
}
const P1 = { key: 'P-1', type: 'Task', summary: 'Implements SRS-1' };
const row = (st, id) => st.rows.find((r) => r.id === id);

test('an unreadable page is a warning and loses nothing', async () => {
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms']], 2: [['SRS-9', 'beep']] }, [P1]);
  await f.use('1', '2');
  await f.look();
  const getPage = f.deps.confluence.getPage;
  f.put('1', [['SRS-1', 'stop in 100 ms']]);
  f.deps.confluence.getPage = async (id) => { if (id === '2') throw new Error('503'); return getPage(id); };
  const st = await f.look();
  assert.equal(st.stats.suspectLinks, 1);
  assert.equal(st.stats.requirements, 2);
  assert.match(st.warnings[0], /Page 2 could not be read/);
  assert.equal(f.comments.length, 1);
  await f.use('1', '99999');
  assert.match((await f.look()).warnings[0], /99999/);
});

test('an ID on two pages belongs to the first page and does not flip', async () => {
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms'], ['SRS-3', 'x']], 2: [['SRS-9', 'beep']] }, [P1]);
  await f.use('1', '2');
  await f.look();
  f.put('2', [['SRS-9', 'beep'], ['SRS-1', 'stop in 100 ms']]);
  assert.equal(row(await f.look(), 'SRS-1').text, 'stop in 200 ms');
  f.put('2', [['SRS-9', 'beep']]);
  let st = await f.look();
  assert.deepEqual([row(st, 'SRS-1').rev, st.stats.suspectLinks, st.stats.dangling], [1, 0, 0]);
  f.put('2', [['SRS-9', 'beep'], ['SRS-1', 'stop in 200 ms']]);
  f.put('1', [['SRS-3', 'x']]); // moved, same text
  st = await f.look();
  assert.deepEqual([row(st, 'SRS-1').rev, st.stats.suspectLinks], [1, 0]);
  assert.ok(!st.log.some((e) => e.type === 'removed'));
  assert.equal(f.comments.length, 0);
});

test('confirm checks the revision on screen and survives a stale search index', async () => {
  const both = { key: 'P-1', type: 'Task', summary: 'Implements SRS-1 and SRS-2' };
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms'], ['SRS-2', 'at 60 dB']] }, [both]);
  await f.use('1');
  await f.look();
  f.put('1', [['SRS-1', 'stop in 100 ms'], ['SRS-2', 'at 65 dB']]);
  assert.equal((await f.look()).stats.suspectLinks, 2);
  const frozen = f.props.get('P-1');
  f.deps.jira.searchIssues = async () => [{ ...both, confirmed: { ...frozen } }];
  assert.equal((await svc.confirm(f.deps, 'P', 'P-1', 'SRS-1', undefined, 1)).ok, false);
  const res = await svc.confirmAndStatus(f.deps, 'P', 'P-1', 'SRS-1', undefined, 2);
  assert.deepEqual(res.status.suspects.map((s) => s.to), ['SRS-2']);
  await svc.confirm(f.deps, 'P', 'P-1', 'SRS-2', undefined, 2);
  assert.deepEqual(f.props.get('P-1'), { 'SRS-1': 2, 'SRS-2': 2 });
  assert.equal((await svc.confirmAnywhere(f.deps, 'P-1', 'srs-2')).ok, true);
});

test('failed writes are warnings, and comments cut off by a crash are sent later', async () => {
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms']] }, [P1, { key: 'P-2', type: 'Task', summary: 'Implements SRS-1' }]);
  await f.use('1');
  const { setConfirmed } = f.deps.jira;
  f.deps.jira.setConfirmed = async (key, map) => { if (key === 'P-2') throw new Error('403'); return setConfirmed(key, map); };
  assert.match((await f.look()).warnings[0], /P-2 could not be saved/);
  f.put('1', [['SRS-1', 'stop in 100 ms']]);
  await svc.syncRequirements(f.deps, 'P'); // the sweep died here
  await f.look();
  assert.deepEqual(f.comments.map((c) => c.key), ['P-1']);
  await f.look();
  assert.equal(f.comments.length, 1);
  f.deps.jira.comment = async () => { throw new Error('400'); };
  const res = await svc.confirm(f.deps, 'P', 'P-1', 'SRS-1');
  assert.equal(res.ok, true);
  assert.match(res.warning, /no comment/);
});

test('data stored by the first version is read again without false alarms', async () => {
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms'], ['SRS-2', 'beep']] }, [P1]);
  await f.use('1');
  const old = { id: 'SRS-1', kind: 'software', text: 'stop in 200', refs: [], pageId: '1', rev: 3, lastChange: null };
  f.kv.set('reqs:P', { 'SRS-1': old });
  f.kv.set('page:P:1', { version: 1, title: 'Page 1', reqs: { 'SRS-1': old } });
  f.props.set('P-1', { 'SRS-1': 3 });
  const st = await f.look();
  assert.deepEqual([row(st, 'SRS-1').rev, row(st, 'SRS-1').text, st.stats.requirements, st.stats.suspectLinks], [3, 'stop in 200 ms', 2, 0]);
  f.put('1', [['SRS-1', 'stop in 100 ms'], ['SRS-2', 'beep']]);
  assert.equal((await f.look()).stats.suspectLinks, 1);
});

test('sample data can be loaded again after a failure', async () => {
  const f = multi({}, []);
  const titles = new Set();
  let broken = true;
  f.deps.confluence.createPage = async (_, title, body) => {
    if (titles.has(title)) throw new Error('400 A page with this title already exists');
    titles.add(title);
    f.deps.confluence.getPage = async (id) => ({ id, title, version: 1, body });
    return { id: String(titles.size), url: null };
  };
  let n = 0;
  f.deps.jira.issueTypes = async () => [{ id: '1', name: 'Task' }];
  f.deps.jira.createIssue = async () => { if (broken) throw new Error('issue type'); return `P-${++n}`; };
  f.deps.jira.markDone = async () => {};
  await assert.rejects(svc.loadSample(f.deps, 'P', 'DHF'), /issue type/);
  broken = false;
  const res = await svc.loadSample(f.deps, 'P', 'DHF');
  assert.deepEqual([res.pageId, res.issues.length], ['2', 11]);
  assert.equal((await f.look()).stats.requirements, 8);
});

test('the sample uses an issue type the project has', async () => {
  const f = multi({}, []);
  const used = new Set();
  let pages = 0;
  f.deps.confluence.createPage = async (_, title, body) => {
    f.deps.confluence.getPage = async (id) => ({ id, title, version: 1, body });
    return { id: String(++pages), url: null };
  };
  let n = 0;
  f.deps.jira.createIssue = async (_, __, typeId) => { used.add(typeId); return `P-${++n}`; };
  f.deps.jira.markDone = async () => {};
  // A project created in Chinese: epic, subtask, task, story.
  f.deps.jira.issueTypes = async () => [{ id: '1', name: '长篇故事', hierarchyLevel: 1 }, { id: '2', name: 'Subtask', subtask: true, hierarchyLevel: -1 }, { id: '3', name: '任务', hierarchyLevel: 0 }, { id: '4', name: '故事', hierarchyLevel: 0 }];
  await svc.loadSample(f.deps, 'P', 'DHF');
  assert.deepEqual([...used], ['3']);
  used.clear();
  f.deps.jira.issueTypes = async () => [{ id: '5', name: 'Bug', hierarchyLevel: 0 }, { id: '6', name: 'Task', hierarchyLevel: 0 }];
  await svc.loadSample(f.deps, 'P', 'DHF');
  assert.deepEqual([...used], ['6']);
  // Nothing usable: say so, and don't leave a page behind.
  f.deps.jira.issueTypes = async () => [{ id: '1', name: 'Epic', hierarchyLevel: 1 }];
  await assert.rejects(svc.loadSample(f.deps, 'P', 'DHF'), /no issue type/);
  assert.equal(pages, 2);
});

test('a requirement stays suspect until every link to it is confirmed', async () => {
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms']] }, [{ ...P1, done: true }, { key: 'P-2', type: 'Task', summary: 'Verifies SRS-1', done: true }]);
  await f.use('1');
  assert.equal(row(await f.look(), 'SRS-1').status, 'covered');
  f.put('1', [['SRS-1', 'stop in 100 ms']]);
  await f.look();
  const frozen = new Map(f.props); // from here on the search index is behind
  const search = f.deps.jira.searchIssues;
  f.deps.jira.searchIssues = async () => (await search()).map((i) => ({ ...i, confirmed: frozen.get(i.key) }));
  let st = (await svc.confirmAndStatus(f.deps, 'P', 'P-2', 'SRS-1')).status;
  assert.deepEqual([row(st, 'SRS-1').status, st.stats.gaps, st.gaps.length], ['suspect', 1, 1]);
  assert.match(st.gaps[0].problems[0], /implementation is suspect/);
  st = (await svc.confirmAndStatus(f.deps, 'P', 'P-1', 'SRS-1')).status;
  assert.deepEqual([row(st, 'SRS-1').status, st.suspects.length, st.stats.gaps], ['covered', 0, 0]);
});

test('a suspect link shows everything that changed since it was verified', async () => {
  const f = multi({ 1: [['SRS-1', 'stop in 200 ms when blocked']] }, [P1]);
  await f.use('1');
  await f.look();
  f.put('1', [['SRS-1', 'stop in 100 ms when blocked']]);
  await f.look();
  f.put('1', [['SRS-1', 'stop in 100 ms when occluded']]);
  let [s] = (await f.look()).suspects;
  assert.equal(s.change.before, 'stop in 200 ms when blocked');
  assert.match(s.change.reasons.join('; '), /200 ms became 100 ms.*occluded/);
  f.put('1', [['SRS-1', 'stop in 200 ms when blocked']]);
  [s] = (await f.look()).suspects;
  assert.deepEqual(s.change.reasons, ['changed, then changed back']);
});

test('Settings accepts page links, and duplicate pages are pointed out', async () => {
  const f = multi({ 1: [['SRS-1', 'a b']], 2: [['SRS-1', 'a b']] }, [P1]);
  await f.use('https://x.atlassian.net/wiki/spaces/DHF/pages/1/Pump+3', 'https://x.atlassian.net/wiki/spaces/DHF/pages/edit-v2/2', 'nonsense');
  const st = await f.look();
  assert.deepEqual(st.config.pageIds, ['1', '2']);
  assert.match(st.warnings[0], /"Page 2" repeats SRS-1, already defined on "Page 1"/);
});
