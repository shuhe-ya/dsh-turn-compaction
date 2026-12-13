# Contributing

Bug reports, focused fixes and documentation improvements are welcome. Please keep examples synthetic: do not attach real profile files, model connection settings, tokens, conversation transcripts or personal paths to an issue or pull request.

## Development

The plugin is plain ESM JavaScript with a native DSH client entry. There is no build step. Use Node.js 22.19 or later and an installed DSH **0.2.2-rc.5** runtime.

```sh
# Point to the actual installed @deepseek-ai/dsh package directory.
export DSH_INSTALL_DIR="$(npm root -g)/@deepseek-ai/dsh"
npm test
node --check client.js
npm pack --dry-run --ignore-scripts
```

`npm run test:unit` runs a small dependency-free subset. The complete suite also checks native Session/Inbox/AgentLoop, ConfigEditor persistence and lifecycle behavior using isolated temporary fixtures. It never calls a real model or edits your live profile. Integration tests explicitly skip when the required DSH runtime is missing; a skipped suite is not evidence of runtime compatibility.

## Change rules

- Keep existing package, plugin, sidebar and settings identifiers stable for upgrades.
- The browser embeds `createChannelStore` because it runs in DSH's module loader. When changing the store, update the production copy in `client.js` too; the suite checks exact source equivalence.
- Save only this plugin's settings through native ConfigEditor. Do not directly rewrite a running profile.
- Preserve the distinction between explicit switch intent and a threshold-only edit, and keep row-specific failures visible until resolved.
- Keep cancellation, unloading and queued edits covered. A canceled request does not imply an already-admitted native edit was rolled back.
- Do not infer upstream limit resets from local counters. Describe test doubles, skips and real-system limits accurately.

## Release

Review the explicit package file list, run the full suite, inspect the `.tgz`, and scan the public tree for credentials and private data. Only release reviewed plugin source, synthetic tests, documentation, original artwork and licenses. Use the GitHub privacy email for commits. Do not publish developer diagnostics or native runtime packages.

Compatibility is intentionally pinned to DSH 0.2.2-rc.5. A wider version range requires verification against the relevant native contracts and tests.

Contributions to this repository are licensed under its [MIT license](LICENSE).
