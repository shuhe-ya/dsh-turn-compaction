window.__ModuleLoader__.load({
  id: '@local/dsh-turn-compaction',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ns = 'local-turn-compaction';
    const endpoint = '/api/local-turn-compaction/settings';
    const dictionaries = {
      zh: {
        title: '按轮次压缩', subtitle: '按渠道设置压缩次数，开启后自动压缩。',
        refresh: '刷新渠道', loading: '正在读取渠道…', saving: '正在保存…',
        on: '已开启', off: '已关闭', unknown: '待确认', retry: '重试',
        empty: '还没有添加渠道，请先到“模型服务”添加。',
        readonly: '请在插件管理中启用按轮次压缩后再操作。',
        unavailable: '当前配置无法保存，请稍后刷新重试。',
        loadError: '渠道读取失败，请重试。', saveError: '未能保存，请重试。',
        uncertain: '保存结果暂未确认，请重试读取。',
        conflict: '其他页面已更新，次数输入已保留，请核对后重试。',
        forbidden: '当前连接没有修改权限。',
        enabled: '已为 {name} 开启自动压缩', disabled: '已为 {name} 关闭自动压缩',
        toggle: '{name} 自动压缩', open: '管理渠道开关',
        otherChannels: '其他渠道（{count}）', chooseChannels: '选择要开启的渠道（{count}）',
        countLabel: '{name} 压缩次数', times: '次', invalidTurns: '请输入至少为 2 的整数。',
        unsaved: '次数未保存', settingSaved: '已保存 {name} 的设置', queued: '等待保存…',
        conflictTitle: '该渠道已在其他页面更新，你的修改尚未保存。',
        latestValue: '当前已保存：{count} 次，{state}', localValue: '我的次数输入：{value}',
        localSwitch: '我的开关操作：{state}', emptyDraft: '（空）',
        retrySave: '重试保存', rowSaveError: '此渠道的修改未保存。', rowUncertain: '此渠道的保存结果待确认，请先刷新。',
        useLatest: '采用当前设置', applyMine: '应用我的修改', removed: '该渠道已移除，请刷新渠道。',
      },
      en: {
        title: 'Turn-based compaction', subtitle: 'Choose the reply threshold for each route, then enable automatic compaction.',
        refresh: 'Refresh routes', loading: 'Loading routes…', saving: 'Saving…',
        on: 'On', off: 'Off', unknown: 'Unconfirmed', retry: 'Retry',
        empty: 'No routes yet. Add one in Model services first.',
        readonly: 'Enable Turn-based compaction in Plugins to use these switches.',
        unavailable: 'Settings cannot be saved right now. Refresh to try again.',
        loadError: 'Could not load routes. Please retry.', saveError: 'Could not save. Please try again.',
        uncertain: 'The save result is unconfirmed. Retry to check.',
        conflict: 'Settings changed in another page. Your threshold draft is kept; review it and try again.',
        forbidden: 'This connection cannot change these settings.',
        enabled: 'Automatic compaction enabled for {name}', disabled: 'Automatic compaction disabled for {name}',
        toggle: 'Automatic compaction for {name}', open: 'Manage route switches',
        otherChannels: 'Other routes ({count})', chooseChannels: 'Choose routes to enable ({count})',
        countLabel: 'Reply threshold for {name}', times: 'replies', invalidTurns: 'Enter an integer of at least 2.',
        unsaved: 'Threshold not saved', settingSaved: 'Settings saved for {name}', queued: 'Waiting to save…',
        conflictTitle: 'This route changed in another page. Your changes are not saved.',
        latestValue: 'Currently saved: {count} replies, {state}', localValue: 'My threshold input: {value}',
        localSwitch: 'My switch change: {state}', emptyDraft: '(empty)',
        retrySave: 'Retry save', rowSaveError: 'Changes to this route were not saved.', rowUncertain: 'The save result for this route is unconfirmed. Refresh first.',
        useLatest: 'Use current settings', applyMine: 'Apply my changes', removed: 'This route was removed. Refresh routes.',
      },
    };
    const css = `
      .tc-page {height:100%; min-height:0; overflow-y:auto; color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); box-sizing:border-box; container-type:inline-size}
      .tc-page *, .tc-link * {box-sizing:border-box}
      .tc-content {max-width:1056px; margin-inline:auto; padding:28px clamp(20px,4vw,48px) 48px; font-family:inherit; font-size:14px; line-height:1.55}
      .tc-header {display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:28px}
      .tc-heading {display:flex; align-items:center; gap:10px; margin-bottom:8px}
      .tc-page h1 {margin:0; font-size:24px; font-weight:600; line-height:1.3; overflow-wrap:anywhere}
      .tc-page p {margin:0}
      .tc-muted {color:var(--dsw-alias-label-secondary)}
      .tc-button {display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; min-width:44px; padding:8px 12px; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); font:inherit; cursor:pointer}
      .tc-refresh {padding:8px; border-color:transparent; flex-shrink:0}
      .tc-button:disabled, .tc-switch:disabled, .tc-switch[aria-disabled=true] {opacity:.5; cursor:not-allowed}
      .tc-button:focus-visible, .tc-switch:focus-visible, .tc-input:focus-visible, .tc-other summary:focus-visible {outline:2px solid var(--dsw-alias-brand-primary); outline-offset:3px}
      .tc-routes {list-style:none; margin:0; padding:0; border-top:1px solid var(--dsw-alias-border-l1)}
      .tc-other {margin-top:8px}
      .tc-other summary {min-height:44px; padding:12px 0; cursor:pointer; font-weight:500; color:var(--dsw-alias-label-primary); overflow-wrap:anywhere}
      .tc-other summary::marker {color:var(--dsw-alias-label-secondary)}
      .tc-row {display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:16px; min-height:76px; padding:12px 0; border-bottom:1px solid var(--dsw-alias-border-l1)}
      .tc-conflict {flex-basis:100%; padding:12px; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; background:var(--dsw-alias-bg-layer-1)}
      .tc-conflict-values {margin-top:6px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere}
      .tc-conflict-actions {display:flex; flex-wrap:wrap; gap:8px; margin-top:10px}
      .tc-name {min-width:0; flex:1; overflow-wrap:anywhere; font-size:15px; font-weight:500}
      .tc-id {display:block; font-size:12px; font-weight:400; color:var(--dsw-alias-label-secondary)}
      .tc-control {display:flex; align-items:center; gap:10px; flex-shrink:0}
      .tc-count {display:flex; align-items:center; flex-wrap:wrap; gap:5px; width:128px; min-width:0}
      .tc-input {width:78px; min-width:0; min-height:40px; padding:7px 8px; border:1px solid var(--dsw-alias-border-l2); border-radius:8px; color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); font:inherit; font-variant-numeric:tabular-nums}
      .tc-input:disabled, .tc-input[readonly] {opacity:.65}
      .tc-input[aria-invalid=true] {border-color:var(--dsw-alias-state-error-primary)}
      .tc-count-note {flex-basis:100%; font-size:12px; overflow-wrap:anywhere; color:var(--dsw-alias-label-secondary)}
      .tc-count-error {color:var(--dsw-alias-state-error-primary)}
      .tc-unit {font-size:12px; color:var(--dsw-alias-label-secondary)}
      @media (pointer:coarse) {.tc-input {min-height:44px; font-size:16px}}
      .tc-state {font-size:12px; color:var(--dsw-alias-label-secondary)}
      .tc-switch {position:relative; width:44px; height:44px; flex-shrink:0; border:0; border-radius:8px; background:transparent; cursor:pointer; padding:0}
      .tc-switch::before {content:''; position:absolute; left:4px; top:11px; width:36px; height:22px; border:1px solid var(--dsw-alias-border-l2); border-radius:999px; background:var(--dsw-alias-bg-layer-2)}
      .tc-switch[aria-checked=true]::before {background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary)}
      .tc-switch::after {content:''; position:absolute; left:7px; top:14px; width:16px; height:16px; border-radius:50%; background:var(--dsw-alias-label-secondary); transition:transform .12s ease-out}
      .tc-switch[aria-checked=true]::after {transform:translateX(14px); background:var(--dsw-alias-bg-base)}
      .tc-note {display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:18px; padding:12px 14px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-layer-1)}
      .tc-error {color:var(--dsw-alias-state-error-primary); border-color:var(--dsw-alias-state-error-primary)}
      .tc-empty {padding-block:32px; color:var(--dsw-alias-label-secondary)}
      .tc-link {font:inherit; margin-block:12px}
      .tc-live {position:absolute; width:1px; height:1px; padding:0; overflow:hidden; clip-path:inset(50%); white-space:nowrap}
      @media (hover:hover) {.tc-button:hover:not(:disabled), .tc-switch:hover:not(:disabled) {background:var(--dsw-alias-bg-layer-1)}}
      @container (max-width:480px) {.tc-content {padding-inline:20px} .tc-row {gap:10px; flex-wrap:wrap} .tc-control {gap:5px} .tc-name {flex-basis:100%} .tc-control {margin-left:auto}}
      @media (prefers-reduced-motion:reduce) {.tc-switch::after {transition:none}}
    `;
    function Icon({ size = 20 }) {
      return h('svg', { width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', strokeWidth:1.7, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true },
        h('path', { d:'M8 3.5h8c3.6 0 5.5 1.9 5.5 5.5v3.5c0 3.6-1.9 5.5-5.5 5.5h-5.5L5 21.5v-4.2c-1.7-.9-2.5-2.5-2.5-4.8V9C2.5 5.4 4.4 3.5 8 3.5Z' }),
        h('path', { d:'m7 8.25 2.75 2.5L7 13.25m10-5-2.75 2.5 2.75 2.5' }));
    }
    function RefreshIcon() {
      return h('svg', { width:20, height:20, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', strokeWidth:1.8, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true },
        h('path', { d:'M20.5 4.5v5h-5M20 9.5a8.25 8.25 0 1 0-.7 6.4' }));
    }
    function pinChannelGroups(channels) {
      return channels.filter(channel => channel.enabled).map(channel => channel.id);
    }
    function groupChannels(channels, pinnedIds) {
      const pinned = new Set(pinnedIds);
      const primary = [];
      const other = [];
      for (const channel of channels) {
        (pinned.has(channel.id) ? primary : other).push(channel);
      }
      return { primary, other };
    }
    function channelDisclosureLabel(groups) {
      return groups.primary.length > 0 ? 'otherChannels' : 'chooseChannels';
    }
    function parseTriggerTurns(value) {
      if (typeof value !== 'string' || !value.trim()) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed >= 2 ? parsed : null;
    }
    function channelUpdate(provider, draft, enabled) {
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
    function channelDisplayEnabled(provider, pending, queued) {
      const target = queued.findLast(item => item.id === provider.id);
      return target?.enabled ?? (pending?.id === provider.id ? pending.enabled : provider.enabled);
    }
    function matchesChannelUpdate(data, target) {
      const saved = data.providers.find(provider => provider.id === target.id);
      return saved?.enabled === target.enabled && saved?.triggerTurns === target.triggerTurns;
    }
    function channelDraftValue(values, id) {
      return Object.hasOwn(values, id) ? values[id] : undefined;
    }
    function hasUnsavedChannelDrafts(data, drafts) {
      return (data?.providers ?? []).some(provider => {
        const value = channelDraftValue(drafts, provider.id);
        return value !== undefined && parseTriggerTurns(value) !== provider.triggerTurns;
      });
    }
    function createChannelStore({ request }) {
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
    return {
      name:'turn-compaction-settings-0.5.5',
      inject:['slots', 'locale', 'layout'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(dictionaries)) ctx.effect(() => ctx.locale.register(ns, locale, dict));
        const translate = ctx.locale.bind(ns);
        const controllers = new Set();
        async function request(payload) {
          const controller = new AbortController(); controllers.add(controller);
          const timer = setTimeout(() => controller.abort(), 30000);
          try {
            const response = await fetch(endpoint, {
              method:payload ? 'POST' : 'GET', credentials:'same-origin', cache:'no-store', signal:controller.signal,
              headers:payload ? { 'Content-Type':'application/json', 'X-Turn-Compaction-Request':'1' } : { Accept:'application/json' },
              body:payload ? JSON.stringify(payload) : undefined,
            });
            if (!response.ok) throw Object.assign(new Error('Request failed'), { status:response.status });
            const data = await response.json();
            if (!Array.isArray(data.providers) || typeof data.editable !== 'boolean'
              || !(typeof data.revision === 'string' || data.revision === null)
              || data.providers.some(provider => typeof provider.id !== 'string' || typeof provider.name !== 'string' || typeof provider.enabled !== 'boolean' || !Number.isSafeInteger(provider.triggerTurns) || provider.triggerTurns < 2)) {
              throw new Error('Invalid settings response');
            }
            return data;
          } finally { clearTimeout(timer); controllers.delete(controller); }
        }
        // Saves belong to the plugin, so panel navigation does not cancel them.
        const store = createChannelStore({ request });
        const { subscribe, getSnapshot, load, setDraft, clearDraft, updateChannel, retryChannel, useLatest, applyMine } = store;
        ctx.effect(() => () => { store.dispose(); for (const controller of controllers) controller.abort(); });
        ctx.effect(() => {
          const warn = event => {
            const dirty = hasUnsavedChannelDrafts(getSnapshot().data, getSnapshot().drafts);
            if (dirty) { event.preventDefault(); event.returnValue = ''; }
          };
          window.addEventListener('beforeunload', warn);
          return () => window.removeEventListener('beforeunload', warn);
        });
        function Page({ t = translate }) {
          const view = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
          const descriptionId = React.useId();
          const pointerRoute = React.useRef(null);
          React.useEffect(() => {
            void load();
            const refresh = () => { if (document.visibilityState === 'visible') void load(); };
            window.addEventListener('focus', refresh);
            return () => window.removeEventListener('focus', refresh);
          }, []);
          const { data, pending, queued, loading, error, verified, announcement, drafts, fieldErrors, conflicts, saveFailures } = view;
          const busy = loading || pending !== null || queued.length > 0;
          const routes = data?.providers ?? [];
          // Only a fresh read or a new visit changes groups. A switch action
          // keeps its row in place, so keyboard focus and click targets stay stable.
          const pinnedIds = React.useMemo(() => pinChannelGroups(routes), [view.grouping]);
          const groups = groupChannels(routes, pinnedIds);
          const needsAttention = groups.other.some(route => channelDraftValue(saveFailures, route.id) || channelDraftValue(conflicts, route.id));
          const otherId = React.useId();
          const otherDetails = React.useRef(null);
          React.useEffect(() => {
            if (needsAttention && otherDetails.current) otherDetails.current.open = true;
          }, [needsAttention, view.grouping]);
          const names = new Map();
          for (const route of routes) names.set(route.name, (names.get(route.name) ?? 0) + 1);
          function renderRoute(route) {
            const isPending = pending?.id === route.id;
            const queuedTarget = queued.findLast(item => item.id === route.id);
            const enabled = channelDisplayEnabled(route, pending, queued);
            const name = names.get(route.name) > 1 ? `${route.name} (${route.id})` : route.name;
            const countId = `${descriptionId}-count-${routes.findIndex(item => item.id === route.id)}`;
            const draft = channelDraftValue(drafts, route.id);
            const dirty = draft !== undefined && parseTriggerTurns(draft) !== route.triggerTurns;
            const fieldError = channelDraftValue(fieldErrors, route.id);
            const conflict = channelDraftValue(conflicts, route.id);
            const saveFailure = channelDraftValue(saveFailures, route.id);
            const feedbackId = conflict ? `${countId}-conflict` : saveFailure ? `${countId}-failure` : '';
            // Other rows remain interactive while a save is pending. Their
            // actions enter the store queue rather than disappearing on blur.
            const blocked = !verified || !data.editable;
            return h('li', { className:'tc-row', key:route.id, onBlur:event => {
              if (event.currentTarget.contains(event.relatedTarget) || pointerRoute.current === route.id) return;
              void updateChannel(route);
            } },
              h('div', { className:'tc-name' }, route.name, names.get(route.name) > 1 && h('span', { className:'tc-id' }, route.id)),
              h('div', { className:'tc-control' },
                h('div', { className:'tc-count' },
                  h('input', { id:countId, className:'tc-input', type:'number', min:2, max:Number.MAX_SAFE_INTEGER, step:1, inputMode:'numeric',
                    value:draft ?? String(route.triggerTurns), disabled:blocked,
                    'aria-label':t('countLabel').replace('{name}', name), 'aria-invalid':Boolean(fieldError),
                    'aria-describedby':descriptionId + (fieldError || dirty ? ` ${countId}-note` : '') + (feedbackId ? ` ${feedbackId}` : ''),
                    onChange:event => setDraft(route.id, event.target.value), onKeyDown:event => {
                      if (event.key === 'Enter') { event.preventDefault(); void updateChannel(route); }
                      if (event.key === 'Escape') { event.preventDefault(); clearDraft(route.id); }
                    } }),
                  h('span', { className:'tc-unit', 'aria-hidden':true }, t('times')),
                  (fieldError || dirty) && h('small', { id:`${countId}-note`, className:'tc-count-note' + (fieldError ? ' tc-count-error' : ''), role:fieldError ? 'alert' : undefined }, t(fieldError || 'unsaved'))),
                h('span', { className:'tc-state', 'aria-hidden':true }, t(queuedTarget ? 'queued' : isPending ? 'saving' : !verified ? 'unknown' : enabled ? 'on' : 'off')),
                h('button', { type:'button', className:'tc-switch', role:'switch', 'aria-checked':enabled,
                  'aria-label':t('toggle').replace('{name}', name), 'aria-describedby':descriptionId + (feedbackId ? ` ${feedbackId}` : ''), 'aria-busy':isPending || Boolean(queuedTarget),
                  disabled:blocked, 'aria-disabled':blocked,
                  onPointerDown:() => { pointerRoute.current = route.id; }, onPointerUp:() => { pointerRoute.current = null; }, onPointerCancel:() => { pointerRoute.current = null; },
                  onClick:() => { pointerRoute.current = null; void updateChannel(route, !enabled); } })),
              conflict && h('div', { className:'tc-conflict', id:`${countId}-conflict`, role:'alert' },
                h('p', null, t('conflictTitle')),
                h('div', { className:'tc-conflict-values' },
                  h('p', null, t('latestValue').replace('{count}', route.triggerTurns).replace('{state}', t(!verified ? 'unknown' : route.enabled ? 'on' : 'off'))),
                  draft !== undefined && h('p', null, t('localValue').replace('{value}', draft || t('emptyDraft'))),
                  typeof conflict.enabled === 'boolean' && h('p', null, t('localSwitch').replace('{state}', t(conflict.enabled ? 'on' : 'off')))),
                h('div', { className:'tc-conflict-actions' },
                  h('button', { type:'button', className:'tc-button', disabled:blocked || isPending, onClick:() => useLatest(route.id) }, t('useLatest')),
                  h('button', { type:'button', className:'tc-button', disabled:blocked || isPending || (draft !== undefined && parseTriggerTurns(draft) === null), onClick:() => { void applyMine(route.id); } }, t('applyMine')))),
              !conflict && saveFailure && h('div', { className:'tc-conflict tc-error', id:`${countId}-failure`, role:'alert' },
                h('p', null, t(saveFailure.uncertain ? 'rowUncertain' : saveFailure.code === 'forbidden' ? 'forbidden' : 'rowSaveError')),
                h('div', { className:'tc-conflict-values' },
                  h('p', null, t('latestValue').replace('{count}', route.triggerTurns).replace('{state}', t(!verified ? 'unknown' : route.enabled ? 'on' : 'off'))),
                  draft !== undefined && h('p', null, t('localValue').replace('{value}', draft || t('emptyDraft'))),
                  typeof saveFailure.enabled === 'boolean' && h('p', null, t('localSwitch').replace('{state}', t(saveFailure.enabled ? 'on' : 'off')))),
                h('div', { className:'tc-conflict-actions' },
                  h('button', { type:'button', className:'tc-button', disabled:blocked || isPending, onClick:() => useLatest(route.id) }, t('useLatest')),
                  !verified
                    ? h('button', { type:'button', className:'tc-button', disabled:loading || pending !== null, onClick:load }, t('refresh'))
                    : h('button', { type:'button', className:'tc-button', disabled:blocked || isPending || Boolean(queuedTarget) || (saveFailure.enabled !== false && draft !== undefined && parseTriggerTurns(draft) === null), onClick:() => { void retryChannel(route.id); } }, t('retrySave')))));
          }
          return h('section', { className:'tc-page', 'aria-label':t('title') }, h('style', null, css),
            h('div', { className:'tc-content' },
              h('header', { className:'tc-header' },
                h('div', null, h('div', { className:'tc-heading' }, h(Icon, { size:24 }), h('h1', null, t('title'))), h('p', { className:'tc-muted', id:descriptionId }, t('subtitle'))),
                h('button', { type:'button', className:'tc-button tc-refresh', title:t('refresh'), 'aria-label':t('refresh'), disabled:loading || pending !== null, onClick:load }, h(RefreshIcon))),
              loading && !data && h('p', { className:'tc-empty', role:'status' }, t('loading')),
              error && h('div', { className:'tc-note tc-error', role:'alert' }, h('span', null, t(error)), h('button', { type:'button', className:'tc-button', disabled:loading || pending !== null, onClick:load }, t('retry'))),
              data && !data.editable && h('p', { className:'tc-note' }, t(data.active === false ? 'readonly' : 'unavailable')),
              data && !routes.length && h('p', { className:'tc-empty' }, t('empty')),
              groups.primary.length > 0 && h('ul', { className:'tc-routes', 'aria-busy':busy }, groups.primary.map(renderRoute)),
              groups.other.length > 0 && h('details', { className:'tc-other', ref:otherDetails },
                h('summary', { 'aria-controls':otherId }, t(channelDisclosureLabel(groups)).replace('{count}', groups.other.length)),
                h('ul', { id:otherId, className:'tc-routes', 'aria-busy':busy }, groups.other.map(renderRoute))),
              h('div', { className:'tc-live', role:'status', 'aria-live':'polite' }, pending ? t('saving') : announcement ? t(announcement.key).replace('{name}', announcement.name) : '')));
        }
        function OpenSettings({ t = translate }) {
          return h('div', { className:'tc-link' }, h('style', null, css), h('button', { type:'button', className:'tc-button', onClick:() => ctx.layout.selectPanel('turn-compaction') }, h(Icon), t('open')));
        }
        ctx.slots.inject('main', () => ctx.slots.register({ name:'main', key:'turn-compaction', locale:ns }, Page));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name:'sidebar.panellist', id:'turn-compaction', order:57, label:() => translate('title') }, Icon));
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name:'plugins.bundle.config', key:'@local/dsh-turn-compaction', locale:ns }, OpenSettings));
      },
    };
  },
});
