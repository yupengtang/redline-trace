import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, CodeBlock, DynamicTable, Form, FormFooter, FormSection, Heading, Inline, Label, Lozenge,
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

// Unchanged text goes in word by word so that the line wraps like a sentence.
// Each word has its own Box: Text elements next to each other get a top margin.
function Diff({ ops }) {
  if (!ops) return null;
  const parts = ops.flatMap((o) => (o.op === '=' ? o.text.split(' ').filter(Boolean).map((text) => ({ op: '=', text })) : [o]));
  return (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      {parts.map((o, i) =>
        o.op === '=' ? <Box key={i}><Text>{o.text}</Text></Box>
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
        <Box key={`${s.from}-${s.to}-${s.rel}`} xcss={card}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance="removed">suspect</Lozenge>
              <Strong>{s.from}</Strong><Text>{s.rel} {s.to} (now revision {s.reqRev})</Text>
            </Inline>
            <Text>{s.issueSummary}</Text>
            {s.change && <Text>Why: {s.change.reasons.join('; ')} (page version {s.change.pageVersion})</Text>}
            {s.change && <Diff ops={s.change.diff} />}
            <Inline><Button appearance="primary" isDisabled={busy} onClick={() => onConfirm(s.from, s.to, s.reqRev)}>Mark re-verified</Button></Inline>
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

function Matrix({ data }) {
  const [csv, setCsv] = useState(null);
  useEffect(() => setCsv(null), [data]); // out of date after a reload
  const head = { cells: ['ID', 'Statement', 'Implemented by', 'Verified by', 'Status'].map((c) => ({ key: c, content: c })) };
  const rows = data.rows.map((r) => ({
    key: r.id,
    cells: [
      { key: 'id', content: `${r.id} r${r.rev}` },
      { key: 's', content: r.text },
      { key: 'i', content: r.kind === 'hazard' ? `controls: ${r.controls.join(', ') || '-'}` : r.implementedBy.join(', ') || '-' },
      { key: 'v', content: r.verifiedBy.join(', ') || '-' },
      { key: 'st', content: <Lozenge appearance={STATUS[r.status]}>{r.status}</Lozenge> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Inline><Button onClick={async () => setCsv(csv ? null : await invoke('matrix'))}>{csv ? 'Hide CSV' : 'Show as CSV'}</Button></Inline>
      {csv && <CodeBlock text={csv} language="text" />}
      <DynamicTable head={head} rows={rows} rowsPerPage={15} emptyView="No requirements found on the configured pages." />
    </Stack>
  );
}

function Impact() {
  const [id, setId] = useState('');
  const [res, setRes] = useState(null);
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="end">
        <Box><Label labelFor="imp">Requirement or hazard ID</Label><Textfield id="imp" value={id} onChange={(e) => setId(e.target.value)} placeholder="HAZ-1" /></Box>
        <Button onClick={async () => setRes(await invoke('impact', { requirementId: id }))}>Show impact</Button>
      </Inline>
      {res && !res.found && <SectionMessage appearance="warning"><Text>There is no {res.requirementId} on your requirement pages.</Text></SectionMessage>}
      {res && res.found && (
        <Stack space="space.100">
          <Text><Strong>{res.requirementId}</Strong> r{res.revision}: {res.text}</Text>
          {res.impact.length ? res.impact.map((n) => (
            <Text key={`${n.node}-${n.via}`}>{'   '.repeat(n.depth - 1)}↳ <Strong>{n.node}</Strong> ({n.type}, via {n.via})</Text>
          )) : <Text>Nothing depends on it.</Text>}
        </Stack>
      )}
    </Stack>
  );
}

function Settings({ config, onSaved }) {
  const { handleSubmit, register } = useForm({ defaultValues: { pages: config.pageIds.join(', '), jql: config.jql } });
  const [error, setError] = useState(null);
  const save = async (v) => {
    try {
      const res = await invoke('saveConfig', { config: { pageIds: v.pages.split(/[\s,]+/), jql: v.jql } });
      setError(res.ok ? null : res.reason);
      if (res.ok) onSaved();
    } catch (e) {
      setError(String(e.message || e));
    }
  };
  return (
    <Form onSubmit={handleSubmit(save)}>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      <FormSection>
        <Label labelFor="pages">Confluence requirement pages (IDs or links, separated by commas)</Label>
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
      setState(res.ok ? { done: res } : { error: res.reason });
      if (res.ok) onLoaded();
    } catch (e) {
      setState({ error: String(e.message || e) });
    }
  };
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Strong>Try it with sample data</Strong>
        <Text>This creates a requirements page for an infusion pump in the Confluence space you choose, and eleven issues in this project that link to it. Edit a requirement on the page, then come back here to see which issues need another look.</Text>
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
  const [config, setConfig] = useState(null);
  const load = async () => {
    try {
      setError(null);
      setData(await invoke('status'));
    } catch (e) {
      // Usually a mistake in Settings, so Settings has to stay reachable.
      setConfig(await invoke('getConfig').catch(() => null));
      setData(null);
      setError(String(e.message || e));
    }
  };
  useEffect(() => { load(); }, []);
  const confirm = async (issueKey, requirementId, revision) => {
    setBusy(true);
    try {
      const res = await invoke('confirm', { issueKey, requirementId, revision });
      setData(res.status);
      setError(res.ok ? null : res.reason);
    } catch (e) {
      setError(String(e.message || e));
    }
    setBusy(false);
  };
  const banner = error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data && error) return <Stack space="space.300">{banner}{config && <Settings config={config} onSaved={load} />}</Stack>;
  if (!data) return <Spinner label="Reading requirements and trace links" />;
  const s = data.stats;
  const unconfigured = !data.config.pageIds.length;
  return (
    <Stack space="space.300">
      {banner}
      {data.warnings.map((w) => <SectionMessage key={w} appearance="warning"><Text>{w}</Text></SectionMessage>)}
      <Inline space="space.200" shouldWrap>
        <Stat label="Coverage" value={`${s.coveragePct}%`} />
        <Stat label="Requirements" value={s.requirements} />
        <Stat label="Hazards" value={s.hazards} />
        <Stat label="Suspect links" value={s.suspectLinks} tone={s.suspectLinks ? 'removed' : 'success'} />
        <Stat label="Gaps" value={s.gaps} tone={s.gaps ? 'moved' : 'success'} />
        <Stat label="Dangling refs" value={s.dangling} />
      </Inline>
      {unconfigured && <SectionMessage appearance="information"><Text>Add the Confluence pages that hold your requirements in Settings, or load the sample below to try it out.</Text></SectionMessage>}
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
              {data.dangling.map((d) => <Text key={`${d.issue}-${d.target}-${d.rel}`}><Strong>{d.issue}</Strong> {d.rel} {d.target}, which is on no requirement page</Text>)}
              {!data.gaps.length && !data.dangling.length && <Text>No gaps.</Text>}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel><Box padding="space.200"><Settings config={data.config} onSaved={load} /></Box></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
