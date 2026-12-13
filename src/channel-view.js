// Pure grouping and threshold-editing policy; the browser carries the same functions without a
// runtime import. tests/channel-view.test.js verifies that the copies match.
export function pinChannelGroups(channels) {
  return channels.filter(channel => channel.enabled).map(channel => channel.id);
}

export function groupChannels(channels, pinnedIds) {
  const pinned = new Set(pinnedIds);
  const primary = [];
  const other = [];
  for (const channel of channels) {
    (pinned.has(channel.id) ? primary : other).push(channel);
  }
  return { primary, other };
}

export function channelDisclosureLabel(groups) {
  return groups.primary.length > 0 ? 'otherChannels' : 'chooseChannels';
}

export function parseTriggerTurns(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 2 ? parsed : null;
}

export function channelUpdate(provider, draft, enabled) {
  const triggerTurns = parseTriggerTurns(draft ?? String(provider.triggerTurns));
  if (triggerTurns === null) {
    if (enabled !== false) return { valid: false, patch: null, target: null };
    return {
      valid: true,
      patch: provider.enabled ? { provider: provider.id, enabled: false } : null,
      target: { id: provider.id, enabled: false, triggerTurns: provider.triggerTurns },
      preserveDraft: true,
    };
  }
  const patch = { provider: provider.id };
  if (draft !== undefined && triggerTurns !== provider.triggerTurns) patch.triggerTurns = triggerTurns;
  if (typeof enabled === 'boolean' && enabled !== provider.enabled) patch.enabled = enabled;
  const changed = Object.keys(patch).length > 1;
  return {
    valid: true,
    patch: changed ? patch : null,
    target: { id: provider.id, enabled: enabled ?? provider.enabled, triggerTurns },
  };
}

export function channelDisplayEnabled(provider, pending, queued) {
  const target = queued.findLast(item => item.id === provider.id);
  return target?.enabled ?? (pending?.id === provider.id ? pending.enabled : provider.enabled);
}

export function matchesChannelUpdate(data, target) {
  const saved = data.providers.find(provider => provider.id === target.id);
  return saved?.enabled === target.enabled && saved?.triggerTurns === target.triggerTurns;
}

export function channelDraftValue(values, id) {
  return Object.hasOwn(values, id) ? values[id] : undefined;
}

export function hasUnsavedChannelDrafts(data, drafts) {
  return (data?.providers ?? []).some(provider => {
    const value = channelDraftValue(drafts, provider.id);
    return value !== undefined && parseTriggerTurns(value) !== provider.triggerTurns;
  });
}
