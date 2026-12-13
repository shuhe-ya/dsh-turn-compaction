import { matchRule } from './policy.js';
import { TurnCompactionError } from './compactor.js';

/**
 * Restore the unadmitted batch through the public durable Inbox API, without waking
 * the driver. A next-turn queue is consumed one message per turn, so putting the
 * batch there would split context from its prompt. Prepend to next-step instead:
 * the recovered messages stay together, before input that arrived while waiting.
 *
 * This is not an exact rollback of claim boundaries. On the next wake the native
 * driver may claim this batch, later next-step input, and one queued next-turn
 * together. Preserve that native policy; never move/cancel somebody else's input
 * or invent a private batch queue/barrier that cannot survive plugin unloading.
 */
export function restoreClaimedInput(agent, messages) {
  if (!messages?.length) return 0;
  const inbox = agent.inbox;
  if (!inbox || typeof inbox.splice !== 'function') throw new Error('当前智能体没有可恢复输入的原生 inbox 接口');
  const known = new Set([...inbox.nextTurn, ...inbox.nextStep].map(message => message.id));
  // Cached native message derivation also protects against an intervening admission.
  for (const message of agent.session.deriveMessages()) known.add(message.id);
  const insert = [];
  for (const message of messages) {
    if (known.has(message.id)) continue;
    known.add(message.id);
    insert.push(message);
  }
  if (insert.length) inbox.splice('next-step', 0, 0, insert);
  return insert.length;
}

/** Global Host hook, but it only owns work for explicitly enabled route rules. */
export function createPreStepGuard({ rules, readState, coordinator }) {
  let closed = false;
  const active = new Set();

  async function runMatched(payload, next, rule) {
    const decision = await next(); // Preserve native policies and all decision fields.
    if (decision.kind !== 'enter' || closed) return decision;
    try {
      payload.signal.throwIfAborted();
      const state = readState(payload.agent.session);
      if (state.count < rule.triggerTurns && state.activeCompaction === '' && !state.unsafePartialCompaction) {
        return decision;
      }
      const result = await coordinator.ensure(payload.agent, rule, payload.signal);
      payload.signal.throwIfAborted();
      if (closed) throw coordinator.closedError();
      return result.kind === 'unchanged' ? decision : { ...decision, startsRequestSeries: true };
    } catch (error) {
      // Respect an explicit Stop/cancel: do not put canceled input back in the inbox.
      payload.signal.throwIfAborted();
      try {
        restoreClaimedInput(payload.agent, payload.messages);
      } catch (restoreError) {
        throw new TurnCompactionError('TURN_COMPACTION_INPUT_RESTORE_FAILED',
          '轮次压缩失败，且当前输入无法重新排队；请核对会话记录后再继续',
          { cause: new AggregateError([error, restoreError]) });
      }
      throw error;
    }
  }

  function handler(payload, next) {
    const rule = closed ? null : matchRule(rules, payload.modelSelection);
    if (rule === null) return next(); // Empty/disabled rules do not even read the counter.
    // Publish ownership before next() can synchronously trigger a config unload.
    const operation = Promise.resolve().then(() => runMatched(payload, next, rule));
    active.add(operation);
    const retire = () => { active.delete(operation); };
    void operation.then(retire, retire);
    return operation;
  }

  return {
    handler,
    close() { closed = true; },
    async drain() { await Promise.allSettled([...active]); },
  };
}
