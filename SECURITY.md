# Security and privacy

## Data handled by the plugin

The settings page reads local metadata for routes already configured in DSH Model services and saves this plugin's per-route compaction rules through DSH's native ConfigEditor. It does not read API keys, change model connections, call model discovery, collect analytics or send telemetry.

The counter keeps structural event metadata, not copies of message text. Actual compaction uses DSH's native backend and its configured model; conversation content selected for summarization is handled by that backend and can be sent to the model provider. Summaries can omit details and incur extra model usage and cost.

The settings endpoint uses DSH's authenticated connection routing, validates request shape and revisions, and requires a JSON request with a dedicated same-origin request header. It rejects edits while unavailable or when a newer revision exists. It does not offer a standalone unauthenticated server.

## Reporting

Please do not put secrets or real conversation data in a public issue. Use GitHub's **Report a vulnerability** option on this repository if available. For non-sensitive bugs, a public issue should include the plugin version, DSH version, synthetic reproduction steps, and a redacted error code.

No maintainer needs your API key, vault master password, full profile or complete session log to review a report. If an issue requires private material, agree on a suitable private channel first and share only the minimum necessary.

## Public release contents

Public releases contain plugin-owned source, synthetic fixtures, documentation, original artwork and licenses. They exclude live profiles, credentials, personal files, conversation logs, developer archives and unrelated projects. Test domains ending in `.invalid` and values explicitly labelled synthetic are deliberate test data.

This project does not probe, disable or evade provider restrictions. A local compaction threshold does not prove that an upstream session limit resets.
