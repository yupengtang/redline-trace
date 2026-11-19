import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Form, FormFooter, FormSection, Heading, Inline, Label, Lozenge,
  SectionMessage, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Text, Textfield, xcss, useForm,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const STATUS = { covered: 'success', gap: 'moved', suspect: 'removed' };
const card = xcss({ padding: 'space.200', borderRadius: 'border.radius', backgroundColor: 'elevation.surface.sunken' });
const del = xcss({ backgroundColor: 'color.background.danger', paddingInline: 'space.050' });
const ins = xcss({ backgroundColor: 'color.background.success', paddingInline: 'space.050' });

function Stat({ label, value, tone }) {
  return (
    <Box xcss={card}>
      <Stack space="space.050">
        <Text>{label}</Text>
        <Heading as="h2">{tone ? <Lozenge appearance={tone} isBold>{String(value)}</Lozenge> : String(value)}</Heading>
      </Stack>
    </Box>
  );
}

function Diff({ ops }) {
  if (!ops) return null;
  return (
    <Inline space="space.050" shouldWrap>
      {ops.map((o, i) =>
        o.op === '=' ? <Text key={i}>{o.text}</Text>
          : <Box key={i} xcss={o.op === '-' ? del : ins}><Text>{o.op === '-' ? `−${o.text}` : `+${o.text}`}</Text></Box>,
      )}
    </Inline>
  );
}

