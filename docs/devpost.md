# Devpost submission draft

Category: Specialized Industries. Bonus tracks: Best Agents (rovo:agent with six rovo:action modules), Best app with Atlassian MCP (rovo:mcp).

## Name

Redline Trace

## Tagline

When a requirement changes in Confluence, every Jira test that verified the old text gets flagged before the auditor finds it.

## Inspiration

Medical-device software is built under IEC 62304 and ISO 14971. Teams keep requirements, hazards and risk controls in Confluence and the work that implements and verifies them in Jira. The weak point is change. When someone edits "the pump shall stop within 200 ms" to "within 100 ms", the test that passed last month no longer proves anything, yet it still shows green. Requirements tools have a name for this, a suspect link, but teams on Jira and Confluence usually track it in a spreadsheet, and the gap tends to surface during an audit.

## What it does

Redline Trace reads requirement lines such as `SRS-12`, `HAZ-3` and `RC-4` from the Confluence pages you choose, whether they sit in paragraphs, lists or tables. It keeps a revision of each one. When a page changes, it compares the requirements one by one and classifies the change. Editorial edits like case, punctuation and spacing are ignored. A parameter change, an obligation change (`should` to `shall`) or a wording change bumps the revision.

Every Jira item that implements or verifies a changed requirement is then marked suspect and gets a comment with the old text, the new text and the reason. The link clears only when a person confirms the item was re-reviewed or re-verified against the new revision, and that confirmation is written back as an audit comment.

The Jira project page shows suspect links with word-level diffs, the full trace matrix (exportable as CSV), coverage, gaps and dangling references. An impact view answers "if HAZ-1 changes, what do we have to re-check?" by walking hazard, risk control, requirement, implementation and verification.

Traceability needs no new fields. Writing `implements SRS-12` or `verifies SRS-12` in a summary or description, or adding a label like `verifies:SRS-12`, is enough.

## Rovo agent and MCP

The Rovo agent "Redline" has six actions: trace status, suspect links, impact analysis, change explanation, matrix export and confirming a re-verification. The five read actions are also exposed as tools through a `rovo:mcp` server, so the same answers are available to any MCP client.

## How I built it

The core is a pure JavaScript engine with no Forge dependencies: requirement extraction, change classification, word diff, the trace graph, suspect-link state, impact, coverage and CSV. A service layer runs the product logic over injected stores and API clients, and a thin Forge layer adapts it to resolvers, a scheduled trigger and Rovo actions. Because the engine and service take fakes, the test suite runs end to end without a site. The UI is built with UI Kit.

## Challenges

The Confluence page-updated trigger never fired for this app, and Jira and Confluence installs keep separate storage. I moved change detection to the Jira side: a sweep runs every five minutes and also whenever the project page is opened, so a change is picked up within minutes of a save. Other lessons came from ESM interop with Forge packages, a Jira property endpoint that returns an empty body, and scope changes that need a major-version upgrade on each product.

## Accomplishments

A change to one sentence in Confluence turns into a precise, explained task in Jira without anyone maintaining a spreadsheet. The classifier is strict enough to ignore a fixed typo and still catch a changed unit or a weakened "shall".

## What I learned

Traceability is mostly a change-management problem, not a linking problem. Keeping the engine pure made it much easier to reason about edge cases than testing through the Forge runtime.

## What's next

Baselines that freeze a requirement set for a release, signed re-verification for teams under 21 CFR Part 11, and support for test management apps that store results outside Jira issues.

## Built with

Atlassian Forge, Jira, Confluence, Rovo, MCP, JavaScript, Node.js, UI Kit

## Try it

Installation link for judges: (from the developer console, Distribution page)
Setup: install on Jira and Confluence, open the Redline Trace project page in Jira, load the sample data (a Confluence space with an infusion-pump requirements page and a Jira project with linked tasks and tests), then edit a requirement on the Confluence page and reopen the project page.
