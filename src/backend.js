import { setTimeout as wait } from 'node:timers/promises';
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic';
import { TurnCompactionError } from './compactor.js';
import { isHundredTurnLimit, retryDelay } from './summary-retry.js';

/** Mounted only in this bundle's isolated compaction group. */
export default class TurnCompactionBackend extends BasicCompactionEngine {
  constructor(ctx, config) {
    super(ctx, { ...config, auto: false });
    const lifetime = new AbortController();
    this.lifetime = lifetime.signal;
    ctx.effect(() => () => lifetime.abort());
  }

  async summarize(input, agent, signal) {
    const active = signal ? AbortSignal.any([signal, this.lifetime]) : this.lifetime;
    const llm = this.ctx.llm;
    let policy, failure;
    // Let the installed engine choose the actual route (different across DSH
    // versions). This call-local view observes just its own summary stream.
    // No shared service mutation, global listener or replay of partial chunks.
    const ctx = this.ctx.extend({ llm: {
      async *stream(options) {
        active.throwIfAborted();
        try {
          policy = llm.providerRetryPolicy(options.provider);
        } catch (error) {
          if (error?.code !== 'NO_ADAPTER') throw error;
          policy = undefined; // Middleware may still serve an unregistered route.
        }
        let finish;
        for await (const chunk of llm.stream(options)) {
          if (chunk.type === 'finish') finish = chunk.reason;
          yield chunk;
        }
        if (finish?.kind === 'error' || finish?.kind === 'aborted') failure = finish.failure;
      },
    } });
    const scope = Object.create(this, { ctx: { value: ctx } });
    for (let retries = 0; ; retries++) {
      active.throwIfAborted();
      failure = undefined;
      try {
        const result = await super.summarize.call(scope, input, agent, active);
        active.throwIfAborted();
        return result;
      } catch (error) {
        active.throwIfAborted();
        // Only a normalized terminal request failure is eligible. Local
        // validation, middleware, shrink checks and commits keep native behavior.
        if (!failure) throw error;
        if (isHundredTurnLimit(failure.message, failure.code)) {
          throw new TurnCompactionError('TURN_COMPACTION_LIMIT_100',
            '轮次自动压缩失败，上游已达到 100 轮对话限制。已停止重试并暂停本轮，请检查上游限制或新建会话。', { cause: error });
        }
        const delay = retryDelay(policy, failure, retries);
        if (delay === undefined) throw error;
        this.ctx.logger.info(`轮次压缩摘要请求失败，${Math.round(delay)} 毫秒后第 ${retries + 1} 次重试`);
        await wait(delay, undefined, { signal: active });
      }
    }
  }
}
