import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSessions } from './native-fixtures.js';
import { counterDefinition } from '../src/counter.js';

// These tests use real Cordis, SessionStore, projections, token metering,
// tool-pairing and BasicCompactionEngine. Only the LLM and Agent driver are
// local test doubles. They never connect to a gateway or the running profile.
const options = { skip: !process.env.DSH_INSTALL_DIR, timeout: 10000 };
let nativePromise;
function loadNative() {
  return nativePromise ??= Promise.all([
    import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-session'),
    import('@deepseek-ai/dsh-session-projection'), import('@deepseek-ai/dsh-token-meter'),
    import('../src/backend.js'), import('@deepseek-ai/dsh-llm'),
    import('@deepseek-ai/dsh-agent'), import('@deepseek-ai/dsh-compaction'),
    import('zod'), import('../src/index.js'),
  ]).then(([cordis, sessions, projections, tokens, backend, llm, agents, compaction, zod, plugin]) => ({
    ...cordis, ...sessions, ...projections, ...tokens, Backend: backend.default, ...llm, ...agents,
    ...compaction, z: zod.z, plugin,
  }));
}

const rule = { provider: 'offline-relay', model: '*', enabled: true, triggerTurns: 90, retainTurns: 6 };
const decision = messages => ({ kind: 'enter', messages, retainedField: 'unchanged' });

const backoff = { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 };
const transient = { code: 'TRANSPORT', message: 'offline reset' };

