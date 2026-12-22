import test from 'node:test';
import assert from 'node:assert/strict';
import { toPlainText, adfText } from '../src/engine/storage.js';
import { extractRequirements, classifyChange, diffRequirements, wordDiff } from '../src/engine/requirements.js';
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
  assert.match(p.reasons[0], /200 ms became 100 ms/);
  const o = classifyChange('The display should show volume.', 'The display shall show volume.');
  assert.match(o.reasons[0], /"should" became "shall"/);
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
  assert.match(s.find((l) => l.from === 'PUMP-12').change.reasons[0], /200 ms became 100 ms/);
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

test('table cells saved by the Confluence editor (each wrapped in <p>) stay one requirement per row', () => {
  const storage = '<table data-layout="default"><tbody><tr><th><p>ID</p></th><th><p>Requirement</p></th></tr>'
    + '<tr><td ac:local-id="a"><p local-id="b">SRS-1</p></td><td><p>The pump shall stop infusion within 100 ms.</p></td></tr>'
    + '<tr><td><p>SRS-3</p></td><td><p>The display shall show the remaining volume.</p><p>Updated every second.</p></td></tr>'
    + '</tbody></table>';
  const reqs = extractRequirements(toPlainText(storage));
  assert.deepEqual([...reqs.keys()], ['SRS-1', 'SRS-3']);
  assert.equal(reqs.get('SRS-1').text, 'The pump shall stop infusion within 100 ms.');
  assert.equal(reqs.get('SRS-3').text, 'The display shall show the remaining volume. Updated every second.');
});

test('lower-case IDs link only to requirements that exist', () => {
  const known = (id) => id === 'SRS-12';
  assert.deepEqual(parseTraces({ summary: 'implements srs-12' }, known), [{ rel: 'implements', target: 'SRS-12' }]);
  assert.deepEqual(parseTraces({ summary: 'Verify sha-256 checksum' }, known), []);
  assert.deepEqual(parseTraces({ summary: 'verifies SRS-99' }, known), [{ rel: 'verifies', target: 'SRS-99' }]);
});

test('punctuation that carries a value is not editorial', () => {
  const same = [['over-pressure', 'over pressure'], ['a limit of 1,000 mL', 'a limit of 1000 mL'], ['log alarms: rate, time', 'Log alarms rate time.'], ['the pump - when on - beeps', 'the pump when on beeps'], ['5 ml', '5 mL'],
    ['within 200 ms.', 'within 200ms.'], ['10% load', '10 % load'], ['≥5 V', '≥ 5 V'], ['accept 5–10 V', 'accept 5 - 10 V'], ['to −5 °C', 'to -5 °C'], ['5 min', '5 Min'], ['beep (loud)!', 'beep loud']];
  const differ = [['1,000 mL', '1.000 mL'], ['within .5 s', 'within 5 s'], ['within 0.5 s', 'within 05 s'], ['5 mW', '5 MW'], ['at -5 C', 'at 5 C'], ['at 10:30', 'at 1030'], ['up to 5 mL/h', 'up to 5 mL h'],
    ['if state != idle', 'if state = idle'], ['5 mΩ', '5 MΩ'], ['10 MB log', '10 Mb log'], ['5 mM', '5 mm'], ['rates in [0, 999) mL/h', 'rates in (0, 999] mL/h'], ['= (rate + bolus) * time', '= rate + (bolus * time)'], ['zones A-D', 'zones A, D']];
  for (const [a, b] of same) assert.equal(classifyChange(a, b).substantive, false, `${a} / ${b}`);
  for (const [a, b] of differ) assert.equal(classifyChange(a, b).substantive, true, `${a} / ${b}`);
});

