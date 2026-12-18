import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSessions } from './native-fixtures.js';

const options = { skip: !process.env.DSH_INSTALL_DIR, timeout: 8000 };
const backoff = { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 };

// Real Host service and adapter dispatch. Only the adapter is synthetic.
async function fixture(t, { config = {}, policy, stream }) {
  const [{ Context }, { SessionProjectionRegistry }, { TokenMeter }, llm, { default: Backend }] = await Promise.all([
    import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-session-projection'),
    import('@deepseek-ai/dsh-token-meter'), import('@deepseek-ai/dsh-llm'), import('../src/backend.js'),
  ]);
  const root = new Context();
  t.after(() => root.fiber.dispose());
  const createSession = await mountSessions(root);
  for (const plugin of [SessionProjectionRegistry, llm.default, TokenMeter]) await root.plugin(plugin).await();
  const calls = [];
  class OfflineAdapter extends llm.LlmAdapter {
    providerRetryPolicy(provider) { return llm.resolveRetryPolicy(policy(provider), 'offline'); }
    stream(request) { calls.push(request); return stream(request, calls.length, llm); }
  }
  root.llm.registerAdapter(['conversation', 'summary', 'fallback'], new OfflineAdapter());
  const local = root.isolate('compaction');
  const fiber = local.plugin(Backend, { auto: false, maxTokens: 8192, ...config });
  await fiber.await();
  const session = await createSession();
  session.append('request/header', {
    header: { config: { provider: 'conversation', model: 'chat' } }, reason: 'initial',
  });
  const agent = { session, options: { provider: 'fallback', model: 'default' } };
  const summarize = () => local.compaction.summarize({ messages: [] }, agent, AbortSignal.timeout(3000));
  return { root, local, agent, fiber, session, summarize, calls };
}

function* success() {
  yield { type: 'text-delta', index: 0, text: 'confirmed' };
  yield { type: 'finish', reason: { kind: 'stop' } };
}

test('实际摘要渠道覆盖主渠道策略，失败的部分输出不混入结果，普通调用仍是单次', options, async t => {
  const f = await fixture(t, {
    config: { modelPolicies: [{ provider: 'conversation', model: 'chat', summarizationProvider: 'summary', summarizationModel: 'brief' }] },
    policy: provider => ({ mode: 'normal', maxRetries: provider === 'summary' ? 1 : 0, backoff }),
    async *stream(request, attempt, { LlmError }) {
      if (attempt === 2) return yield* success();
      yield { type: 'text-delta', index: 0, text: 'discard' };
      throw new LlmError('offline reset', 'TRANSPORT');
    },
  });
  const result = await f.summarize();
  assert.deepEqual(result.summary, [{ type: 'text', text: 'confirmed' }]);
  assert.deepEqual(f.calls.map(c => [c.provider, c.model, c.purpose]), Array(2).fill(['summary', 'brief', 'compaction']));
  assert.deepEqual(f.calls[1].messages, f.calls[0].messages);
  const chunks = await Array.fromAsync(f.root.llm.stream({ provider: 'summary', model: 'brief', messages: [] }));
  assert.equal(chunks.at(-1).reason.failure.code, 'TRANSPORT');
  assert.equal(f.calls.length, 3);
});

test('切换渠道后直接采用当前 DSH 摘要器的实际选择，每次摘要独立计数', options, async t => {
  const f = await fixture(t, {
    policy: provider => ({ mode: 'normal', retryableCodes: [`FAIL_${provider}`], maxRetries: 1, backoff }),
    async *stream({ provider }, attempt) {
      if (attempt % 2 === 0) return yield* success();
      yield { type: 'finish', reason: { kind: 'error', failure: { code: `FAIL_${provider}`, message: 'offline' } } };
    },
  });
  const { createAssistantMessage } = await import('@deepseek-ai/dsh-llm');
  f.session.append('assistant/message', {
    turn: 1, step: 1, stream: [], message: createAssistantMessage({
      content: [{ type: 'text', text: 'prior' }], source: { provider: 'summary', model: 'prior' },
    }),
  }, { surfaceOp: 'append' });
  for (let i = 0; i < 2; i++) {
    const result = await f.summarize();
    assert.equal(result.summary[0].text, 'confirmed');
    assert.equal(f.calls.at(-1).provider, result.provider);
    assert.equal(f.calls.at(-2).provider, result.provider);
  }
  assert.equal(f.calls.length, 4);
});

test('所有错误也不重发本地校验失败、摘要截断或中间件异常', options, async t => {
  const f = await fixture(t, {
    policy: () => ({ mode: 'always', backoff }),
    async *stream(request, attempt) {
      yield { type: 'finish', reason: { kind: attempt === 1 ? 'max-tokens' : 'stop' } };
    },
  });
  await assert.rejects(f.summarize(), { code: 'MAX_TOKENS' });
  await assert.rejects(f.summarize(), /no text summary content/);
  let middleware = 0;
  f.root.on('llm/stream', () => { middleware++; throw new Error('offline middleware failure'); });
  await assert.rejects(f.summarize(), /offline middleware failure/);
  assert.equal(middleware, 1);
  assert.equal(f.calls.length, 2);
});