async function fixture(t, { mode = 'success', policy, failures = [] } = {}) {
  const n = await loadNative();
  const root = new n.Context();
  t.after(async () => { await root.fiber.dispose(); });
  async function mount(ctx, plugin, config) {
    const fiber = ctx.plugin(plugin, config);
    await fiber.await();
    return fiber;
  }
  const createSession = await mountSessions(root);
  await mount(root, n.SessionProjectionRegistry);
  await mount(root, n.TokenMeter);
  const calls = [];
  const entered = Promise.withResolvers();
  const resolved = n.resolveRetryPolicy(policy, 'offline-relay');
  root.provide('llm', {
    imageRequestPricing() { return undefined; },
    providerRetryPolicy(provider) {
      assert.equal(provider, 'offline-relay');
      return resolved;
    },
    async *stream(input) {
      calls.push(input);
      entered.resolve();
      input.signal?.throwIfAborted();
      const failure = failures[calls.length - 1];
      if (failure) {
        yield { type: 'finish', reason: { kind: 'error', failure } };
        return;
      }
      if (mode === 'failure') throw new Error('offline summary failure');
      if (mode === 'wait') {
        await new Promise((resolve, reject) => {
          input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
        });
      }
      const block = { type: 'text', text: 'Checkpoint: preserve the goal, decisions, and next action.' };
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: block.text };
      yield { type: 'block-end', index: 0, block };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  });
  const originalBackend = { label: 'original-compaction-realm' };
  root.provide('compaction', originalBackend);
  const realm = root.isolate('compaction');
  await mount(realm, n.Backend, { auto: false, maxTokens: 8192 });
  assert.equal(root.get('compaction'), originalBackend);
  assert.notEqual(realm.compaction, originalBackend);
  const handle = await root.sessionProjections.register(counterDefinition(n.z));

  async function history(count = 90, { tools = true, missingFirstResult = false } = {}) {
    const session = await createSession();
    session.append('turn/start', { turn: 1 });
    session.append('request/header', {
      header: {
        config: { provider: 'offline-relay', model: 'offline-model' },
        tools: [{ name: 'offline_tool', description: 'A local fixture tool.', parameters: { type: 'object', properties: {} } }],
      }, reason: 'initial',
    });
    session.append('system/message', { turn: 1, step: 1, message: n.createSystemMessage('Keep the task and tool results accurate.') }, { surfaceOp: 'append' });
    session.append('user/message', n.createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Complete the offline fixture.' }] }), { surfaceOp: 'append' });
    for (let step = 1; step <= count; step += 1) {
      session.append('step/start', { turn: 1, step });
      const content = [{ type: 'text', text: `Reply ${step}: ${'verified detail '.repeat(40)}` }];
      if (tools) for (let index = 0; index < 3; index += 1) {
        content.push({ type: 'tool-call', id: `${session.id}-call-${step}-${index}`, name: 'offline_tool', arguments: '{}' });
      }
      const accumulator = new n.AssistantStreamAccumulator();
      content.forEach((block, index) => {
        accumulator.push({ time: step, chunk: { type: 'block-start', index, blockType: block.type } });
        accumulator.push({ time: step, chunk: block.type === 'text'
          ? { type: 'text-delta', index, text: block.text }
          : { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments } });
        accumulator.push({ time: step, chunk: { type: 'block-end', index, block } });
      });
      accumulator.push({ time: step, chunk: { type: 'finish', reason: { kind: tools ? 'tool-calls' : 'stop' } } });
      session.append('assistant/message', {
        turn: 1, step, stream: [...accumulator.snapshot()],
        message: n.createAssistantMessage({ content, source: { provider: 'offline-relay', model: 'offline-model' } }),
      }, { surfaceOp: 'append' });
      for (const [index, call] of content.slice(1).entries()) {
        session.append('tool/call', { turn: 1, step, callId: call.id, name: call.name, arguments: call.arguments });
        if (missingFirstResult && step === 1 && index === 2) continue;
        session.append('tool/result', { turn: 1, step, message: n.createToolResultMessage({
          callId: call.id, content: [{ type: 'text', text: 'Offline tool completed.' }], isError: false,
        }) }, { surfaceOp: 'append' });
      }
      session.append('step/end', { turn: 1, step });
    }
    const inbox = {
      nextTurn: [], nextStep: [],
      splice(target, start, deleteCount, inserted) {
        const list = target === 'next-turn' ? this.nextTurn : this.nextStep;
        const removed = list.splice(start, deleteCount, ...inserted);
        session.append('agent/inbox/spliced', { target, start, ...(deleteCount ? { removedCount: deleteCount } : {}), inserted });
        return removed;
      },
    };
    const agent = { ctx: root, id: session.id, session, options: { provider: 'offline-relay', model: 'offline-model' }, inbox };
    return { agent, session, dispatch: n.agentEvents(root, agent) };
  }
  function step(h, { messages = [], provider = 'offline-relay', signal = new AbortController().signal, turn = 1, stepNumber = 91 } = {}) {
    return h.dispatch.waterfall('agent/pre-step', {
      messages, turn, step: stepNumber, signal, modelSelection: { provider, model: 'offline-model' },
    }, () => Promise.resolve(decision(messages)));
  }
  return { n, root, realm, calls, entered, originalBackend, handle, history, step, createSession,
    enable: config => mount(realm, n.plugin, config ?? { rules: [rule] }) };
}

test('空规则启动不读取服务、不注册投影或事件', options, async () => {
  const n = await loadNative();
  const ctx = new Proxy({}, { get() { throw new Error('safe default must not access services'); } });
  await n.plugin.apply(ctx, { rules: [] });
  await n.plugin.apply(ctx, { rules: [{ provider: 'offline-relay', enabled: false }] });
});

test('启用规则时先检查压缩服务和投影句柄，缺少接口时不挂请求钩子', options, async () => {
  const { plugin } = await loadNative();
  const config = { rules: [rule] };
  const compaction = { compactRegion() { assert.fail('must not compact on registration'); } };
  await assert.rejects(plugin.apply({}, config), /compactRegion/);
  await assert.rejects(plugin.apply({ compaction }, config), /sessionProjections\.register/);
  const ctx = { compaction, sessionProjections: { register: () => () => {} },
    on() { assert.fail('must not register a listener'); } };
  await assert.rejects(plugin.apply(ctx, config), /stateOf\(session\)/);
});

test('真实原生组件完成 90→6 压缩，工具配对完整且原始日志不变', options, async t => {
  const f = await fixture(t);
  const h = await f.history();
  const before = h.session.snapshotEvents();
  assert.equal(f.handle.stateOf(h.session).count, 90);
  await f.enable();
  const result = await f.step(h);
  assert.equal(result.kind, 'enter');
  assert.equal(result.startsRequestSeries, true);
  assert.equal(result.retainedField, 'unchanged');
  assert.equal(f.handle.stateOf(h.session).count, 6);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].purpose, 'compaction');
  assert.equal(f.calls[0].sessionId, h.session.id);
  assert.equal(f.calls[0].maxTokens, 8192);
  assert.equal(f.calls[0].provider, 'offline-relay');
  assert.deepEqual(h.session.snapshotEvents(0, before.length), before);
  assert.equal(h.session.deriveMessages().filter(message => message.role === 'assistant').length, 6);
  assert.equal(f.n.toolPairingBalancedAfter(h.session, h.session.surface.nodes.at(-1)), true);
  assert.equal(f.root.get('compaction'), f.originalBackend);
});