test('reads what the Confluence editor really stores', () => {
  const read = (html) => Object.fromEntries([...extractRequirements(toPlainText(html))].map(([id, r]) => [id, r.text]));
  const macro = (name, params, body = '') => `<ac:structured-macro ac:name="${name}">${Object.entries(params).map(([k, v]) => `<ac:parameter ac:name="${k}">${v}</ac:parameter>`).join('')}${body}</ac:structured-macro>`;
  const status = (title, colour) => macro('status', { title, colour });
  assert.deepEqual(read(macro('expand', { title: 'Details' }, '<ac:rich-text-body><p>SRS-1: shall x</p><p>SRS-2: shall y</p></ac:rich-text-body>')), { 'SRS-1': 'shall x', 'SRS-2': 'shall y' });
  assert.deepEqual(read(`<table><tr><td><p>SRS-1</p></td><td><p>shall x</p></td><td><p>${status('DRAFT', 'Yellow')}</p></td></tr></table>`), read(`<table><tr><td><p>SRS-1</p></td><td><p>shall x</p></td><td><p>${status('DRAFT', 'Green')}</p></td></tr></table>`));
  assert.deepEqual(read('<p>SRS-1: hold 37&deg;C &plusmn;2, &#8804; 5 V &amp;lt;</p>'), { 'SRS-1': 'hold 37°C ±2, ≤ 5 V &lt;' });
  assert.deepEqual(read('<p>SRS-1: within <ac:link><ac:plain-text-link-body><![CDATA[200 ms > 1]]></ac:plain-text-link-body></ac:link> of x</p>'), { 'SRS-1': 'within 200 ms > 1 of x' });
  assert.deepEqual(read('<table>\n<tr>\n<td>\n<p>SRS-1</p>\n</td>\n<td>\n<p>shall stop\nwithin 200 ms</p>\n</td>\n</tr>\n</table>'), { 'SRS-1': 'shall stop within 200 ms' });
  assert.deepEqual(read('<p>SRS-1: shall stop<br />within 200 ms<br/>SRS-2: shall beep</p>'), { 'SRS-1': 'shall stop within 200 ms', 'SRS-2': 'shall beep' });
  assert.deepEqual(read('<p>SRS-1: shall <del>not</del> beep</p><p><del>SRS-2: gone</del></p>'), { 'SRS-1': 'shall beep' });
  assert.deepEqual(read('<p>SRS-1: done by <time datetime="2027-01-01" /></p>'), { 'SRS-1': 'done by 2027-01-01' });
  assert.deepEqual(read('<ul><li>SRS-1: shall x<ul><li>SRS-2: shall y</li></ul></li></ul>'), { 'SRS-1': 'shall x', 'SRS-2': 'shall y' });
  assert.deepEqual(read('<table><tr><td>SRS-1</td><td>shall stop</td><td /></tr><tr><td><p>SRS-2</p></td><td><p>shall beep</p></td><td><p /></td></tr></table>'), { 'SRS-1': 'shall stop', 'SRS-2': 'shall beep' });
  assert.deepEqual(read(`${macro('panel', {}, '<ac:parameter ac:name="title" /><ac:rich-text-body><p>SRS-1: a b</p></ac:rich-text-body>')}<p>SRS-2: c d</p>${macro('info', { title: 'x' })}`), { 'SRS-1': 'a b', 'SRS-2': 'c d' });
  assert.deepEqual(read('<p>SRS-1: shall stop<br/>- SRS-2: shall beep<br/>- after 5 s</p>'), { 'SRS-1': 'shall stop', 'SRS-2': 'shall beep - after 5 s' });
  assert.deepEqual(read('<table><tr><td><p>SRS-1: shall stop</p><p>SRS-2: shall beep</p></td></tr></table>'), { 'SRS-1': 'shall stop', 'SRS-2': 'shall beep' });
  assert.deepEqual(read('<table><tr><td><p>SRS-1</p></td><td><p>shall stop</p></td><td><p>HAZ-1</p><p>HAZ-2</p></td></tr></table>'), { 'SRS-1': 'shall stop | HAZ-1 HAZ-2' });
  assert.deepEqual(read('<p>SRS-1:shall x</p><p>SRS-2 — shall y</p><p>SRS-3 up to 10<sup>3</sup> Pa</p><p>SRS-4.2: not an ID</p>'), { 'SRS-1': 'shall x', 'SRS-2': 'shall y', 'SRS-3': 'up to 10³ Pa' });
});

test('reads the ways people list IDs in Jira', () => {
  const ids = (description) => parseTraces({ description }).map((t) => t.target);
  for (const text of ['Implements SRS-1, SRS-2, and SRS-3.', 'Implements SRS-1; SRS-2/SRS-3', 'implements SRS-1 SRS-2 & SRS-3', 'Implements:\n\nSRS-1\n\nSRS-2\n\nSRS-3\n']) assert.deepEqual(ids(text), ['SRS-1', 'SRS-2', 'SRS-3'], text);
  assert.deepEqual(ids('Implements SRS-1\n\nSRS-5 is out of scope'), ['SRS-1']);
  assert.deepEqual(ids('Implements SHA-256 and verifies UTF-8 input'), []);
  const adf = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Implements SRS-1' }, { type: 'hardBreak' }, { type: 'text', text: 'Verifies SRS-2' }] }] };
  assert.deepEqual(parseTraces({ description: adfText(adf) }), [{ rel: 'implements', target: 'SRS-1' }, { rel: 'verifies', target: 'SRS-2' }]);
});