test('真实模型服务将每日配额交给渠道决定，随后明确的会话上限中止无限重试', options, async t => {
  const f = await fixture(t, {
    policy: () => ({ mode: 'always', backoff }),
    async *stream(request, attempt, { LlmError }) {
      if (attempt === 1) throw new LlmError('今日已达到100轮限制', 'RATE_LIMIT');
      if (attempt === 2) throw new LlmError('对话已达到上限（100轮）', 'RATE_LIMIT');
      yield* success();
    },
  });
  await assert.rejects(f.summarize(), { code: 'TURN_COMPACTION_LIMIT_100' });
  assert.equal(f.calls.length, 2);
});

test('摘要只使用本次失败的码和正文，限轮时停止，普通请求仍返回原始错误', options, async t => {
  const code = 'session_turn_limit_exceeded';
  const failures = [
    { code, message: '200 turns' },
    { code: 'INVALID_REQUEST', message: '100 model turns' },
    { code, message: '100 model turns' },
    { code: 'INVALID_REQUEST', message: 'API error (400): {"code":"session_turn_limit_exceeded","message":"当前会话模型已回复 100 轮，达到上限。"}' },
  ];
  const f = await fixture(t, {
    policy: () => ({ mode: 'always', backoff }),
    async *stream(request, attempt) {
      const failure = failures[attempt - 1];
      if (!failure) return yield* success();
      yield { type: 'finish', reason: { kind: 'error', failure } };
    },
  });
  await assert.rejects(f.summarize(), { code: 'TURN_COMPACTION_LIMIT_100' });
  assert.equal(f.calls.length, 3);
  const ordinary = await Array.fromAsync(f.root.llm.stream({ provider: 'conversation', model: 'chat', messages: [] }));
  assert.deepEqual(ordinary.at(-1).reason.failure, failures[3]);
  assert.equal(f.calls.length, 4);
});

test('单独卸载摘要后端会中断无限重试的等待，不依赖轮次钩子', options, async t => {
  const finished = Promise.withResolvers();
  const f = await fixture(t, {
    policy: () => ({ mode: 'always', backoff: { initialDelayMs: 10000, maxDelayMs: 10000, jitterRatio: 0 } }),
    async *stream() {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'offline' } } };
      finished.resolve();
    },
  });
  const rejected = assert.rejects(f.summarize(), { name: 'AbortError' });
  await finished.promise;
  await new Promise(resolve => setImmediate(resolve)); // Let the completed stream enter backoff.
  assert.equal(f.calls[0].signal.aborted, false);
  await f.fiber.dispose();
  await rejected;
  assert.equal(f.calls[0].signal.reason.name, 'AbortError');
  assert.equal(f.calls.length, 1);
});

test('没有注册摘要渠道时仍保留原生中间件处理机会，不借用主渠道策略', options, async t => {
  const f = await fixture(t, {
    config: { summarizationProvider: 'virtual', summarizationModel: 'virtual-brief' },
    policy: () => ({ mode: 'always', backoff }),
    stream: () => assert.fail('should not call another adapter'),
  });
  await assert.rejects(f.summarize(), { code: 'NO_ADAPTER' });
  f.root.on('llm/stream', request => {
    assert.equal(request.provider, 'virtual');
    return success();
  });
  assert.equal((await f.summarize()).summary[0].text, 'confirmed');
  assert.equal(f.calls.length, 0);
});

test('IMAGE_OFFLOAD_REQUIRED 在所有错误重试模式下直接交给 compaction/summary-error 恢复，不死循环', options, async t => {
  const f = await fixture(t, {
    policy: () => ({ mode: 'always', backoff }),
    async *stream(request, attempt) {
      if (attempt === 1) {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { code: 'IMAGE_OFFLOAD_REQUIRED', message: 'too many images', offloadImages: 2 },
          },
        };
        return;
      }
      yield* success();
    },
  });
  const { createUserMessage, createAssistantMessage } = await import('@deepseek-ai/dsh-llm');
  f.session.append('turn/start', { turn: 1 });
  f.session.append('step/start', { turn: 1, step: 1 });
  const u = f.session.append('user/message', createUserMessage({
    source: { kind: 'user' }, content: [{ type: 'text', text: 'x'.repeat(2000) }],
  }), { surfaceOp: 'append' });
  const a = f.session.append('assistant/message', {
    turn: 1, step: 1, stream: [],
    message: createAssistantMessage({ content: [{ type: 'text', text: 'y'.repeat(2000) }], source: { provider: 'conversation', model: 'chat' } }),
  }, { surfaceOp: 'append' });
  f.session.append('step/end', { turn: 1, step: 1 });
  const recoveries = [];
  f.root.on('compaction/summary-error', payload => {
    recoveries.push({ code: payload.error.code, offloadImages: payload.error.failure?.offloadImages });
    return true;
  });
  const result = await f.local.compaction.compactRegion(u.seq, a.seq, f.agent, AbortSignal.timeout(3000));
  assert.ok(result.compactionId);
  assert.deepEqual(recoveries, [{ code: 'IMAGE_OFFLOAD_REQUIRED', offloadImages: 2 }]);
  assert.equal(f.calls.length, 2);
});