test('旧 dispatcher、新 Agent 和未配置线路均遵循当前全局规则', options, async t => {
  const f = await fixture(t);
  const old = await f.history(89);
  await f.enable();
  const oldDecision = await f.step(old);
  assert.equal(oldDecision.startsRequestSeries, undefined);
  assert.equal(f.calls.length, 0);
  const current = await f.history(90);
  const disabled = await f.step(current, { provider: 'unconfigured-relay' });
  assert.equal(disabled.startsRequestSeries, undefined);
  assert.equal(f.calls.length, 0);
  await f.step(current);
  assert.equal(f.calls.length, 1);
  assert.equal(f.handle.stateOf(old.session).count, 89);
  assert.equal(f.handle.stateOf(current.session).count, 6);
});

test('压缩后冷恢复从原生日志得到相同有效计数', options, async t => {
  const f = await fixture(t);
  const h = await f.history();
  await f.enable();
  await f.step(h);
  const seed = JSON.parse(JSON.stringify(h.session.snapshotEvents()));
  const resumed = await f.createSession(seed);
  assert.equal(f.handle.stateOf(resumed).count, 6);
  assert.deepEqual(f.handle.stateOf(resumed).nodes, f.handle.stateOf(h.session).nodes);
  assert.equal(resumed.deriveMessages().filter(message => message.role === 'assistant').length, 6);
});

test('原生后端支持非数值顺序的第二次历史替换，投影继续准确', options, async t => {
  const f = await fixture(t);
  const h = await f.history();
  await f.enable();
  await f.step(h);
  const nodes = f.handle.stateOf(h.session).nodes;
  const start = nodes[1].seq;
  const firstRetained = nodes.findIndex(node => node.type === 'assistant/message');
  let endIndex = firstRetained;
  while (endIndex + 1 < nodes.length && nodes[endIndex + 1].type !== 'assistant/message') endIndex += 1;
  const end = nodes[endIndex].seq;
  assert.ok(start > end);
  const result = await f.realm.compaction.compactRegion(start, end, h.agent, new AbortController().signal);
  assert.equal(result.shadowedRange.start, start);
  assert.equal(result.shadowedRange.end, end);
  assert.equal(f.handle.stateOf(h.session).count, 5);
});

test('真实摘要失败记录 end 错误，输入回原生队列且不放行主请求', options, async t => {
  const f = await fixture(t, { mode: 'failure' });
  const h = await f.history();
  await f.enable();
  const message = f.n.createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Retain this unsent input.' }] });
  await assert.rejects(f.step(h, { messages: [message] }), { code: 'TURN_COMPACTION_FAILED' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.handle.stateOf(h.session).count, 90);
  assert.deepEqual(h.agent.inbox.nextStep, [message]);
  assert.deepEqual(h.agent.inbox.nextTurn, []);
  const end = h.session.snapshotEvents().findLast(event => event.type === 'compaction/end');
  assert.equal(typeof end.data.error, 'string');
  assert.equal(h.session.snapshotEvents().at(-1).type, 'agent/inbox/spliced');
});

const unsent = (f, text) => f.n.createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] });

