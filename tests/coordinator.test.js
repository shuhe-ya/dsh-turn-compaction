import test from 'node:test';
import assert from 'node:assert/strict';
import { CompactionCoordinator } from '../src/compactor.js';
import { createPreStepGuard, restoreClaimedInput } from '../src/gate.js';
import { mockHistory, defaultRule, testSignal, nextDecision, payloadFor } from './fixtures.js';

const guardFor = history => createPreStepGuard({ rules: [defaultRule], readState: history.readState, coordinator: history.coordinator });

test('第 89 次回复不压缩，第 90 次在下一请求前压缩至保留尾部', async () => {
  const short = mockHistory(89);
  assert.equal((await short.coordinator.ensure(short.agent, defaultRule, testSignal())).kind, 'unchanged');
  assert.equal(short.calls, 0);
  const full = mockHistory(90);
  const result = await full.coordinator.ensure(full.agent, defaultRule, testSignal());
  assert.equal(result.kind, 'compacted');
  assert.equal(result.before, 90);
  assert.equal(result.after, 6);
  assert.equal(full.calls, 1);
  assert.equal(full.readState().activeCompaction, '');
  assert.ok(full.logs[0].includes('90 → 6'));
});

test('再次达到阈值后可再次压缩，不能因原始累计轮数无限重触发', async () => {
  const history = mockHistory(90);
  await history.coordinator.ensure(history.agent, defaultRule, testSignal());
  await history.coordinator.ensure(history.agent, defaultRule, testSignal());
  assert.equal(history.calls, 1);
  for (let i = 0; i < 84; i += 1) history.emit('assistant/message', {}, 'append');
  const result = await history.coordinator.ensure(history.agent, defaultRule, testSignal());
  assert.equal(result.after, 6);
  assert.equal(history.calls, 2);
});

test('压缩失败不清零，保留原生失败事件', async () => {
  const history = mockHistory(90);
  history.behavior(async ({ emit }) => {
    emit('compaction/start', { compactionId: 'failed' });
    emit('compaction/end', { compactionId: 'failed', error: 'summary unavailable' });
    throw new Error('summary unavailable');
  });
  await assert.rejects(history.coordinator.ensure(history.agent, defaultRule, testSignal()), { code: 'TURN_COMPACTION_FAILED' });
  assert.equal(history.readState().count, 90);
  assert.equal(history.readState().lastCompactionSucceeded, false);
  assert.equal(history.calls, 1);
});

test('返回空结果或不完整事务，均不能放行', async () => {
  const history = mockHistory(90);
  history.behavior(() => null);
  await assert.rejects(history.coordinator.ensure(history.agent, defaultRule, testSignal()), { code: 'TURN_COMPACTION_INCOMPLETE' });
  assert.equal(history.readState().count, 90);
});

test('仅声称成功但计数没有下降，明确报告无进展', async () => {
  const history = mockHistory(90);
  history.behavior(({ emit }) => {
    emit('compaction/start', { compactionId: 'no-progress' });
    emit('compaction/end', { compactionId: 'no-progress' });
    return { compactionId: 'no-progress' };
  });
  await assert.rejects(history.coordinator.ensure(history.agent, defaultRule, testSignal()), { code: 'TURN_COMPACTION_NO_PROGRESS' });
});

test('外部压缩仍在进行时不调用后端，也不取消别人的任务', async () => {
  const history = mockHistory(90);
  history.emit('compaction/start', { compactionId: 'foreign' });
  await assert.rejects(history.coordinator.ensure(history.agent, defaultRule, testSignal()), { code: 'TURN_COMPACTION_BUSY' });
  assert.equal(history.calls, 0);
  assert.equal(history.readState().activeCompaction, 'foreign');
});

test('同一会话的两个消费者共享一次压缩，不并发调用后端', async () => {
  const history = mockHistory(90);
  const release = Promise.withResolvers();
  history.behavior(async ({ start, end, perform }) => { await release.promise; return perform(start, end); });
  const first = history.coordinator.ensure(history.agent, defaultRule, testSignal());
  const second = history.coordinator.ensure(history.agent, defaultRule, testSignal());
  release.resolve();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.kind, 'compacted');
  assert.equal(b.kind, 'shared');
  assert.equal(history.calls, 1);
});

