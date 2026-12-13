import { channelDraftValue, channelDisplayEnabled, channelUpdate, matchesChannelUpdate, parseTriggerTurns } from './channel-view.js';

// The browser carries this exact function; the scope tests compare its source.
// No DOM, timers, credentials or transport globals: request is the real adapter.
export function createChannelStore({ request }) {
  let state = { data:null, loading:true, pending:null, queued:[], error:'', verified:false, announcement:null, grouping:0, drafts:{}, fieldErrors:{}, conflicts:{}, saveFailures:{} };
  let disposed = false;
  let running = false;
  let serial = 0;
  let active = null;
  const queue = [];
  const listeners = new Set();
  const draftMeta = new Map();
  const publish = patch => {
    if (disposed) return;
    state = { ...state, ...patch };
    state = { ...state, queued:queueView() };
    for (const notify of listeners) notify();
  };
  const providerAt = (data, id) => data?.providers.find(provider => provider.id === id);
  const stamp = (data, id) => {
    const provider = providerAt(data, id);
    return provider ? JSON.stringify([provider.enabled, provider.triggerTurns, data.rules?.filter(rule => rule.provider === id)]) : null;
  };
  const without = (values, id) => { const next = { ...values }; delete next[id]; return next; };
  function queueView() {
    const enabled = new Map((state.data?.providers ?? []).map(provider => [provider.id, provider.enabled]));
    if (state.pending) enabled.set(state.pending.id, state.pending.enabled);
    return queue.filter(item => item.kind === 'save').map(item => {
      const value = typeof item.enabled === 'boolean' ? item.enabled : enabled.get(item.id) ?? item.target.enabled;
      enabled.set(item.id, value);
      return { ...item.target, enabled:value };
    });
  }
  function recordFailure(item, code, uncertain = false) {
    const previous = channelDraftValue(state.saveFailures, item.id);
    const enabled = item.enabled ?? previous?.enabled;
    const { id, switchVersion, draftVersion, submittedBase, consumeDraft, closeOnly, failureVersion, target } = item;
    const submitted = uncertain ? {
      id, enabled:item.enabled, switchVersion, draftVersion, submittedBase, consumeDraft, closeOnly, failureVersion, target,
    } : undefined;
    const conflicts = channelDraftValue(state.conflicts, id)
      ? { ...state.conflicts, [id]:conflictFor(id, item) } : state.conflicts;
    publish({ conflicts, saveFailures:{ ...state.saveFailures, [id]:{
      code, uncertain, submitted, version:++serial, enabled,
      switchVersion:item.enabled === undefined ? previous?.switchVersion : item.switchVersion,
      base:item.enabled === undefined && typeof previous?.enabled === 'boolean' ? previous.base : item.submittedBase ?? item.base,
      target:{ ...item.target, ...(typeof enabled === 'boolean' ? { enabled } : {}) }, draftVersion:item.draftVersion,
    } }, announcement:null });
  }
  function draftPatchWithout(id) {
    draftMeta.delete(id);
    return { drafts:without(state.drafts, id), fieldErrors:without(state.fieldErrors, id) };
  }
  function conflictFor(id, intent, conflicts = state.conflicts) {
    const previous = channelDraftValue(conflicts, id);
    const newerSwitch = typeof intent?.enabled === 'boolean'
      && (previous?.switchVersion === undefined || intent.switchVersion >= previous.switchVersion);
    return { ...previous, id, name:providerAt(state.data, id)?.name ?? intent?.name ?? id,
      ...(newerSwitch ? { enabled:intent.enabled, switchVersion:intent.switchVersion } : {}) };
  }
  function markConflict(id, intent) {
    publish({ conflicts:{ ...state.conflicts, [id]:conflictFor(id, intent) }, error:'', announcement:null });
  }
  function acceptData(data, own = null) {
    let drafts = state.drafts;
    let fieldErrors = state.fieldErrors;
    let conflicts = { ...state.conflicts };
    // A later GET can confirm a write whose response and first read-back
    // both failed. Rebase only that request, preserving newer local edits.
    if (!own) {
      for (const failure of Object.values(state.saveFailures)) {
        if (failure.uncertain && matchesChannelUpdate(data, failure.submitted.target)) {
          own = failure.submitted;
          break; // Unverified state pauses the queue after the first unknown write.
        }
      }
    }
    if (own) {
      const meta = draftMeta.get(own.id);
      if (own.consumeDraft && meta?.version === own.draftVersion) {
        drafts = without(drafts, own.id);
        fieldErrors = without(fieldErrors, own.id);
        draftMeta.delete(own.id);
      } else if (meta?.base === own.submittedBase) {
        // A later edit made during our own save is still unsaved. Move only its
        // baseline over that confirmed write; never clear the newer text.
        meta.base = stamp(data, own.id);
      }
      for (const item of queue) {
        if (item.kind === 'save' && item.id === own.id && item.base === own.submittedBase) item.base = stamp(data, own.id);
      }
      const conflict = channelDraftValue(conflicts, own.id);
      // Confirm only switch intentions no newer than this user action. Both
      // queued and in-flight requests must preserve a later click.
      if (own.enabled === false && conflict && (conflict.switchVersion === undefined || conflict.switchVersion <= own.switchVersion)) {
        if (channelDraftValue(drafts, own.id) === undefined) delete conflicts[own.id];
        else conflicts[own.id] = { ...conflict, enabled:undefined, switchVersion:undefined };
      }
    }
    for (const [id, meta] of draftMeta) {
      if (meta.base !== stamp(data, id)) {
        const failure = channelDraftValue(state.saveFailures, id);
        const intent = failure && !matchesChannelUpdate(data, failure.target) ? failure : null;
        conflicts[id] = conflictFor(id, intent, conflicts);
      }
    }
    const saveFailures = { ...state.saveFailures };
    for (const [id, failure] of Object.entries(saveFailures)) {
      // Only a result matching the failed action resolves it. Saving another
      // field or another route must not silently erase an unsaved switch.
      const ownsFailure = own?.id === id && (own.failureVersion === failure.version
        || (typeof own.enabled === 'boolean' && failure.switchVersion !== undefined && own.switchVersion >= failure.switchVersion)
        || (failure.enabled === undefined && failure.draftVersion !== undefined && own.draftVersion >= failure.draftVersion));
      const resolvesFailure = ownsFailure && (typeof own.enabled === 'boolean'
        || (failure.enabled === undefined && !own.closeOnly));
      if (resolvesFailure || matchesChannelUpdate(data, failure.target)) delete saveFailures[id];
      else {
        let remaining = failure;
        if (own?.id === id && failure.base === own.submittedBase) remaining = { ...remaining, base:stamp(data, id), target:{ ...failure.target, ...(typeof failure.enabled === 'boolean' && own.consumeDraft ? { triggerTurns:providerAt(data, id).triggerTurns } : {}) } };
        if (remaining.uncertain) remaining = { ...remaining, uncertain:false, code:remaining.code === 'forbidden' ? 'forbidden' : 'saveError' };
        saveFailures[id] = remaining;
      }
    }
    publish({ data, drafts, fieldErrors, conflicts, saveFailures, verified:true });
  }
  function setDraft(id, value) {
    if (disposed || !providerAt(state.data, id)) return;
    const previous = draftMeta.get(id);
    if (!channelDraftValue(state.conflicts, id) && parseTriggerTurns(value) === providerAt(state.data, id).triggerTurns
      && !(active?.kind === 'save' && active.id === id) && !queue.some(item => item.kind === 'save' && item.id === id)) {
      publish({ ...draftPatchWithout(id), announcement:null });
      return;
    }
    draftMeta.set(id, { version:++serial, base:previous ? previous.base : stamp(state.data, id) });
    publish({ drafts:{ ...state.drafts, [id]:value }, fieldErrors:without(state.fieldErrors, id), announcement:null });
  }
  function useLatest(id) {
    if (active?.kind === 'save' && active.id === id) return false;
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      if (queue[index].kind === 'save' && queue[index].id === id) queue.splice(index, 1)[0].resolve({ status:'discarded' });
    }
    publish({ ...draftPatchWithout(id), conflicts:without(state.conflicts, id), saveFailures:without(state.saveFailures, id), queued:queueView(), announcement:null });
    return true;
  }
  function clearDraft(id) {
    // Escape is an explicit discard. Conflict banners use the clearer button.
    return useLatest(id);
  }
  function enqueue(item) {
    const promise = new Promise(resolve => { item.resolve = resolve; });
    item.promise = promise;
    queue.push(item);
    publish({ queued:queueView() });
    void pump();
    return promise;
  }
  function load() {
    if (disposed) return Promise.resolve({ status:'disposed' });
    const existing = [active, ...queue].find(item => item?.kind === 'load');
    return existing?.promise ?? enqueue({ kind:'load' });
  }
  function updateChannel(provider, enabled, retryFailure = false) {
    const id = typeof provider === 'string' ? provider : provider.id;
    const current = providerAt(state.data, id);
    if (disposed || !state.verified || !state.data?.editable || !current) return Promise.resolve({ status:'unavailable' });
    const draft = channelDraftValue(state.drafts, id);
    const conflict = channelDraftValue(state.conflicts, id);
    const failure = channelDraftValue(state.saveFailures, id);
    // A blur/Enter generated by leaving the failed row must not resend the
    // failed draft. A new edit or an explicit retry is a new user action.
    if (!retryFailure && enabled === undefined && failure?.draftVersion === draftMeta.get(id)?.version && failure) return Promise.resolve({ status:'failed' });
    const switchVersion = typeof enabled === 'boolean' ? ++serial : undefined;
    if (conflict) {
      markConflict(id, { enabled, switchVersion });
      if (enabled !== false) return Promise.resolve({ status:'conflict' });
    }
    // Turning off remains independent of an invalid or conflicted threshold.
    const closeOnly = enabled === false && (Boolean(conflict) || (draft !== undefined && parseTriggerTurns(draft) === null));
    const effective = { ...current, enabled:channelDisplayEnabled(current, state.pending, state.queued) };
    const update = channelUpdate(effective, closeOnly ? undefined : draft, enabled);
    if (!update.valid) {
      publish({ fieldErrors:{ ...state.fieldErrors, [id]:'invalidTurns' }, announcement:null });
      return Promise.resolve({ status:'invalid' });
    }
    if (closeOnly && draft !== undefined && parseTriggerTurns(draft) === null) publish({ fieldErrors:{ ...state.fieldErrors, [id]:'invalidTurns' } });
    const meta = draftMeta.get(id);
    const intent = { kind:'save', id, name:current.name, enabled, draft:closeOnly ? undefined : draft,
      switchVersion, failureVersion:failure?.version, retryFailure,
      draftVersion:meta?.version, consumeDraft:!closeOnly && draft !== undefined, closeOnly,
      base:!closeOnly && meta ? meta.base : stamp(state.data, id), target:update.target };
    const previous = [active, ...queue].findLast(item => item?.kind === 'save' && item.id === id);
    const same = previous && previous.draftVersion === intent.draftVersion && previous.draft === intent.draft
      && (enabled === undefined || previous.enabled === enabled);
    if (same) {
      if (switchVersion !== undefined) previous.switchVersion = switchVersion;
      return previous.promise;
    }
    return enqueue(intent);
  }
  function retryChannel(id) {
    const failure = channelDraftValue(state.saveFailures, id);
    const current = providerAt(state.data, id);
    if (!failure || !current || !state.verified || !state.data.editable
      || (active?.kind === 'save' && active.id === id) || queue.some(item => item.kind === 'save' && item.id === id)) return Promise.resolve({ status:'unavailable' });
    if (channelDraftValue(state.conflicts, id) || failure.base !== stamp(state.data, id)) {
      markConflict(id, { enabled:failure.enabled, switchVersion:failure.switchVersion });
      return Promise.resolve({ status:'conflict' });
    }
    // Read the current draft in updateChannel; never resurrect the failed text.
    return updateChannel(id, failure.enabled, true);
  }
  function applyMine(id) {
    const conflict = channelDraftValue(state.conflicts, id);
    const current = providerAt(state.data, id);
    if (!conflict || !current || !state.verified || !state.data.editable || (active?.kind === 'save' && active.id === id)) return Promise.resolve({ status:'unavailable' });
    const draft = channelDraftValue(state.drafts, id);
    if (draft !== undefined && parseTriggerTurns(draft) === null) {
      publish({ fieldErrors:{ ...state.fieldErrors, [id]:'invalidTurns' } });
      return Promise.resolve({ status:'invalid' });
    }
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      if (queue[index].kind === 'save' && queue[index].id === id) queue.splice(index, 1)[0].resolve({ status:'replaced' });
    }
    const meta = draftMeta.get(id);
    if (meta) meta.base = stamp(state.data, id);
    publish({ conflicts:without(state.conflicts, id), fieldErrors:without(state.fieldErrors, id), queued:queueView(), announcement:null });
    return updateChannel(id, conflict.enabled, true);
  }
  async function performSave(item) {
    const current = providerAt(state.data, item.id);
    if (!current || !state.data.editable) {
      markConflict(item.id, item);
      return { status:'unavailable' };
    }
    if (item.enabled === false && channelDraftValue(state.conflicts, item.id)) {
      item.closeOnly = true;
      item.consumeDraft = false;
      item.draft = undefined;
    }
    if (!item.closeOnly && (channelDraftValue(state.conflicts, item.id) || item.base !== stamp(state.data, item.id))) {
      markConflict(item.id, item);
      return { status:'conflict' };
    }
    const update = channelUpdate(current, item.draft, item.enabled);
    if (!update.valid) return { status:'invalid' };
    item.target = update.target;
    item.submittedBase = stamp(state.data, item.id);
    if (!update.patch) {
      acceptData(state.data, item);
      return { status:'unchanged' };
    }
    const announcement = { key:update.patch.triggerTurns !== undefined ? 'settingSaved' : update.target.enabled ? 'enabled' : 'disabled', name:current.name };
    publish({ pending:update.target, error:'', announcement:null });
    try {
      const data = await request({ ...update.patch, revision:state.data.revision });
      if (!matchesChannelUpdate(data, update.target)) throw new Error('Save not confirmed');
      acceptData(data, item);
      publish({ announcement });
      return { status:'saved' };
    } catch (failure) {
      if (disposed) return { status:'disposed' };
      // Read once after an uncertain write; never automatically repeat a write.
      try {
        const data = await request();
        const confirmed = ![400,401,403,409].includes(failure.status) && matchesChannelUpdate(data, update.target);
        acceptData(data, confirmed ? item : null);
        if (failure.status === 409) markConflict(item.id, item);
        if (!confirmed && failure.status !== 409) recordFailure(item, [401,403].includes(failure.status) ? 'forbidden' : 'saveError');
        publish({ error:'', announcement:confirmed ? announcement : null });
        return { status:confirmed ? 'saved' : failure.status === 409 ? 'conflict' : 'failed' };
      } catch {
        recordFailure(item, [401,403].includes(failure.status) ? 'forbidden' : 'uncertain', true);
        publish({ verified:false, error:[401,403].includes(failure.status) ? 'forbidden' : 'uncertain' });
        return { status:'uncertain' };
      }
    } finally { publish({ pending:null }); }
  }
  async function pump() {
    if (running || disposed) return;
    running = true;
    try {
      while (!disposed && queue.length) {
        // Keep unsent user actions queued if the last read failed. A requested
        // refresh may pass them to re-establish the server state first.
        const index = state.verified ? 0 : queue.findIndex(item => item.kind === 'load');
        if (index < 0) break;
        const item = queue.splice(index, 1)[0];
        active = item;
        // Keep the queued target visible until performSave publishes its
        // pending target, unchanged result or conflict in a single snapshot.
        if (item.kind === 'load') {
          publish({ loading:true, error:'', announcement:null });
          try {
            acceptData(await request());
            publish({ grouping:state.grouping + 1 });
            item.resolve({ status:'loaded' });
          } catch (failure) {
            publish({ verified:false, error:[401,403].includes(failure.status) ? 'forbidden' : 'loadError' });
            item.resolve({ status:'failed' });
          } finally { publish({ loading:false }); }
        } else item.resolve(await performSave(item));
        active = null;
      }
    } finally { running = false; }
  }
  function dispose() {
    disposed = true;
    for (const item of queue.splice(0)) item.resolve({ status:'disposed' });
    listeners.clear();
  }
  return {
    getSnapshot:() => state,
    subscribe:notify => { listeners.add(notify); return () => listeners.delete(notify); },
    load, setDraft, clearDraft, updateChannel, retryChannel, useLatest, applyMine, dispose,
  };
}
