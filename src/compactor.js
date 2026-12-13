import { assertSurfaceMatches, selectRange } from './range.js';

export class TurnCompactionError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'TurnCompactionError';
    this.code = code;
  }
}

/** Own only this plugin's work; native compaction events own the durable lock. */
export class CompactionCoordinator {
  constructor({ service, readState, balance, log = () => {} }) {
    this.service = service;
    this.readState = readState;
    this.balance = balance;
    this.log = log;
    this.pending = new WeakMap();
    this.active = new Set();
    this.closed = false;
  }

  async ensure(agent, rule, signal) {
    signal.throwIfAborted();
    if (this.closed) throw this.closedError();
    const session = agent.session;
    const existing = this.pending.get(session);
    if (existing) {
      // A shared summary may retry indefinitely. Stop only this caller's wait,
      // leaving the issuing caller in control of the transaction.
      const canceled = Promise.withResolvers();
      const onAbort = () => canceled.reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        await Promise.race([existing.promise, canceled.promise]);
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
      signal.throwIfAborted();
      if (this.closed) throw this.closedError();
      const current = this.readState(session);
      if (current.activeCompaction !== '' || current.unsafePartialCompaction
        || current.count >= rule.triggerTurns) {
        throw new TurnCompactionError('TURN_COMPACTION_STILL_REQUIRED', '轮次压缩：并行压缩后仍未达到安全状态，已暂停请求');
      }
      return { kind: 'shared', after: current.count };
    }

    const abort = new AbortController();
    const combined = AbortSignal.any([signal, abort.signal]);
    const job = { abort, promise: undefined };
    // Defer execution until the map is installed, including reentrant consumers.
    job.promise = Promise.resolve().then(() => this.run(agent, rule, combined));
    this.pending.set(session, job);
    this.active.add(job);
    const retire = () => {
      this.active.delete(job);
      if (this.pending.get(session) === job) this.pending.delete(session);
    };
    void job.promise.then(retire, retire);
    return job.promise;
  }

  async run(agent, rule, signal) {
    signal.throwIfAborted();
    const session = agent.session;
    const before = this.readState(session);
    if (before.activeCompaction !== '') {
      throw new TurnCompactionError('TURN_COMPACTION_BUSY', '轮次压缩：会话已有未结束的压缩，已暂停请求');
    }
    if (before.count < rule.triggerTurns && !before.unsafePartialCompaction) return { kind: 'unchanged' };
    const range = selectRange(session, before, rule.retainTurns, this.balance);
    if (range === null) {
      if (before.unsafePartialCompaction) {
        throw new TurnCompactionError('TURN_COMPACTION_REPAIR_REQUIRED',
          '历史已经替换，但压缩事务未完整成功，仍暂停请求；请核对压缩记录，临时调小 retainTurns 后继续，或手动关闭该规则／新开会话。Compaction repair requires an explicit user choice.');
      }
      throw new TurnCompactionError('TURN_COMPACTION_NO_RANGE', '轮次压缩：没有可安全压缩的历史区间，已暂停下一次模型请求');
    }

    let result;
    try {
      result = await this.service.compactRegion(range.start, range.end, agent, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof TurnCompactionError && error.code === 'TURN_COMPACTION_LIMIT_100') throw error;
      throw new TurnCompactionError('TURN_COMPACTION_FAILED', '轮次自动压缩失败，已暂停下一次模型请求；请检查 DSH 的压缩错误记录', { cause: error });
    }
    signal.throwIfAborted();
    const after = this.readState(session);
    assertSurfaceMatches(session, after);
    if (!result || typeof result.compactionId !== 'string'
      || after.lastCompactionId !== result.compactionId || !after.lastCompactionSucceeded
      || after.activeCompaction !== '' || after.unsafePartialCompaction) {
      throw new TurnCompactionError('TURN_COMPACTION_INCOMPLETE', '轮次压缩未确认完整成功，已暂停下一次模型请求');
    }
    if (after.count >= before.count || after.count >= rule.triggerTurns) {
      throw new TurnCompactionError('TURN_COMPACTION_NO_PROGRESS', '轮次压缩后回复数未有效降低到阈值以下，已暂停请求');
    }
    this.log(`轮次压缩完成：${before.count} → ${after.count} 次有效模型回复`);
    return { kind: 'compacted', before: before.count, after: after.count, result };
  }

  closedError() {
    return new TurnCompactionError('TURN_COMPACTION_UNLOADED', '轮次压缩插件已禁用或卸载，本次压缩已停止');
  }

  async dispose() {
    this.closed = true;
    const jobs = [...this.active];
    for (const job of jobs) job.abort.abort(this.closedError());
    await Promise.allSettled(jobs.map(job => job.promise));
  }
}
