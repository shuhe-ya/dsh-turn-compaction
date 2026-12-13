import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { entryParser } from './native-fixtures.js';
import { resolveRules } from '../src/policy.js';

const options = { skip: !process.env.DSH_INSTALL_DIR, timeout: 10000 };
async function setup() {
  const include = await import('@deepseek-ai/cordis-plugin-include');
  const plugin = await import('../src/index.js');
  const parse = entryParser(include);
  function applyPatches(...args) {
    const result = include.applyEntryPatches(...args);
    return Array.isArray(result) ? result : result.data;
  }
  const original = [
    { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic', disabled: true, config: { auto: true } },
    { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact', disabled: true, config: {} },
  ];
  const warnings = [];
  const patch = parse(fs.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'));
  const base = applyPatches(original, patch, message => warnings.push(message));
  assert.deepEqual(warnings, []);
  return { applyPatches, plugin, original, base };
}

test('包补丁新增空规则与独立页面接口，原有压缩条目不变', options, async () => {
  const f = await setup();
  assert.deepEqual(f.base.slice(0, 2), f.original);
  const group = f.base.find(row => row.id === 'turn-compaction-group');
  assert.deepEqual(group.isolate, { compaction: true });
  const name = group.config[0].name;
  assert.equal(name, '@local/dsh-turn-compaction/backend');
  const { default: Backend } = await import(name);
  const { BasicCompactionEngine } = await import('@deepseek-ai/dsh-compaction-basic');
  assert.ok(Backend.prototype instanceof BasicCompactionEngine);
  assert.equal(Backend.prototype.compactRegion, BasicCompactionEngine.prototype.compactRegion);
  assert.notEqual(Backend.prototype.summarize, BasicCompactionEngine.prototype.summarize);
  assert.deepEqual(group.config[0].config, { auto: false, maxTokens: 8192 });
  assert.deepEqual(resolveRules(f.plugin.Config(group.config[1].config)), []);
  assert.equal(f.base.find(row => row.id === 'turn-compaction-settings').name, '@local/dsh-turn-compaction/route-settings');

  const warnings = [];
  const effective = f.applyPatches(f.base, [{
    id: 'turn-compaction', name: '@local/dsh-turn-compaction',
    config: { rules: [{ provider: 'offline-relay', model: '*', enabled: true, triggerTurns: 90, retainTurns: 6 }] },
  }], message => warnings.push(message));
  assert.deepEqual(warnings, []);
  assert.deepEqual(effective.slice(0, 2), f.original);
  const changed = effective.find(row => row.id === 'turn-compaction-group');
  assert.deepEqual(changed.config[0], group.config[0]);
  assert.equal(resolveRules(f.plugin.Config(changed.config[1].config))[0].enabled, true);
});

test('原生覆盖项 name 不匹配时拒绝修改，安装默认规则仍为空', options, async () => {
  const f = await setup();
  const warnings = [];
  const result = f.applyPatches(f.base, [{
    id: 'turn-compaction', name: '@local/not-this-plugin', config: { rules: [{ provider: 'offline-relay', enabled: true }] },
  }], message => warnings.push(message));
  assert.equal(warnings.length, 1);
  assert.deepEqual(result, f.base);
  assert.deepEqual(result.find(row => row.id === 'turn-compaction-group').config[1].config, { rules: [] });
});
