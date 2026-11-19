import test from 'node:test';
import assert from 'node:assert/strict';
import { toPlainText, extractRequirements, classifyChange, diffRequirements, wordDiff } from '../src/engine/requirements.js';
import { parseTraces, buildGraph, suspectLinks, impactOf, coverage, applyDiff, matrixCsv } from '../src/engine/trace.js';
import { SRS_V1, SRS_V2, ISSUES } from './fixtures.js';

const v1 = extractRequirements(toPlainText(SRS_V1));
const v2 = extractRequirements(toPlainText(SRS_V2));

test('extracts requirements from paragraphs and table rows', () => {
  assert.deepEqual([...v1.keys()], ['HAZ-1', 'HAZ-2', 'SRS-1', 'SRS-2', 'SRS-3', 'RC-1']);
  assert.equal(v1.get('HAZ-1').kind, 'hazard');
  assert.equal(v1.get('RC-1').kind, 'riskControl');
  assert.match(v1.get('SRS-1').text, /^The pump shall stop infusion within 200 ms/);
  assert.deepEqual(v1.get('SRS-1').refs, ['HAZ-1']);
});

test('classifies editorial vs substantive changes', () => {
  assert.equal(classifyChange('The pump shall beep.', 'the pump shall beep').substantive, false);
  const p = classifyChange('stop within 200 ms', 'stop within 100 ms');
  assert.equal(p.substantive, true);
  assert.match(p.reasons[0], /parameter: 200 ms → 100 ms/);
  const o = classifyChange('The display should show volume.', 'The display shall show volume.');
  assert.match(o.reasons[0], /obligation: "should" → "shall"/);
});

test('diffs two page versions at requirement level', () => {
  const d = diffRequirements(v1, v2);
  assert.deepEqual(d.added.map((r) => r.id), ['SRS-4']);
  assert.deepEqual(d.modified.map((r) => r.id), ['SRS-1', 'SRS-3']);
  assert.deepEqual(d.editorial.map((r) => r.id), ['SRS-2']);
  assert.deepEqual(d.removed, []);
});

test('word diff marks the changed token', () => {
  const ops = wordDiff('stop within 200 ms now', 'stop within 100 ms now');
  assert.deepEqual(ops, [{ op: '=', text: 'stop within' }, { op: '-', text: '200' }, { op: '+', text: '100' }, { op: '=', text: 'ms now' }]);
});

test('parses trace links from text, labels and test summaries', () => {
  assert.deepEqual(parseTraces(ISSUES[0]), [{ rel: 'implements', target: 'SRS-1' }, { rel: 'implements', target: 'SRS-2' }]);
  assert.deepEqual(parseTraces(ISSUES[1]), [{ rel: 'verifies', target: 'SRS-1' }]);
  assert.deepEqual(parseTraces(ISSUES[3]), [{ rel: 'implements', target: 'SRS-3' }]);
});

function graphAfterChange() {
  const stored1 = applyDiff(new Map(), v1, diffRequirements(new Map(), v1), { pageId: '1', pageVersion: 1 });
  // All links confirmed against revision 1.
  const issues = ISSUES.map((i) => {
    const traces = parseTraces(i);
    return { ...i, traces, confirmed: Object.fromEntries(traces.map((t) => [t.target, 1])) };
  });
  const stored2 = applyDiff(stored1, v2, diffRequirements(v1, v2), { pageId: '1', pageVersion: 2 });
  return { stored1, stored2, issues };
}

test('substantive change bumps revision and turns links suspect; editorial does not', () => {
  const { stored2, issues } = graphAfterChange();
  assert.equal(stored2.get('SRS-1').rev, 2);
  assert.equal(stored2.get('SRS-2').rev, 1);
  assert.equal(stored2.get('SRS-4').rev, 1);
  const s = suspectLinks(buildGraph(stored2, issues));
  assert.deepEqual(s.map((l) => `${l.from}->${l.to}`).sort(), ['PUMP-11->SRS-1', 'PUMP-12->SRS-1', 'PUMP-14->SRS-3']);
  assert.match(s.find((l) => l.from === 'PUMP-12').change.reasons[0], /parameter/);
});

test('impact of a hazard change reaches controls, implementations and tests', () => {
  const { stored2, issues } = graphAfterChange();
  const imp = impactOf(buildGraph(stored2, issues), 'HAZ-1');
  assert.deepEqual(imp.map((i) => `${i.type}:${i.node}`), ['requirement:SRS-1', 'implementation:PUMP-11', 'verification:PUMP-12']);
});

test('coverage finds gaps, suspect rows and dangling links', () => {
  const { stored2, issues } = graphAfterChange();
  const cov = coverage(buildGraph(stored2, issues));
  const status = Object.fromEntries(cov.rows.map((r) => [r.id, r.status]));
  assert.equal(status['SRS-1'], 'suspect');
  assert.equal(status['SRS-2'], 'covered');
  assert.equal(status['SRS-4'], 'gap');
  assert.equal(status['HAZ-1'], 'covered');
  assert.equal(status['RC-1'], 'gap'); // implemented, never verified
  assert.deepEqual(cov.dangling, [{ issue: 'PUMP-16', target: 'SRS-99', rel: 'implements' }]);
  assert.equal(cov.stats.suspectLinks, 3);
  assert.match(matrixCsv(cov).split('\n')[0], /^"ID","Kind"/);
});
