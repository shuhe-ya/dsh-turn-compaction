import { initialCounter, applyCounter } from '../src/counter.js';
import { CompactionCoordinator } from '../src/compactor.js';

/** Unit-test-only structural facade; real DSH services are tested separately. */
export function mockHistory(count = 90) {
  let state = initialCounter();
  let seq = 0;
  const events = [];
  const emit = (type, data = {}, surfaceOp) => {
    const event = { seq: seq++, type, data, ...(surfaceOp === undefined ? {} : { surfaceOp }) };
    state = applyCounter(state, event);
    events.push(event);
    return event;
  };
  emit('system/message', {}, 'append');
  for (let i = 0; i < count; i += 1) emit('assistant/message', {}, 'append');
  const session = {
    id: 'unit-session',
    get surface() { return { nodes: state.nodes.map(node => node.seq) }; },
    deriveMessages() { return []; },
  };
  let compactCalls = 0;
  let behavior = null;
  const perform = (start, end, id = `unit-compact-${compactCalls}`) => {
    const startEvent = emit('compaction/start', { compactionId: id });
    const summary = emit('compaction/summary', { compactionId: id });
    emit('user/message', { source: { kind: 'compact-checkpoint', compactionId: id } },
      { op: 'replace', startSeq: start, endSeq: end });
    const endEvent = emit('compaction/end', { compactionId: id });
    return { compactionId: id, startSeq: startEvent.seq, summarySeq: summary.seq, endSeq: endEvent.seq };
  };
  const service = {
    async compactRegion(start, end, agent, signal) {
      compactCalls += 1;
      return behavior ? behavior({ start, end, agent, signal, emit, perform }) : perform(start, end);
    },
  };
  const logs = [];
  const coordinator = new CompactionCoordinator({
    service, readState: () => state,
    balance: { before: () => true, after: () => true },
    log: message => logs.push(message),
  });
  const inbox = {
    nextTurn: [], nextStep: [], splices: [],
    splice(target, start, deleteCount, inserted) {
      this.splices.push({ target, start, deleteCount, inserted });
      const list = target === 'next-turn' ? this.nextTurn : this.nextStep;
      return list.splice(start, deleteCount, ...inserted);
    },
  };
  const agent = { id: session.id, session, inbox };
  return {
    agent, session, emit, events, coordinator, logs,
    readState: () => state,
    get calls() { return compactCalls; },
    behavior(fn) { behavior = fn; },
  };
}

export const defaultRule = Object.freeze({ provider: 'relay-test', model: '*', enabled: true, triggerTurns: 90, retainTurns: 6 });
export const testSignal = () => new AbortController().signal;
export const nextDecision = () => ({ kind: 'enter', messages: [], startsRequestSeries: true, extra: 'preserved' });
export const payloadFor = (history, signal = testSignal(), messages = []) => ({
  agent: history.agent, signal, messages,
  modelSelection: { provider: 'relay-test', model: 'model-test' }, turn: 1, step: 91,
});
