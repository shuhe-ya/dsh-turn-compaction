import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRules } from '../src/policy.js';
import { createPreStepGuard } from '../src/gate.js';
import { mockHistory, defaultRule, payloadFor, nextDecision } from './fixtures.js';

const rulesFor = overrides => resolveRules({ rules: [{ ...defaultRule, ...overrides }] });
const guardFor = (history, rules) => createPreStepGuard({ rules, readState: history.readState, coordinator: history.coordinator });

test('自定义80次：第79次不压缩，第80次在下一请求前压缩至近期6次', async () => {
  const rules = rulesFor({ triggerTurns: 80 });
  const short = mockHistory(79), shortDecision = nextDecision();
  assert.equal(await guardFor(short, rules).handler(payloadFor(short), async () => shortDecision), shortDecision);
  assert.equal(short.calls, 0); assert.equal(short.readState().count, 79);
  const full = mockHistory(80);
  const decision = { kind: 'enter', messages: [], extra: 'keep' };
  const result = await guardFor(full, rules).handler(payloadFor(full), async () => decision);
  assert.equal(result.kind, 'enter'); assert.equal(result.extra, 'keep');
  assert.equal(result.startsRequestSeries, true);
  assert.equal(full.calls, 1); assert.equal(full.readState().count, 6);
});

test('80与90的渠道阈值独立匹配，不把80次用于另一渠道', async () => {
  const rules = resolveRules({ rules: [
    { ...defaultRule, provider: 'route-80', triggerTurns: 80 },
    { ...defaultRule, provider: 'route-90', triggerTurns: 90 },
  ] });
  for (const [provider, count, expectedCalls] of [['route-80', 80, 1], ['route-90', 80, 0], ['route-90', 90, 1]]) {
    const history = mockHistory(count);
    const payload = { ...payloadFor(history), modelSelection: { provider, model: 'model-test' } };
    await guardFor(history, rules).handler(payload, async () => nextDecision());
    assert.equal(history.calls, expectedCalls, `${provider} with ${count} replies`);
    assert.equal(history.readState().count, expectedCalls ? 6 : count);
  }
});

test('保存80但关闭规则时不触发，重新开启同一80规则恢复阈值行为', async () => {
  const off = rulesFor({ triggerTurns: 80, enabled: false });
  const history = mockHistory(80);
  const decision = nextDecision();
  assert.equal(await guardFor(history, off).handler(payloadFor(history), async () => decision), decision);
  assert.equal(history.calls, 0); assert.equal(history.readState().count, 80);
  const on = rulesFor({ triggerTurns: off[0].triggerTurns, enabled: true });
  await guardFor(history, on).handler(payloadFor(history), async () => nextDecision());
  assert.equal(on[0].triggerTurns, 80); assert.equal(history.calls, 1); assert.equal(history.readState().count, 6);
});
