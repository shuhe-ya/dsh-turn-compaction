import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mountSessions } from './native-fixtures.js';
import { restoreClaimedInput } from '../src/gate.js';

const options = { skip: !process.env.DSH_INSTALL_DIR, timeout: 15000 };
let native;
async function fixture(t) {
  native ??= Promise.all([
    import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-session'),
    import('@deepseek-ai/dsh-session-projection'), import('@deepseek-ai/dsh-agent'),
    import('@deepseek-ai/dsh-agent-loop'), import('@deepseek-ai/dsh-system-prompt'),
    import('@deepseek-ai/dsh-llm'), import('../src/index.js'),
  ]).then(([cordis, sessions, projections, agents, loop, prompts, llm, plugin]) => ({
    ...cordis, ...sessions, ...projections, ...agents, ...loop, ...prompts, ...llm, plugin,
  }));
  const n = await native;
  const root = new n.Context();
  t.after(async () => { await root.fiber.dispose(); });
  const mount = async (plugin, config) => {
    const fiber = root.plugin(plugin, config);
    await fiber.await();
    return fiber;
  };
  await mountSessions(root);
  await mount(n.SessionProjectionRegistry);
  await mount(n.AgentRegistry);
  await mount(n.SystemPrompt, { includeRuntimeContext: false });
  // Tool declarations, model streaming and the failing compaction backend are
  // doubles. Session, Inbox, AgentLoop claim/admission, guard and lifecycle are real.
  root.provide('tools', { getAll() { return []; }, async resolve() { return { dispose() {} }; } });
  const requests = [];
  root.provide('llm', {
    async prepareCall(config) {
      return { config, adapterDefaults: {}, stream: this.stream.bind(this) };
    },
    async *stream(input) {
      requests.push(input.messages);
      const block = { type: 'text', text: 'Offline acknowledgement.' };
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: block.text };
      yield { type: 'block-end', index: 0, block };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  });
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let summaryCalls = 0;
  root.provide('compaction', {
    async compactRegion(start, end, agent, signal) {
      summaryCalls += 1;
      entered.resolve();
      await new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        release.promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
        if (signal.aborted) onAbort();
      });
      throw new Error('offline summary failure');
    },
  });
  await mount(n.AgentLoop, {});
  const agent = await root.agentLoop.create(`input-recovery-${randomUUID()}`, { provider: 'offline-recovery', model: 'offline-model' });
  const message = text => n.createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] });
  const errors = [], claims = [], discarded = [];
  root.on('agent/error', event => { if (event.agent.id === agent.id) errors.push(event.error); });
  root.on('agent/pre-step', async (event, next) => {
    if (event.agent.id === agent.id) claims.push(event.messages.map(item => item.id));
    return next();
  });
  root.on('agent/inbox/discarded', event => { if (event.agent.id === agent.id) discarded.push(event.message.id); });
  // Reach the threshold using the real driver, not synthetic counter state.
  for (let index = 0; index < 2; index += 1) {
    agent.followup(message(`warmup-${index}`));
    await agent.whenIdle();
  }
  assert.equal(errors.length, 0, errors.map(error => String(error)).join('\n'));
  assert.equal(requests.length, 2);
  requests.length = 0; claims.length = 0;
  const fiber = await mount(n.plugin, { rules: [{ provider: 'offline-recovery', model: '*', enabled: true, triggerTurns: 2, retainTurns: 0 }] });
  return { n, root, agent, fiber, requests, errors, claims, discarded, message, entered, release,
    summaryCalls: () => summaryCalls,
    fail: async () => { release.resolve(); await agent.whenIdle(); },
    wake: async () => {
      const resume = message('explicitly resume pending work');
      agent.followup(resume);
      await agent.whenIdle();
      return resume;
    },
  };
}
const ids = messages => messages.map(message => message.id);
const admittedIds = (request, messages) => request.filter(message => messages.some(item => item.id === message.id)).map(message => message.id);

