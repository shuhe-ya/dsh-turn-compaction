const SURFACE_TYPES = new Set([
  'system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result',
]);

export const COUNTER_KEY = 'local.turn-compaction.effective-replies';

/** Structural metadata only: no message text, credentials or copied raw logs. */
export function initialCounter() {
  return {
    nodes: [], count: 0, activeCompaction: '', activeReplacement: false,
    lastCompactionId: '', lastCompactionSucceeded: false, unsafePartialCompaction: false,
  };
}

/** Pure incremental fold, including positional rewrites and native transaction state. */
export function applyCounter(state, event) {
  if (event.type === 'session/end-seed') {
    if (state.activeCompaction === '') return state;
    return {
      ...state, activeCompaction: '', activeReplacement: false,
      unsafePartialCompaction: state.unsafePartialCompaction || state.activeReplacement,
    };
  }
  if (event.type === 'compaction/start') {
    return { ...state, activeCompaction: event.data.compactionId, activeReplacement: false };
  }
  if (event.type === 'compaction/end') {
    const ownsActive = state.activeCompaction === event.data.compactionId;
    const success = event.data.error === undefined;
    return {
      ...state,
      activeCompaction: ownsActive ? '' : state.activeCompaction,
      activeReplacement: ownsActive ? false : state.activeReplacement,
      lastCompactionId: event.data.compactionId,
      lastCompactionSucceeded: success,
      unsafePartialCompaction: success ? false
        : state.unsafePartialCompaction || (ownsActive && state.activeReplacement),
    };
  }
  if (!SURFACE_TYPES.has(event.type) || event.surfaceOp === undefined) return state;

  const node = { seq: event.seq, type: event.type };
  const added = event.type === 'assistant/message' ? 1 : 0;
  if (event.surfaceOp === 'append') {
    return { ...state, nodes: [...state.nodes, node], count: state.count + added };
  }
  if (event.surfaceOp?.op !== 'replace') throw new Error('轮次计数：未知的有效历史操作');
  const start = state.nodes.findIndex(item => item.seq === event.surfaceOp.startSeq);
  const end = state.nodes.findIndex(item => item.seq === event.surfaceOp.endSeq);
  if (start < 0 || end < start) throw new Error('轮次计数：历史替换区间与事件投影不一致');
  const removed = state.nodes.slice(start, end + 1)
    .filter(item => item.type === 'assistant/message').length;
  const source = event.type === 'user/message' ? event.data.source : undefined;
  const ownsReplacement = state.activeCompaction !== '' && source?.kind === 'compact-checkpoint'
    && source.compactionId === state.activeCompaction;
  return {
    ...state,
    nodes: [...state.nodes.slice(0, start), node, ...state.nodes.slice(end + 1)],
    count: state.count - removed + added,
    activeReplacement: state.activeReplacement || ownsReplacement,
  };
}

/** A Zod state schema; no wire projection or custom session event is registered. */
export function counterDefinition(z) {
  return {
    key: COUNTER_KEY,
    stateVersion: 1,
    stateSchema: z.object({
      nodes: z.array(z.object({ seq: z.number().int().nonnegative(), type: z.enum([...SURFACE_TYPES]) })),
      count: z.number().int().nonnegative(),
      activeCompaction: z.string(), activeReplacement: z.boolean(),
      lastCompactionId: z.string(), lastCompactionSucceeded: z.boolean(),
      unsafePartialCompaction: z.boolean(),
    }),
    init: initialCounter,
    apply: applyCounter,
  };
}