test('等待同一会话压缩时可单独停止，原任务继续且取消的输入不重新入队', async () => {
  const history = mockHistory(90);
  const release = Promise.withResolvers();
  history.behavior(async ({ start, end, perform, signal }) => {
    await release.promise;
    signal.throwIfAborted();
    return perform(start, end);
  });
  const owner = history.coordinator.ensure(history.agent, defaultRule, testSignal());
  const abort = new AbortController();
  const guard = guardFor(history);
  const waiter = guard.handler(payloadFor(history, abort.signal, [{ id: 'canceled' }]), async () => nextDecision());
  const reason = new Error('stop waiting');
  const stopped = assert.rejects(waiter, error => error === reason);
  await new Promise(resolve => setImmediate(resolve));
  abort.abort(reason);
  const immediate = await Promise.race([stopped.then(() => true), new Promise(resolve => setImmediate(() => resolve(false)))]);
  release.resolve();
  assert.equal((await owner).kind, 'compacted');
  await stopped;
  assert.equal(immediate, true);
  assert.equal(history.calls, 1);
  assert.equal(history.agent.inbox.splices.length, 0);
});

test('初始取消保留原始 abort reason，且不发压缩请求', async () => {
  const history = mockHistory(90);
  const abort = new AbortController();
  const reason = new Error('user-stop');
  abort.abort(reason);
  await assert.rejects(history.coordinator.ensure(history.agent, defaultRule, abort.signal), error => error === reason);
  assert.equal(history.calls, 0);
});