function Suspects({ data, onConfirm, busy }) {
  if (!data.suspects.length) return <SectionMessage appearance="success"><Text>No suspect links. Every trace link was verified against the current requirement text.</Text></SectionMessage>;
  return (
    <Stack space="space.200">
      {data.suspects.map((s) => (
        <Box key={`${s.from}-${s.to}`} xcss={card}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance="removed">suspect</Lozenge>
              <Strong>{s.from}</Strong><Text>{s.rel} {s.to} (now revision {s.reqRev})</Text>
            </Inline>
            <Text>{s.issueSummary}</Text>
            {s.change && <Text>Why: {s.change.reasons.join('; ')} (page version {s.change.pageVersion})</Text>}
            {s.change && <Diff ops={s.change.diff} />}
            <Inline><Button appearance="primary" isDisabled={busy} onClick={() => onConfirm(s.from, s.to)}>Mark re-verified</Button></Inline>
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

function Matrix({ data }) {
  const head = { cells: ['ID', 'Statement', 'Implemented by', 'Verified by', 'Status'].map((c) => ({ key: c, content: c })) };
  const rows = data.rows.map((r) => ({
    key: r.id,
    cells: [
      { key: 'id', content: `${r.id} r${r.rev}` },
      { key: 's', content: r.text },
      { key: 'i', content: r.kind === 'hazard' ? `controls: ${r.controls.join(', ') || '—'}` : r.implementedBy.join(', ') || '—' },
      { key: 'v', content: r.verifiedBy.join(', ') || '—' },
      { key: 'st', content: <Lozenge appearance={STATUS[r.status]}>{r.status}</Lozenge> },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={15} emptyView="No requirements found on the configured pages." />;
}

function Impact() {
  const [id, setId] = useState('');
  const [res, setRes] = useState(null);
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="end">
        <Box><Label labelFor="imp">Requirement or hazard ID</Label><Textfield id="imp" value={id} onChange={(e) => setId(e.target.value)} placeholder="HAZ-1" /></Box>
        <Button onClick={async () => setRes(await invoke('impact', { requirementId: id }))}>Analyse impact</Button>
      </Inline>
      {res && !res.found && <SectionMessage appearance="warning"><Text>Unknown ID {res.requirementId}.</Text></SectionMessage>}
      {res && res.found && (
        <Stack space="space.100">
          <Text><Strong>{res.requirementId}</Strong> r{res.revision}: {res.text}</Text>
          {res.impact.length ? res.impact.map((n) => (
            <Text key={n.node}>{'   '.repeat(n.depth - 1)}↳ <Strong>{n.node}</Strong> ({n.type}, via {n.via})</Text>
          )) : <Text>Nothing downstream.</Text>}
        </Stack>
      )}
    </Stack>
  );
}

function Settings({ config, onSaved }) {
  const { handleSubmit, register } = useForm({ defaultValues: { pages: config.pageIds.join(', '), jql: config.jql } });
  const save = async (v) => {
    await invoke('saveConfig', { config: { pageIds: v.pages.split(/[\s,]+/), jql: v.jql } });
    onSaved();
  };
  return (
    <Form onSubmit={handleSubmit(save)}>
      <FormSection>
        <Label labelFor="pages">Confluence requirement page IDs (comma separated)</Label>
        <Textfield id="pages" {...register('pages')} />
        <Label labelFor="jql">Jira scope (JQL)</Label>
        <Textfield id="jql" {...register('jql')} />
      </FormSection>
      <FormFooter><Button appearance="primary" type="submit">Save</Button></FormFooter>
    </Form>
  );
}

function SampleLoader({ onLoaded }) {
  const [space, setSpace] = useState('');
  const [state, setState] = useState(null);
  const run = async () => {
    setState({ busy: true });
    try {
      const res = await invoke('loadSample', { spaceKey: space });
      setState({ done: res });
      onLoaded();
    } catch (e) {
      setState({ error: String(e.message || e) });
    }
  };
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Strong>Try it with sample data</Strong>
        <Text>Creates an infusion-pump requirements page (hazards, risk controls, software requirements) in a Confluence space, plus implementation and test items in this project. Then edit a requirement on that page and watch the links turn suspect.</Text>
        <Inline space="space.100" alignBlock="end">
          <Box><Label labelFor="space">Confluence space key</Label><Textfield id="space" value={space} onChange={(e) => setSpace(e.target.value)} placeholder="DHF" /></Box>
          <Button appearance="primary" isDisabled={!space || state?.busy} onClick={run}>Load sample data</Button>
        </Inline>
        {state?.busy && <Spinner label="Creating sample data" />}
        {state?.done && <SectionMessage appearance="success"><Text>Created page {state.done.pageId} and {state.done.issues.length} issues.</Text></SectionMessage>}
        {state?.error && <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>}
      </Stack>
    </Box>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = async () => {
    try { setError(null); setData(await invoke('status')); } catch (e) { setError(String(e.message || e)); }
  };
  useEffect(() => { load(); }, []);
  const confirm = async (issueKey, requirementId) => {
    setBusy(true);
    await invoke('confirm', { issueKey, requirementId });
    await load();
    setBusy(false);
  };
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Reading requirements and trace links" />;
  const s = data.stats;
  const unconfigured = !data.config.pageIds.length;
  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        <Stat label="Coverage" value={`${s.coveragePct}%`} />
        <Stat label="Requirements" value={s.requirements} />
        <Stat label="Hazards" value={s.hazards} />
        <Stat label="Suspect links" value={s.suspectLinks} tone={s.suspectLinks ? 'removed' : 'success'} />
        <Stat label="Gaps" value={s.gaps} tone={s.gaps ? 'moved' : 'success'} />
        <Stat label="Dangling refs" value={s.dangling} />
      </Inline>
      {unconfigured && <SectionMessage appearance="information"><Text>Add the Confluence page IDs of your requirements and risk documents in Settings, or load the sample below.</Text></SectionMessage>}
      {unconfigured && <SampleLoader onLoaded={load} />}
      <Tabs id="redline-tabs">
        <TabList>
          <Tab>Suspect links</Tab>
          <Tab>Trace matrix</Tab>
          <Tab>Impact</Tab>
          <Tab>Gaps</Tab>
          <Tab>Settings</Tab>
        </TabList>
        <TabPanel><Box padding="space.200"><Suspects data={data} onConfirm={confirm} busy={busy} /></Box></TabPanel>
        <TabPanel><Box padding="space.200"><Matrix data={data} /></Box></TabPanel>
        <TabPanel><Box padding="space.200"><Impact /></Box></TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <Stack space="space.100">
              {data.gaps.map((g) => <Text key={g.id}><Strong>{g.id}</Strong> ({g.kind}): {g.problems.join('; ')}</Text>)}
              {data.dangling.map((d) => <Text key={`${d.issue}-${d.target}`}><Strong>{d.issue}</Strong> {d.rel} {d.target}, which is on no requirement page</Text>)}
              {!data.gaps.length && !data.dangling.length && <Text>No gaps.</Text>}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel><Box padding="space.200"><Stack space="space.300"><Settings config={data.config} onSaved={load} /><SampleLoader onLoaded={load} /></Stack></Box></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
