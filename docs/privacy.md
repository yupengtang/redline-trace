# Redline Trace privacy policy

Redline Trace is an Atlassian Forge app. It runs on Atlassian's infrastructure ("Runs on Atlassian") and sends no data to any server outside Atlassian.

What the app reads: the Confluence pages you configure as requirement sources, and the Jira issues in the scope you configure (summary, description, labels, type, status).

What the app stores, inside Forge storage on your site: the project configuration (page IDs, JQL), the requirement text and revision history extracted from those pages, and a log of requirement changes. It stores no names, email addresses or account IDs.

What the app writes to your site: an issue property recording which requirement revision each trace link was verified against, comments on Jira issues when a link becomes suspect or is re-verified, and, only when you click "Load sample data", a sample Confluence page and sample Jira issues.

Uninstalling the app removes its Forge storage. Comments and issue properties it wrote stay in Jira until you delete them.

Contact: open an issue in this repository.
