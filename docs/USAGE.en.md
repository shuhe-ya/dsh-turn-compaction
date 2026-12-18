# Turn-based compaction

Plugin 0.5.5 supports DSH `0.2.2-rc.1` through `0.2.2-rc.5`, `0.2.3-alpha.4`, `0.3.0-rc.1` and `0.3.0-rc.4`. Use a Node.js version supported by your DSH release. Upgrading preserves existing rules and routes.

1. Open **Turn-based compaction** in the left navigation.
2. Enabled routes are visible. Expand Other routes to see the rest, or Choose routes to enable when none are on.
3. Set the reply threshold separately for each route, such as 80 or 90. Press Enter or move focus out of the row to save. Use an integer of at least 2.
4. Switch changes save immediately. Turning off preserves the threshold; turning back on reuses it. Editing a threshold does not enable the route. Rows stay in place until refreshing or reopening.

The page lists routes you added in Model services. Unconfigured built-in providers are hidden by default. If you remove a route, its saved rule stays visible so you can turn it off or adjust its threshold. Restore the route in Model services before turning it back on. New routes default to off. Return to the page or use the refresh icon after adding or renaming a route. The plugin detail page also offers **Manage route switches**.

On enables every model on that route: compact before the next request after the chosen reply threshold. Recent retention defaults to 6 and is safely reduced for smaller thresholds. Off stores a disabled rule with the same threshold. Other routes are preserved. Updating does not rewrite legacy rules; editing a route normalizes its rules while retaining its threshold.

## Saving and retrying

Changes queue in order. Editing the threshold alone leaves the switch as it is.

- **Save failed.** Compare the saved value with the draft on that row. **Retry save** uses the latest input. **Use current settings** discards your changes for that row. Saving another route leaves the error visible.
- **Unconfirmed result.** Later writes pause. Choose **Refresh routes** to check what was saved. The queue resumes after verification without automatically repeating the failed write.
- **Another page changed this route.** Review the values, then choose **Use current settings** or **Apply my changes**. Refreshing, pressing Enter or leaving the row will preserve the conflict.
- **Invalid or conflicting threshold.** You can still turn the route off. The saved threshold remains in effect and the draft stays visible. If the backend is disabled, enable it in Plugins first.

## Runtime behavior

The counter follows effective model-reply history, including tool-call replies. Several tool calls in one reply count once. Summary requests are auxiliary and do not add main-conversation replies. After compaction the count is recomputed from remaining history. Tool/result pairing can increase retention beyond six replies.

The plugin retries only failed summary model requests, using the route DSH chose for the summary. Each attempt discards partial output and stays within the same compaction transaction. Truncation, invalid output and commit errors keep the native failure path.

- **Transient errors only** follows the route's error codes, retry count and delays. A count of zero disables retries. An HTTP/2 error classified as `PI_AI_ERROR` must be eligible under the route's settings.
- **All errors** can keep retrying even for authentication and quota failures, which may incur additional costs. Stop or unloading the plugin cancels the wait.
- Both modes stop with `TURN_COMPACTION_LIMIT_100` on an explicit upstream 100-turn conversation limit. The plugin recognizes Chinese and English messages, or a session turn-limit code paired with a 100-turn count in the same error. The code alone is insufficient. Time-based quotas and unrecognized errors follow the route policy.
- Both modes skip inner retries on `IMAGE_OFFLOAD_REQUIRED` and hand the error directly to DSH's native `compaction/summary-error` recovery so older images can be offloaded before retrying summarization.

A final compaction failure pauses the turn and prepends the entire unsent batch to the native next-step inbox in its original order, ahead of input received while waiting. The plugin never switches routes or creates sessions automatically. On the next wake, later input and one queued turn may join the recovered batch under DSH's native rules; this is not an exact rollback of the original claim boundaries. Explicit Stop does not requeue canceled input. For `TURN_COMPACTION_REPAIR_REQUIRED`, inspect the compaction record; you can turn off the route or start a new conversation manually. Already replaced history is not automatically rolled back.

Summaries can omit details and add model calls and cost. The DSH threshold does not establish that an upstream counter resets. Real-relay turn limits have not been integration-tested. Turning off stops future triggers, not existing history replacements.

The plugin only saves its own compaction settings. It does not modify model connections, credentials or existing global compaction settings.
