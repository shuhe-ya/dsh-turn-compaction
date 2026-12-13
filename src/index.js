import { z } from 'zod';
import { toolPairingBalancedBefore, toolPairingBalancedAfter } from '@deepseek-ai/dsh-compaction';
import { Config } from './config.js';
import { resolveRules } from './policy.js';
import { counterDefinition } from './counter.js';
import { CompactionCoordinator } from './compactor.js';
import { createPreStepGuard } from './gate.js';

export { Config };
export const name = 'turn-compaction';
export const inject = ['sessionProjections', 'compaction'];

/** The bundle isolates the backend; no Host model connection or native policy is changed. */
export async function apply(ctx, config = {}) {
  const rules = resolveRules(config);
  // The safe default has no event hook, projection drive, history read or model call.
  if (!rules.some(rule => rule.enabled)) return;
  const projection = await ctx.sessionProjections.register(counterDefinition(z));
  const readState = session => projection.stateOf(session);
  const coordinator = new CompactionCoordinator({
    service: ctx.compaction,
    readState,
    balance: { before: toolPairingBalancedBefore, after: toolPairingBalancedAfter },
    log: message => ctx.logger.info(message),
  });
  const guard = createPreStepGuard({ rules, readState, coordinator });

  ctx.effect(function* () {
    // LIFO: remove the listener before aborting and draining owned work.
    yield async () => {
      guard.close();
      await coordinator.dispose();
      await guard.drain();
    };
    yield ctx.on('agent/pre-step', guard.handler, { prepend: true });
  });
  // The projection registration is fiber-owned and outlives the drain above.
}
