export const SRS_V1 = `<h1>Infusion pump software requirements</h1>
<p>HAZ-1: Occlusion of the line delays therapy and can cause over-pressure.</p>
<p>HAZ-2: Free flow delivers an unintended bolus.</p>
<table><tr><th>ID</th><th>Requirement</th></tr>
<tr><td>SRS-1</td><td>The pump shall stop infusion within 200 ms when an occlusion is detected (mitigates HAZ-1).</td></tr>
<tr><td>SRS-2</td><td>The pump shall raise an audible alarm of at least 65 dB on occlusion.</td></tr>
<tr><td>SRS-3</td><td>The display should show the remaining volume in mL.</td></tr></table>
<p>RC-1: The door sensor shall block flow when the cassette door is open (mitigates HAZ-2).</p>`;

// v2: SRS-1 tightened to 100 ms, SRS-2 editorial only, SRS-3 should->shall,
// SRS-4 added, RC-1 unchanged.
export const SRS_V2 = `<h1>Infusion pump software requirements</h1>
<p>HAZ-1: Occlusion of the line delays therapy and can cause over-pressure.</p>
<p>HAZ-2: Free flow delivers an unintended bolus.</p>
<table><tr><th>ID</th><th>Requirement</th></tr>
<tr><td>SRS-1</td><td>The pump shall stop infusion within 100 ms when an occlusion is detected (mitigates HAZ-1).</td></tr>
<tr><td>SRS-2</td><td>The pump shall raise an audible alarm of at least 65 dB on occlusion</td></tr>
<tr><td>SRS-3</td><td>The display shall show the remaining volume in mL.</td></tr>
<tr><td>SRS-4</td><td>The pump shall log every alarm with a timestamp.</td></tr></table>
<p>RC-1: The door sensor shall block flow when the cassette door is open (mitigates HAZ-2).</p>`;

export const ISSUES = [
  { key: 'PUMP-11', type: 'Story', summary: 'Occlusion stop path', description: 'Implements SRS-1 and SRS-2', labels: [], done: true },
  { key: 'PUMP-12', type: 'Test', summary: 'SRS-1 occlusion stop timing', description: '', labels: [], done: true },
  { key: 'PUMP-13', type: 'Test', summary: 'Alarm loudness', description: 'verifies SRS-2', labels: [], done: true },
  { key: 'PUMP-14', type: 'Story', summary: 'Remaining volume widget', description: '', labels: ['implements:SRS-3'], done: false },
  { key: 'PUMP-15', type: 'Story', summary: 'Door interlock', description: 'implements RC-1', labels: [], done: true },
  { key: 'PUMP-16', type: 'Bug', summary: 'Old requirement', description: 'implements SRS-99', labels: [], done: false },
];
