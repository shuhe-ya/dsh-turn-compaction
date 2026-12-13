/** Ensure the projected order is the exact active surface; seqs are NOT numeric spans. */
export function assertSurfaceMatches(session, state) {
  const surface = session.surface.nodes;
  if (surface.length !== state.nodes.length || surface.some((seq, index) => seq !== state.nodes[index].seq)) {
    throw new Error('轮次压缩：有效历史与计数投影不一致，已停止请求');
  }
}

/** Keep a recent tail, honor native tool pairing, and never include the system head. */
export function selectRange(session, state, retainTurns, balance) {
  assertSurfaceMatches(session, state);
  const nodes = state.nodes;
  const first = nodes[0]?.type === 'system/message' ? 1 : 0;
  if (nodes.length - first < 2) return null;

  let keepFrom = nodes.length - 1; // Even retainTurns=0 keeps the last balanced unit.
  if (retainTurns > 0) {
    let kept = 0;
    for (let index = nodes.length - 1; index >= first; index -= 1) {
      if (nodes[index].type === 'assistant/message') kept += 1;
      if (kept >= retainTurns) {
        keepFrom = index;
        break;
      }
      keepFrom = index;
    }
  }
  while (keepFrom > first && !balance.before(session, nodes[keepFrom].seq)) keepFrom -= 1;
  if (keepFrom <= first || !balance.before(session, nodes[first].seq)) return null;
  const last = keepFrom - 1;
  if (!balance.after(session, nodes[last].seq)) return null;
  if (!nodes.slice(first, keepFrom).some(node => node.type === 'assistant/message')) return null;
  return { start: nodes[first].seq, end: nodes[last].seq };
}