function checkTransaction(f, h, before, expected) {
  const events = h.session.snapshotEvents();
  assert.deepEqual(events.slice(0, before.length), before);
  const added = events.slice(before.length);
  assert.deepEqual(added.map(event => event.type), expected);
  const end = added.find(event => event.type === 'compaction/end');
  assert.equal(end.data.compactionId, added[0].data.compactionId);
  assert.equal(f.handle.stateOf(h.session).activeCompaction, '');
  assert.equal(f.root.get('compaction'), f.originalBackend);
  assert.ok(f.calls.every(call => call.purpose === 'compaction' && call.sessionId === h.session.id));
  return end;
}

for (const [mode, failures] of [
  ['normal', [transient, transient]],
  ['always', Array(7).fill({ code: 'AUTH', message: 'offline auth failure' })],
]) {
  test(`${mode} 模式失败 ${failures.length} 次后成功，一次压缩只提交一份摘要和一次历史替换`, options, async t => {
    const policy = mode === 'always' ? { mode, backoff } : { mode, maxRetries: failures.length, backoff };
    const f = await fixture(t, { policy, failures });
    const h = await f.history();
    const before = h.session.snapshotEvents();
    await f.enable();
    const messages = [unsent(f, 'Submit once.')];
    const result = await f.step(h, { messages });
    assert.equal(result.startsRequestSeries, true);
    assert.deepEqual(result.messages, messages);
    assert.equal(f.calls.length, failures.length + 1);
    assert.deepEqual(f.calls.at(-1).messages, f.calls[0].messages);
    const end = checkTransaction(f, h, before, ['compaction/start', 'compaction/summary', 'user/message', 'compaction/end']);
    assert.equal(end.data.error, undefined);
    assert.equal(f.handle.stateOf(h.session).count, 6);
    assert.equal(f.n.toolPairingBalancedAfter(h.session, h.session.surface.nodes.at(-1)), true);
    assert.deepEqual(h.agent.inbox.nextStep, []);
  });
}

const limit = { code: 'RATE_LIMIT', message: 'Conversation limit of 100 turns exceeded' };
for (const [label, policy, failure, attempts] of [
  ['重试耗尽', { mode: 'normal', maxRetries: 2, backoff }, transient, 3],
  ['关闭重试', { mode: 'normal', maxRetries: 0, backoff }, transient, 1],
  ['普通模式限轮', { mode: 'normal', backoff }, limit, 1],
  ['无限模式限轮', { mode: 'always', backoff }, limit, 1],
]) {
  test(`${label} 只关闭一次压缩，保留原历史并按顺序恢复一次输入`, options, async t => {
    const f = await fixture(t, { policy, failures: Array(attempts).fill(failure) });
    const h = await f.history(90, { tools: false });
    const before = h.session.snapshotEvents();
    await f.enable();
    const messages = [unsent(f, 'Context.'), unsent(f, 'Request.')];
    const later = unsent(f, 'Later.');
    const operation = f.step(h, { messages });
    await f.entered.promise;
    h.agent.inbox.nextStep.push(later);
    await assert.rejects(operation, { code: failure === limit ? 'TURN_COMPACTION_LIMIT_100' : 'TURN_COMPACTION_FAILED' });
    assert.equal(f.calls.length, attempts);
    const end = checkTransaction(f, h, before, ['compaction/start', 'compaction/end', 'agent/inbox/spliced']);
    assert.equal(typeof end.data.error, 'string');
    assert.equal(f.handle.stateOf(h.session).count, 90);
    assert.deepEqual(h.agent.inbox.nextStep, [...messages, later]);
    assert.deepEqual(h.agent.inbox.nextTurn, []);
  });
}

