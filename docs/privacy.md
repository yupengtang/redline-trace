# Redline Trace privacy policy

Redline Trace is an Atlassian Forge app. It runs on Atlassian's infrastructure and does not send data to any server outside Atlassian. If your admin lets an outside AI client use the app's MCP tools, that client receives the answers, including requirement text and issue keys.

What the app reads: the Confluence pages you configure as requirement sources, and the Jira issues in the scope you configure (summary, description, labels, type, status). It also checks whether the person using it may open the project, edit the issue or change the settings.

What the app stores, inside Forge storage on your site: the project configuration (project key, page IDs, JQL), the titles and version numbers of those pages, the requirement text and revision history taken from them, including requirements that were later deleted from the page, and a log of requirement changes. It adds no names, email addresses or account IDs to that storage.

What the app writes to your site: an issue property recording which requirement revision each trace link was verified against, comments on Jira issues when a link becomes suspect or is re-verified, and, only when you click "Load sample data", a sample Confluence page and sample Jira issues. The comment on a re-verified link mentions the person who confirmed it.

When you uninstall the app, its Forge storage is deleted. Atlassian keeps a recoverable copy for 28 days. Comments and issue properties the app wrote stay in Jira until you delete them.

Contact: open an issue in this repository.
