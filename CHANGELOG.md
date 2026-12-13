# Changelog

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