for (const stop of [true, false]) {
  test(`无限重试等待时${stop ? '主动停止不重新入队' : '卸载插件只恢复一次输入'}，不再发送摘要`, options, async t => {
    const policy = { mode: 'always', backoff: { initialDelayMs: 30000, maxDelayMs: 30000, jitterRatio: 0 } };
    const f = await fixture(t, { policy, failures: [transient] });
    const h = await f.history(90, { tools: false });
    const before = h.session.snapshotEvents();
    const fiber = await f.enable();
    const controller = new AbortController();
    const reason = new Error('offline user stop');
    const messages = [unsent(f, 'Pending.')];
    const operation = f.step(h, { messages, signal: controller.signal });
    const rejected = assert.rejects(operation, stop ? error => error === reason : { code: 'TURN_COMPACTION_UNLOADED' });
    await f.entered.promise;
    await new Promise(resolve => setImmediate(resolve)); // Finish the stream and enter the long wait.
    assert.ok(f.handle.stateOf(h.session).activeCompaction);
    if (stop) controller.abort(reason);
    else await fiber.dispose();
    await rejected;
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].signal.aborted, true);
    checkTransaction(f, h, before, ['compaction/start', 'compaction/end', ...(stop ? [] : ['agent/inbox/spliced'])]);
    assert.deepEqual(h.agent.inbox.nextStep, stop ? [] : messages);
    assert.equal(f.handle.stateOf(h.session).count, 90);
  });
}

test('原生工具配对无安全切口时不发摘要请求', options, async t => {
  const f = await fixture(t);
  const h = await f.history(90, { missingFirstResult: true });
  await f.enable();
  await assert.rejects(f.step(h), { code: 'TURN_COMPACTION_NO_RANGE' });
  assert.equal(f.calls.length, 0);
  assert.equal(f.handle.stateOf(h.session).count, 90);
});

test('缺少 end 的已替换日志冷恢复后，人工改保留数可解除保护和旧锁', options, async t => {
  const f = await fixture(t);
  const h = await f.history();
  const fiber = await f.enable();
  await f.step(h);
  const events = h.session.snapshotEvents();
  assert.equal(events.at(-1).type, 'compaction/end');
  // Test-only simulation of a persisted tail missing its final end marker.
  const resumed = await f.createSession(JSON.parse(JSON.stringify(events.slice(0, -1))));
  resumed.append('turn/end', { turn: 1, reason: { kind: 'interrupted' } });
  resumed.append('turn/start', { turn: 2 });
  const agent = { ...h.agent, id: resumed.id, session: resumed };
  const restored = { agent, session: resumed, dispatch: f.n.agentEvents(f.root, agent) };
  assert.equal(f.handle.stateOf(resumed).count, 6);
  assert.equal(f.handle.stateOf(resumed).unsafePartialCompaction, true);
  await assert.rejects(f.step(restored, { turn: 2, stepNumber: 1 }), { code: 'TURN_COMPACTION_REPAIR_REQUIRED' });
  assert.equal(f.calls.length, 1);
  await fiber.update({ rules: [{ ...rule, retainTurns: 5 }] });
  const result = await f.step(restored, { turn: 2, stepNumber: 1 });
  assert.equal(result.kind, 'enter');
  assert.equal(f.handle.stateOf(resumed).count, 5);
  assert.equal(f.handle.stateOf(resumed).unsafePartialCompaction, false);
  assert.equal(f.calls.length, 2);
  assert.equal(f.root.get('compaction'), f.originalBackend);
});

test('真实 Fiber 卸载等待正在摘要的 handler，取消摘要并保留未发送输入', options, async t => {
  const f = await fixture(t, { mode: 'wait' });
  const h = await f.history();
  const fiber = await f.enable();
  const message = f.n.createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Keep this on unload.' }] });
  const operation = f.step(h, { messages: [message] });
  const rejection = assert.rejects(operation, { code: 'TURN_COMPACTION_UNLOADED' });
  await f.entered.promise;
  await fiber.dispose();
  await rejection;
  assert.deepEqual(h.agent.inbox.nextStep, [message]);
  assert.deepEqual(h.agent.inbox.nextTurn, []);
  assert.equal(f.handle.stateOf(h.session).activeCompaction, '');
  assert.equal(f.root.get('compaction'), f.originalBackend);
  const ordinary = await f.step(h);
  assert.equal(ordinary.startsRequestSeries, undefined);
  assert.equal(f.calls.length, 1);
});
