// Sample design-control data: an infusion pump's software requirements,
// hazards and risk controls, plus the Jira work that implements and verifies
// them. Used by "Load sample data" so anyone can see the app work in minutes.

export const SAMPLE_PAGE_TITLE = 'Infusion Pump SRS and Risk Controls';

export const SAMPLE_PAGE_BODY = `<p>Software requirements specification and risk controls for the infusion pump controller (IEC 62304 software safety class C). Each line starting with an identifier is tracked by Redline Trace.</p>
<h2>Hazards (ISO 14971)</h2>
<p>HAZ-1: Occlusion of the infusion line delays therapy and can cause over-pressure.</p>
<p>HAZ-2: Free flow when the cassette door is open delivers an unintended bolus.</p>
<p>HAZ-3: An incorrect dose is delivered because the programmed rate is misread.</p>
<h2>Risk controls</h2>
<p>RC-1: The door sensor shall block flow within 50 ms when the cassette door is opened (mitigates HAZ-2).</p>
<p>RC-2: The pump shall require confirmation of any rate above 500 mL/h before starting (mitigates HAZ-3).</p>
<h2>Software requirements</h2>
<table><tbody>
<tr><th>ID</th><th>Requirement</th></tr>
<tr><td>SRS-1</td><td>The pump shall stop infusion within 200 ms when an occlusion is detected (mitigates HAZ-1).</td></tr>
<tr><td>SRS-2</td><td>The pump shall raise an audible alarm of at least 65 dB when an occlusion is detected.</td></tr>
<tr><td>SRS-3</td><td>The display should show the remaining volume in mL, updated every second.</td></tr>
<tr><td>SRS-4</td><td>The pump shall log every alarm with a timestamp and the active rate.</td></tr>
<tr><td>SRS-5</td><td>The pump shall reject a programmed rate above 999 mL/h.</td></tr>
<tr><td>SRS-6</td><td>The pump shall resume infusion only after the user clears the occlusion alarm.</td></tr>
</tbody></table>`;

// Issue type names depend on the site's language and the project template, so
// "Task" may not exist. Any ordinary type will do for the sample.
export function sampleIssueType(types) {
  const usable = (types || []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  return usable.find((t) => t.name === 'Task') || usable[0] || null;
}

// done: transition to a Done status after creation.
export const SAMPLE_ISSUES = [
  { summary: 'Occlusion detection and stop path', description: 'Implements SRS-1 and SRS-6. Pressure sensor sampled at 1 kHz.', done: true },
  { summary: 'Occlusion alarm sounder driver', description: 'Implements SRS-2.', done: true },
  { summary: 'Remaining volume widget', description: 'Implements SRS-3.', done: false },
  { summary: 'Alarm event log', description: 'Implements SRS-4.', done: true },
  { summary: 'Rate entry validation', description: 'Implements SRS-5 and RC-2.', done: true },
  { summary: 'Door interlock firmware', description: 'Implements RC-1.', done: true },
  { summary: 'Test: occlusion stop time under 200 ms', description: 'Verifies SRS-1. Bench test with a clamped line, 30 runs.', labels: ['test'], done: true },
  { summary: 'Test: alarm loudness at 1 m', description: 'Verifies SRS-2.', labels: ['test'], done: true },
  { summary: 'Test: rate limits and confirmation', description: 'Verifies SRS-5 and RC-2.', labels: ['test'], done: true },
  { summary: 'Test: alarm log contents', description: 'Verifies SRS-4.', labels: ['test'], done: false },
  { summary: 'Test: resume after occlusion', description: 'Verifies SRS-6.', labels: ['test'], done: true },
];
