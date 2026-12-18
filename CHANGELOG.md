# Changelog

## Unreleased

- Support DSH 0.3.0-rc.4 alongside the existing supported releases.
- Skip inner summary retries on `IMAGE_OFFLOAD_REQUIRED` so DSH's native `compaction/summary-error` image-offload recovery runs in both retry modes.

## 0.5.5

- Recognize Chinese and English 100-model-turn errors when the summary adapter returns plain text or a JSON error body. A session turn-limit code alone is not enough. Ordinary calls and the route's retry policy are unchanged.

## 0.5.4

- Retry failed summary requests inside the original compaction transaction using the summary route's resolved DSH policy. Discard partial output before each attempt. Keep ordinary conversation requests and existing settings unchanged.
- Stop on recognized upstream 100-turn conversation limits. Time-based quotas continue to follow the route policy. Cancel pending retries on Stop or unload, and let a caller stop waiting for another caller's compaction independently.
- Refresh the plugin and sidebar icons and give the refresh button its own symbol.

## 0.5.3

- Support DSH 0.2.2-rc.1 through 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1 with the same settings and route identifiers.
- Use DSH's owner-only Fetch routes on both generations of Connection. Retain the legacy request check where provided.
- Check native compaction, tool pairing and projection capabilities before installing a request hook. Keep settings read-only when the native editor is unavailable.
- Add a local version matrix covering native session restoration, settings, request handling, version checks and Web slot declarations.

## 0.5.2

- Fix a settings-save/unload wait cycle: requests waiting for a native configuration edit can settle when canceled or disposed, and deferred callbacks reject before writing stale changes.
- Keep queued threshold edits aligned with the latest explicit switch intent, including rapid on/off interactions.
- Preserve failures per route so a successful save on another route does not erase recovery information.
- Add regression coverage for lifecycle concurrency and queued UI state.
- Publish MIT-licensed source, synthetic tests, bilingual usage, architecture and flow documentation.

## 0.5.1

- Restore the full unsent input batch in order after a compaction failure using the native next-step inbox.
- Preserve independent switch-off actions while a threshold is invalid or conflicted.
- Handle newer switch intent during in-flight saves and conflict recovery.

## 0.5.0

- Add editable reply thresholds for each configured model route, defaulting to 90.
- Preserve thresholds when routes are disabled and re-enabled.
- Show enabled routes directly and collapse other configured routes by default.
