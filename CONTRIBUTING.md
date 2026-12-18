# Contributing

Bug reports, focused fixes and documentation improvements are welcome. Please keep examples synthetic: do not attach real profile files, model connection settings, tokens, conversation transcripts or personal paths to an issue or pull request.

## Development

The plugin is plain ESM JavaScript with a native DSH client entry. There is no build step. Use one of the [supported DSH releases](README.md#安装) and a Node.js version that meets its requirements. Node.js 24.22.3 works across the matrix.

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

## Compatibility matrix

With a separate DSH installation for each release, pass the actual `@deepseek-ai/dsh` package directories in any order. For example, if each installation lives under a version-named directory in `$RUNTIMES`, run this in Bash.

```sh
npm run test:matrix -- \
  "$RUNTIMES"/0.2.2-rc.{1,2,3,4,5}/node_modules/@deepseek-ai/dsh \
  "$RUNTIMES"/{0.2.3-alpha.4,0.3.0-rc.1,0.3.0-rc.4}/node_modules/@deepseek-ai/dsh
```

The runner checks the exact versions listed in `engines.dsh`, creates a temporary home per run and rejects missing, duplicate or unexpected releases, failed tests and skips. It performs no downloads. Native tests exercise the installed Connection service with synthetic identities, provider metadata, Settings, ConfigEditor, Session and compaction services. Web slot checks inspect the shipped client bundles. Test actual rendered interactions in a connected browser separately.

To support another release, check its upgrade guide and native APIs. Add its exact version to `engines.dsh` and both compaction peers, update the boundary cases in `tests/compatibility.test.js`, run the matrix and verify a clean install of the same archive on each version.

Contributions to this repository are licensed under its [MIT license](LICENSE).
