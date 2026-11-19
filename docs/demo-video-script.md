# Redline Trace demo video script

Target length 2:50 (judges watch the first 3 minutes; the hard limit is 5). Screen recording at 1920x1080, browser zoom 110 %, voice-over recorded separately. Site: redline-trace-dev.atlassian.net, Jira project PUMP, Confluence space DHF.

## Before recording

1. Reset the demo: a fresh project (for example PUMP2) with the sample loaded, so every link starts verified and the page is at version 1.
2. Open three tabs: the Confluence page "Infusion Pump SRS and Risk Controls", the Redline Trace project page, and issue "Test: occlusion stop time under 200 ms".
3. Hide bookmarks and notifications. Close the cookie banner.

## Shots and voice-over

| Time | Screen | Voice-over |
|---|---|---|
| 0:00 to 0:20 | Confluence page, slow scroll over hazards, risk controls, SRS table | "Medical device teams write requirements in Confluence and verify them in Jira. When a requirement changes, every test that verified the old text stops being evidence. Most teams find out at the audit." |
| 0:20 to 0:40 | Redline Trace project page: coverage, requirements, hazards, zero suspect links | "Redline Trace reads every requirement line on your pages and every implements or verifies link in Jira. Here: eight requirements, three hazards, no suspect links." |
| 0:40 to 1:10 | Edit the page: 200 ms becomes 100 ms on SRS-1, should becomes shall on SRS-3, add a missing full stop on SRS-2. Publish. | "Now a systems engineer tightens the occlusion stop time, makes the display requirement mandatory, and fixes a typo." |
| 1:10 to 1:40 | Back to Redline Trace, refresh. Suspect links appear with red and green word diffs and the reason line. | "Redline compares the page requirement by requirement. The typo is editorial, so nothing happens. The time limit is a parameter change and should to shall is an obligation change, so every item linked to SRS-1 and SRS-3 is now suspect, with exactly what changed." |
| 1:40 to 2:00 | Open the test issue: the SUSPECT comment with before and after text | "The owners hear about it where they work: a comment on each affected issue, with the old and new text." |
| 2:00 to 2:20 | Click Mark re-verified; the count drops; show the audit comment with the @mention | "After the bench test is re-run against 100 ms, one click records the re-verification against revision 2, with who and when, as audit evidence." |
| 2:20 to 2:40 | Impact tab: type HAZ-1, show the chain. Trace matrix tab. | "Before you change anything, ask what it touches: hazard to risk control to requirement to the code and tests. And the trace matrix is always current." |
| 2:40 to 2:50 | Rovo chat: "Which links are suspect right now?" answer with IDs (skip if Rovo is unavailable; show the MCP tool list instead) | "The same answers are available to Rovo and to any MCP client. Redline Trace: change control that keeps up with your team." |

## Notes

- Keep every number on screen consistent with the voice-over (counts change if the demo is not reset).
- Do not claim regulatory compliance; say "traceability evidence", not "compliant".
- Upload to YouTube as public; title "Redline Trace: suspect-link traceability for Jira and Confluence (Codegeist 2026)".
