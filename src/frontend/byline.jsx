import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Lozenge, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

function Byline() {
  const [data, setData] = useState(null);
  useEffect(() => { invoke('pageStatus').then(setData); }, []);
  if (!data) return <Text>Loading…</Text>;
  if (!data.watching.length) return <Text>This page is not a tracked requirement source.</Text>;
  return (
    <Stack space="space.100">
      <Lozenge appearance="inprogress">Tracked by Redline Trace</Lozenge>
      <Text>Projects: {data.watching.join(', ')}. Substantive edits to requirement lines mark linked Jira items as suspect.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><Byline /></React.StrictMode>);