test('真实驱动：失败整批恢复后同次领取，旧上下文和任务先于后来输入及下一轮任务', options, async t => {
  const f = await fixture(t);
  const context = f.message('original context'), prompt = f.message('original prompt');
  const newer = f.message('new steering'), queued = f.message('queued turn'), later = f.message('later queued turn');
  f.agent.inject(context);
  f.agent.followup(prompt);
  await f.entered.promise;
  // Public non-waking Inbox operations model pending work without requesting an
  // automatic retry after the failure. Recovery itself must not wake the driver.
  f.agent.inject(newer);
  f.agent.inbox.append('next-turn', queued);
  f.agent.inbox.append('next-turn', later);
  await f.fail();
  assert.equal(f.summaryCalls(), 1);
  assert.equal(f.requests.length, 0);
  assert.equal(f.errors.length, 1);
  assert.deepEqual(ids(f.agent.inbox.nextStep), ids([context, prompt, newer]));
  assert.deepEqual(ids(f.agent.inbox.nextTurn), ids([queued, later]));
  assert.deepEqual(f.discarded, []);
  // Removing the plugin represents explicitly disabling a failed rule. Its
  // durable recovery must keep working without any plugin-owned memory/hooks.
  await f.fiber.dispose();
  const resume = await f.wake();
  assert.deepEqual(f.claims[1], ids([context, prompt, newer, queued]));
  assert.deepEqual(admittedIds(f.requests[0], [context, prompt, newer, queued, later]), ids([context, prompt, newer, queued]));
  assert.deepEqual(f.claims[2], ids([later]));
  assert.deepEqual(f.claims[3], ids([resume]));
  assert.equal(f.requests.length, 3);
  assert.equal(f.errors.length, 1);
  assert.deepEqual(f.discarded, []);
});

test('真实驱动：只有next-step的失败批次保持连续，不把首条上下文变成独立请求', options, async t => {
  const f = await fixture(t);
  const first = f.message('steering one'), second = f.message('steering two');
  f.agent.inject(first);
  f.agent.steer(second);
  await f.entered.promise;
  await f.fail();
  await f.fiber.dispose();
  const resume = await f.wake();
  assert.deepEqual(f.claims, [ids([first, second]), ids([first, second, resume])]);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(admittedIds(f.requests[0], [first, second]), ids([first, second]));
});

test('真实Inbox：已入历史、两队列及恢复批内重复ID均不重复，重复恢复无副作用', options, async t => {
  const f = await fixture(t);
  await f.fiber.dispose();
  const admitted = f.message('already admitted');
  f.agent.followup(admitted);
  await f.agent.whenIdle();
  const queued = f.message('pending turn'), pending = f.message('pending step'), recover = f.message('recover once');
  f.agent.inbox.append('next-turn', queued);
  f.agent.inject(pending);
  const messages = [admitted, queued, pending, recover, recover];
  assert.equal(restoreClaimedInput(f.agent, messages), 1);
  assert.equal(restoreClaimedInput(f.agent, messages), 0);
  assert.deepEqual(ids(f.agent.inbox.nextStep), ids([recover, pending]));
  assert.deepEqual(ids(f.agent.inbox.nextTurn), ids([queued]));
  assert.deepEqual(f.discarded, []);
  const claimCount = f.claims.length;
  const resume = await f.wake();
  assert.deepEqual(f.claims[claimCount], ids([recover, pending, queued]));
  assert.deepEqual(f.claims[claimCount + 1], ids([resume]));
});

test('真实驱动：主动Stop清空等待输入，已取消的领取批次不会恢复', options, async t => {
  const f = await fixture(t);
  const context = f.message('cancel context'), prompt = f.message('cancel prompt'), pending = f.message('cancel pending');
  f.agent.inject(context);
  f.agent.followup(prompt);
  await f.entered.promise;
  f.agent.inject(pending);
  f.agent.cancel({ kind: 'user' });
  await f.agent.whenIdle();
  assert.deepEqual(f.agent.inbox.nextStep, []);
  assert.deepEqual(f.agent.inbox.nextTurn, []);
  assert.equal(f.requests.length, 0);
  assert.equal(f.summaryCalls(), 1);
  assert.deepEqual(f.discarded, [pending.id]);
});

test('真实驱动：卸载中止摘要后保留完整批次，卸载后的下一请求按原生顺序领取', options, async t => {
  const f = await fixture(t);
  const context = f.message('unload context'), prompt = f.message('unload prompt'), newer = f.message('unload newer');
  f.agent.inject(context);
  f.agent.followup(prompt);
  await f.entered.promise;
  f.agent.inject(newer);
  await f.fiber.dispose();
  await f.agent.whenIdle();
  assert.deepEqual(ids(f.agent.inbox.nextStep), ids([context, prompt, newer]));
  assert.equal(f.requests.length, 0);
  assert.equal(f.summaryCalls(), 1);
  assert.deepEqual(f.discarded, []);
  const resume = await f.wake();
  assert.deepEqual(f.claims.at(-1), ids([context, prompt, newer, resume]));
  assert.equal(f.requests.length, 1);
  assert.deepEqual(admittedIds(f.requests[0], [context, prompt, newer]), ids([context, prompt, newer]));
});
