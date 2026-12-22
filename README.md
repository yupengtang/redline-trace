# Redline Trace

A Forge app for Jira and Confluence. When a requirement changes on a Confluence page, it flags the Jira issues linked to that requirement, so someone can check whether the work and the tests still match it.

It is aimed at medical device software teams (IEC 62304, ISO 14971), who have to show that every requirement was built and tested. Any team that gives its requirements IDs like `SRS-12` can use it.

## How it works

Requirements are lines, list items or table rows that start with an ID:

```
SRS-12: The pump shall stop infusion within 200 ms when an occlusion is detected.
HAZ-3: An incorrect dose is delivered because the programmed rate is misread.
```

Jira issues point at them with `implements SRS-12`, `verifies SRS-12` or `mitigates HAZ-3` in the summary or description, or with a label like `verifies:SRS-12`. An issue of type Test that has no such link but mentions a requirement ID in its summary counts as verifying it.

The app checks the configured pages every five minutes and each time the project page is opened. Changes to case, punctuation, spacing or hyphens between words are ignored. A different number or unit, a different obligation word (`should` to `shall`) or new wording gives the requirement a new revision. Issues linked to it become suspect and get a comment with the text before and after. They stay suspect until someone confirms they were checked again, which is also recorded as a comment. If a requirement is deleted and comes back later, it keeps its revision.

The project page has tabs for suspect links, the trace matrix (also as CSV text), impact, gaps and settings. The Rovo agent, Redline, can answer the same questions and confirm a re-verification. Everything except the confirm action is also an MCP tool through `rovo:mcp`.

The agent only answers about projects the person asking can open. Confirming needs edit permission on the issue, and only project admins can change the settings.

## Code

- `src/engine/`: reading pages, change classification, the trace graph. No Forge imports.
- `src/service.js`: what the app does, with storage and API clients passed in.
- `src/actions.js`: what people can ask for, from the project page, the Rovo agent or an MCP client, with the permission check for each request.
- `src/index.js`: Forge resolvers, the scheduled sweep and the Forge API calls the rest of the code uses.
- `src/frontend/`: UI Kit screens.
- `test/`: run with Node, no site needed.

## Development

```
npm install
npm test
forge register
forge deploy
forge install
```

Run `forge install` for Jira first and then again for Confluence. Both use the same installation, so they share one copy of the app's data.

## License

Apache-2.0
