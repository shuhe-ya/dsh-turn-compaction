import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRules, matchRule } from '../src/policy.js';

const selection = { provider: 'relay', model: 'model-a' };

test('默认配置为空，未知线路不启用', () => {
  assert.deepEqual(resolveRules(), []);
  assert.equal(matchRule(resolveRules(), selection), null);
});

test('添加规则但不主动 enabled，仍然关闭', () => {
  const rules = resolveRules({ rules: [{ provider: 'relay' }] });
  assert.deepEqual(rules[0], { provider: 'relay', model: '*', enabled: false, triggerTurns: 90, retainTurns: 6 });
  assert.equal(matchRule(rules, selection), null);
});

test('同名模型走不同线路时规则不会串用', () => {
  const rules = resolveRules({ rules: [{ provider: 'relay', model: 'model-a', enabled: true }] });
  assert.equal(matchRule(rules, selection), rules[0]);
  assert.equal(matchRule(rules, { provider: 'unlimited-relay', model: 'model-a' }), null);
  assert.equal(matchRule(rules, { provider: 'relay', model: 'model-b' }), null);
});

test('整模型通配可启用，精确关闭例外优先', () => {
  const rules = resolveRules({ rules: [
    { provider: 'relay', model: '*', enabled: true },
    { provider: 'relay', model: 'model-a', enabled: false },
  ] });
  assert.equal(matchRule(rules, selection), null);
  assert.equal(matchRule(rules, { provider: 'relay', model: 'model-b' }), rules[0]);
});

test('精确开启可覆盖同线路关闭的通配规则', () => {
  const rules = resolveRules({ rules: [
    { provider: 'relay', model: '*', enabled: false },
    { provider: 'relay', model: 'model-a', enabled: true, triggerTurns: 80, retainTurns: 4 },
  ] });
  assert.equal(matchRule(rules, selection), rules[1]);
});

test('拒绝重复规则、误拼字段和自动探测开关', () => {
  assert.throws(() => resolveRules({ autoDetect: true }), /未知配置字段/);
  assert.throws(() => resolveRules({ rules: [{ provider: 'relay', turnLimit: 100 }] }), /未知配置字段/);
  assert.throws(() => resolveRules({ rules: [{ provider: 'relay' }, { provider: 'relay' }] }), /重复/);
});

test('只允许精确线路和整模型通配，不接受部分通配或控制字符', () => {
  for (const provider of ['', '*', 'relay\n']) {
    assert.throws(() => resolveRules({ rules: [{ provider }] }));
  }
  assert.throws(() => resolveRules({ rules: [{ provider: 'relay', model: 'gpt-*' }] }), /整个/);
  assert.throws(() => resolveRules({ rules: [{ provider: 'relay', model: '' }] }), /非空/);
});

test('阈值和保留数为安全整数，并保持保留数小于阈值', () => {
  for (const triggerTurns of [0, 1, 2.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => resolveRules({ rules: [{ provider: 'relay', triggerTurns, retainTurns: 0 }] }));
  }
  for (const retainTurns of [-1, 90, 1.5, Infinity]) {
    assert.throws(() => resolveRules({ rules: [{ provider: 'relay', retainTurns }] }));
  }
  assert.equal(resolveRules({ rules: [{ provider: 'relay', triggerTurns: 2, retainTurns: 0 }] })[0].retainTurns, 0);
  assert.throws(() => resolveRules({ rules: [{ provider: 'relay', enabled: 'true' }] }));
});

test('规则快照与调用者数据分离，不匹配不完整的模型选择', () => {
  const input = { rules: [{ provider: ' relay ', model: ' model-a ', enabled: true }] };
  const rules = resolveRules(input);
  input.rules[0].enabled = false;
  assert.equal(rules[0].provider, 'relay');
  assert.equal(rules[0].enabled, true);
  assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules[0]));
  assert.equal(matchRule(rules, undefined), null);
  assert.equal(matchRule(rules, { provider: 'relay' }), null);
});