test('卸载中止并等待自己的压缩，不留下活跃任务', async () => {
  const history = mockHistory(90);
  const entered = Promise.withResolvers();
  history.behavior(({ signal }) => new Promise((resolve, reject) => {
    entered.resolve();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const operation = history.coordinator.ensure(history.agent, defaultRule, testSignal());
  const rejection = assert.rejects(operation, { code: 'TURN_COMPACTION_UNLOADED' });
  await entered.promise;
  await history.coordinator.dispose();
  await rejection;
  assert.equal(history.coordinator.active.size, 0);
  await assert.rejects(history.coordinator.ensure(history.agent, defaultRule, testSignal()), { code: 'TURN_COMPACTION_UNLOADED' });
});

test('未配置线路直接 next，不读取计数、不调用压缩', async () => {
  const history = mockHistory(90);
  const decision = nextDecision();
  const guard = createPreStepGuard({ rules: [], readState: () => { throw new Error('must not read'); }, coordinator: history.coordinator });
  assert.equal(await guard.handler(payloadFor(history), async () => decision), decision);
  assert.equal(history.calls, 0);
});

test('未达阈值完整保留其他插件返回的 decision', async () => {
  const history = mockHistory(89);
  const guard = guardFor(history);
  const decision = nextDecision();
  assert.equal(await guard.handler(payloadFor(history), async () => decision), decision);
  assert.equal(history.calls, 0);
});

test('其他插件拒绝步骤时，不进行计数或压缩', async () => {
  const history = mockHistory(90);
  const guard = createPreStepGuard({ rules: [defaultRule], readState: () => { throw new Error('must not read'); }, coordinator: history.coordinator });
  const decision = { kind: 'reject' };
  assert.equal(await guard.handler(payloadFor(history), async () => decision), decision);
  assert.equal(history.calls, 0);
});

test('压缩成功才放行并标记真实的新请求系列，其他字段保持', async () => {
  const history = mockHistory(90);
  const guard = guardFor(history);
  const decision = { kind: 'enter', messages: [{ id: 'user-a' }], extra: 'keep' };
  const result = await guard.handler(payloadFor(history), async () => decision);
  assert.equal(result.startsRequestSeries, true);
  assert.equal(result.extra, 'keep');
  assert.equal(result.messages, decision.messages);
  assert.equal(history.calls, 1);
});

test('失败时整批输入回到下一步队首，先于后来输入，不动下一轮队列或盲目重试', async () => {
  const history = mockHistory(90);
  history.behavior(() => { throw new Error('summary unavailable'); });
  const oldPending = { id: 'pending-turn' }, newer = { id: 'newer-step' };
  history.agent.inbox.nextTurn.push(oldPending);
  history.agent.inbox.nextStep.push(newer);
  const messages = [{ id: 'claimed-a' }, { id: 'claimed-b' }];
  const guard = guardFor(history);
  await assert.rejects(guard.handler(payloadFor(history, testSignal(), messages), async () => nextDecision()), { code: 'TURN_COMPACTION_FAILED' });
  assert.deepEqual(history.agent.inbox.nextStep, [...messages, newer]);
  assert.deepEqual(history.agent.inbox.nextTurn, [oldPending]);
  assert.equal(history.agent.inbox.splices.length, 1);
  assert.equal(history.agent.inbox.splices[0].target, 'next-step');
  assert.equal(history.calls, 1);
});

test('恢复输入不复制任一队列、有效历史或同批重复的消息', () => {
  const history = mockHistory(0);
  history.agent.inbox.nextTurn.push({ id: 'queued-turn' });
  history.agent.inbox.nextStep.push({ id: 'queued-step' });
  history.session.deriveMessages = () => [{ id: 'admitted' }];
  const messages = ['queued-turn', 'admitted', 'missing', 'queued-step', 'missing'].map(id => ({ id }));
  assert.equal(restoreClaimedInput(history.agent, messages), 1);
  assert.deepEqual(history.agent.inbox.nextStep.map(message => message.id), ['missing', 'queued-step']);
  assert.deepEqual(history.agent.inbox.nextTurn.map(message => message.id), ['queued-turn']);
  assert.equal(restoreClaimedInput(history.agent, messages), 0);
  assert.equal(history.agent.inbox.splices.length, 1);
});

test('主动 Stop 不重新排队已取消输入', async () => {
  const history = mockHistory(90);
  const abort = new AbortController();
  const reason = new Error('explicit-stop');
  history.behavior(() => { abort.abort(reason); throw reason; });
  await assert.rejects(guardFor(history).handler(payloadFor(history, abort.signal, [{ id: 'canceled' }]), async () => nextDecision()), error => error === reason);
  assert.equal(history.agent.inbox.splices.length, 0);
});

test('关闭标记防止延迟的已捕获 handler 开始新压缩，drain 等待其退出', async () => {
  const history = mockHistory(90);
  const guard = guardFor(history);
  const ready = Promise.withResolvers();
  const decision = nextDecision();
  const operation = guard.handler(payloadFor(history), () => ready.promise);
  guard.close();
  await history.coordinator.dispose();
  let drained = false;
  const drain = guard.drain().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  ready.resolve(decision);
  assert.equal(await operation, decision);
  await drain;
  assert.equal(history.calls, 0);
});

test('失败后已经部分替换的历史不能因为计数低了就悄悄继续', async () => {
  const history = mockHistory(90);
  history.behavior(({ emit, start, end }) => {
    emit('compaction/start', { compactionId: 'partial' });
    emit('user/message', { source: { kind: 'compact-checkpoint', compactionId: 'partial' } }, { op: 'replace', startSeq: start, endSeq: end });
    emit('compaction/end', { compactionId: 'partial', error: 'commit failure' });
    throw new Error('commit failure');
  });
  const guard = guardFor(history);
  await assert.rejects(guard.handler(payloadFor(history), async () => nextDecision()), { code: 'TURN_COMPACTION_FAILED' });
  assert.equal(history.readState().unsafePartialCompaction, true);
  assert.equal(history.readState().count, 6);
  await assert.rejects(guard.handler(payloadFor(history), async () => nextDecision()), { code: 'TURN_COMPACTION_REPAIR_REQUIRED' });
  assert.equal(history.calls, 1); // No fresh model call when no useful safe repair exists.
});

test('人工降低保留数可完成受控修复，不擅自放行或调整配置', async () => {
  const history = mockHistory(90);
  history.behavior(({ emit, start, end }) => {
    emit('compaction/start', { compactionId: 'partial' });
    emit('user/message', { source: { kind: 'compact-checkpoint', compactionId: 'partial' } }, { op: 'replace', startSeq: start, endSeq: end });
    emit('compaction/end', { compactionId: 'partial', error: 'commit failure' });
    throw new Error('commit failure');
  });
  await assert.rejects(guardFor(history).handler(payloadFor(history), async () => nextDecision()));
  history.behavior(({ start, end, perform }) => perform(start, end));
  const recoveryRule = { ...defaultRule, retainTurns: 5 };
  const recovery = createPreStepGuard({ rules: [recoveryRule], readState: history.readState, coordinator: history.coordinator });
  const result = await recovery.handler(payloadFor(history), async () => nextDecision());
  assert.equal(result.startsRequestSeries, true);
  assert.equal(history.readState().count, 5);
  assert.equal(history.readState().unsafePartialCompaction, false);
  assert.equal(defaultRule.retainTurns, 6);
  assert.equal(history.calls, 2);
});
