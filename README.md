# Redline Trace

Suspect-link traceability for regulated software teams, built on Atlassian Forge for Jira and Confluence, with a Rovo agent and an MCP server.

Medical-device software teams (IEC 62304, ISO 14971) keep requirements, hazards and risk controls in Confluence and the work that implements and verifies them in Jira. When a requirement changes, every test that verified the old text is no longer evidence. Most teams find that out at audit time. Redline Trace finds out the moment the page is saved.

## What it does

- Reads requirement lines (`SRS-12: The pump shall ...`, `HAZ-3: ...`, `RC-4: ...`) from the Confluence pages you choose, in paragraphs, lists or tables.
- On every page update, diffs the page at the requirement level and classifies each change. Editorial edits (case, punctuation, spacing) are ignored. A parameter change (`200 ms` to `100 ms`), an obligation change (`should` to `shall`) or a wording change bumps the requirement's revision.
- Marks every Jira item that implements or verifies a changed requirement as suspect, and comments on it with the before text, the after text and the reason.
- Clears a suspect link only when someone confirms it was re-reviewed or re-verified against the new revision, with an audit comment.
- Answers "if HAZ-1 changes, what must we re-check?" with the chain hazard, risk control, requirement, implementation, verification.
- Shows coverage (implemented, verified, passed, not suspect), gaps, dangling references and the trace matrix, and exports it as CSV.

Jira items trace to requirements by writing `implements SRS-12`, `verifies SRS-12` or `mitigates HAZ-3` in the summary or description, or with labels such as `verifies:SRS-12`. A Test issue whose summary starts with a requirement ID verifies it.

## Surfaces

- Jira project page: suspect links with word-level diffs and one-click re-verification, trace matrix, impact explorer, gaps, settings.
- Confluence byline item: shows whether a page is a tracked requirement source.
- Rovo agent "Redline" with six actions (status, suspects, impact, change explanation, matrix export, confirm).
- `rovo:mcp` server exposing the five read actions as MCP tools.

## Layout

- `src/engine/` pure logic: requirement extraction, change classification, word diff, trace graph, suspect links, impact, coverage, CSV.
- `src/service.js` product logic over injected stores and API clients.
- `src/index.js` Forge adapters (resolver, trigger, actions).
- `src/frontend/` UI Kit screens.
- `test/` Node tests, including an end-to-end run against fakes.

## Develop

```
npm install
npm test
forge register
forge deploy
forge install
```

## License

Apache-2.0
