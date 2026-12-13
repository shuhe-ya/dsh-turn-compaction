import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, SETTINGS_PATH, MAX_BODY_BYTES } from '../src/settings.js';

const valid = { provider: 'offline-relay', model: '*', enabled: true, triggerTurns: 90, retainTurns: 6 };
const headers = { host: 'localhost:3080', 'content-type': 'application/json', 'x-turn-compaction-request': '1' };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(options = {}) {
  const target = { options: { id: 'turn-compaction', name: '@local/dsh-turn-compaction', config: { rules: [], preserved: { value: 'keep' } } }, fiber: { state: 2 } };
  const other = { options: { id: 'unrelated', name: 'other-plugin', config: { keep: true } }, fiber: { state: 2 } };
  const rows = [other, target];
  let registered;
  let route;
  let disposed = 0;
  let checks = 0;
  let calls = 0;
  let providerCalls = 0;
  let directoryCalls = 0;
  let describeCalls = 0;
  const providers = structuredClone(options.providers ?? [{ id: 'offline-relay', name: 'Offline route', credential: 'never-return' }]);
  // These fixtures represent explicitly user-added channels, not mere live registrations.
  const directory = structuredClone(options.directory ?? providers.map(({ id, name }) => ({
    provider: id, displayName: name, settingsNs: 'services', settingsPath: ['profiles', id], declared: true,
  })));
  const views = structuredClone(options.views ?? []);
  let queue = Promise.resolve();
  const cleanup = [];
  const editor = {
    entries: () => rows,
    edit(entry, change) {
      assert.equal(entry, target, 'must only edit target entry');
      calls++;
      const work = queue.then(async () => {
        await options.beforeEdit?.(target);
        if (options.editError) throw options.editError;
        const candidate = change(structuredClone(target.options.config), { rules: [] });
        if (options.reconcile) await options.reconcile();
        target.options.config = candidate;
      });
      queue = work.catch(() => {});
      return work;
    },
  };
  const forbidden = () => { throw new Error('Forbidden network/model/credential operation'); };
  const ctx = {
    connection: {
      requestRejection(request) {
        checks++;
        return options.rejection ?? (request.headers.get('sec-fetch-site') === 'cross-site' ? 403 : undefined);
      },
      fetch: {
        register(value) {
          assert.equal(registered, undefined);
          registered = route = value;
          return async () => { disposed++; registered = undefined; };
        },
      },
    },
    llm: {
      listProviders() { providerCalls++; return structuredClone(providers); },
      listConfigurableProviders() { directoryCalls++; return structuredClone(directory); },
      stream: forbidden, listModels: forbidden, discoverModels: forbidden,
      registerAdapter: forbidden,
    },
    get(key) {
      if (key === 'configEditor') return options.noEditor ? undefined : editor;
      if (key === 'loader') return { entries: () => rows };
      if (key === 'settings') return options.noSettings ? undefined : {
        describe(options) {
          assert.deepEqual(options, { redactSecrets: true });
          describeCalls++;
          return structuredClone(views);
        },
        update: forbidden, replace: forbidden, mutate: forbidden,
      };
      throw new Error(`Unexpected service ${key}`);
    },
    effect(callback) { cleanup.push(callback()); },
  };
  Object.defineProperty(ctx, 'credentials', { get: forbidden });
  apply(ctx);
  const fetch = (method = 'GET', body, extra = {}) => route.fetch(new Request(`http://dsh.internal${SETTINGS_PATH}`, {
    method, headers: { ...headers, ...extra }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  }));
  return { target, other, rows, editor, fetch, providers, directory, views, get route() { return route; },
    get calls() { return calls; }, get providerCalls() { return providerCalls; }, get checks() { return checks; },
    get directoryCalls() { return directoryCalls; }, get describeCalls() { return describeCalls; },
    get registered() { return registered; }, get disposed() { return disposed; },
    close: async () => { for (const fn of cleanup.toReversed()) await fn(); },
  };
}
async function snapshot(f) {
  const response = await f.fetch();
  assert.equal(response.status, 200);
  return response.json();
}
async function failure(response, status, code) {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(await response.clone().json()).sort(), ['code', 'message']);
  if (code) assert.equal((await response.json()).code, code);
}

test('GET仅返回规则、修订、可编辑状态和provider id/name/enabled/triggerTurns，不调用模型或凭据接口', async t => {
  const f = fixture(); t.after(f.close);
  assert.equal(f.route.path, SETTINGS_PATH);
  assert.deepEqual(f.route.methods, ['GET', 'POST']);
  assert.equal(f.route.requestBody, 'buffered');
  const response = await f.fetch();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const value = await response.json();
  assert.deepEqual(Object.keys(value).sort(), ['active', 'editable', 'providers', 'revision', 'rules']);
  assert.deepEqual(value.providers, [{ id: 'offline-relay', name: 'Offline route', enabled: false, triggerTurns: 90 }]);
  assert.deepEqual(value.rules, []);
  assert.match(value.revision, /^[a-f0-9]{64}$/);
  assert.equal(value.editable, true); assert.equal(value.active, true);
  assert.equal(f.calls, 0); assert.equal(f.checks, 1); assert.equal(f.providerCalls, 1);
  assert.equal(f.directoryCalls, 1); assert.equal(f.describeCalls, 1);
});

test('只列已配置路径与用户声明渠道，不因运行中注册列出未添加供应商', async t => {
  const f = fixture({
    providers: [{ id: 'live-only', name: 'Live only' }, { id: 'configured', name: 'Adapter fallback' }],
    directory: [
      { provider: 'configured', displayName: 'Configured channel', settingsNs: 'services', settingsPath: ['profiles', 'configured'] },
      { provider: 'dormant', displayName: 'Dormant channel', settingsNs: 'services', settingsPath: ['profiles', 'dormant'] },
      { provider: 'declared', displayName: 'Declared channel', settingsNs: 'missing', settingsPath: ['profiles', 'declared'], declared: true },
      { provider: 'catalog-only', displayName: 'Not added', settingsNs: 'services', settingsPath: ['profiles', 'catalog-only'] },
      { provider: 'wrong-namespace', displayName: 'Not in this namespace', settingsNs: 'missing', settingsPath: ['profiles', 'dormant'] },
      { provider: 'prototype-name', displayName: 'Not an own key', settingsNs: 'services', settingsPath: ['profiles', 'toString'] },
    ],
    views: [{ ns: 'services', value: { profiles: { configured: { baseURL: 'https://private-fixture.invalid', apiKey: 'synthetic-never-export' }, dormant: {} } }, secrets: [{ path: ['profiles', 'configured', 'apiKey'], set: true }] }],
  }); t.after(f.close);
  f.target.options.config.rules = [{ ...valid, provider: 'configured', enabled: false }, { ...valid, provider: 'dormant', model: 'exact-model' }];
  const views = structuredClone(f.views), directory = structuredClone(f.directory);
  const value = await snapshot(f);
  assert.deepEqual(value.providers, [
    { id: 'configured', name: 'Configured channel', enabled: false, triggerTurns: 90 },
    { id: 'dormant', name: 'Dormant channel', enabled: true, triggerTurns: 90 },
    { id: 'declared', name: 'Declared channel', enabled: false, triggerTurns: 90 },
  ]);
  assert.doesNotMatch(JSON.stringify(value), /private-fixture|synthetic-never-export|apiKey|settingsNs|settingsPath|secrets|catalog-only/);
  assert.deepEqual(f.views, views); assert.deepEqual(f.directory, directory);
  assert.equal(f.calls, 0);
  const response = await f.fetch('POST', { provider: 'dormant', enabled: false, revision: value.revision });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).rules, [{ ...valid, provider: 'configured', enabled: false }, { ...valid, provider: 'dormant', enabled: false }]);
});

test('没有settings服务仅列declared渠道，无目录live注册不猜已添加，重新读取反映新声明', async t => {
  const f = fixture({ noSettings: true, directory: [
    { provider: 'declared', displayName: 'Declared', settingsNs: 'none', settingsPath: ['profiles', 'declared'], declared: true },
    { provider: 'catalog', displayName: 'Catalog', settingsNs: 'none', settingsPath: ['profiles', 'catalog'] },
  ] }); t.after(f.close);
  assert.deepEqual((await snapshot(f)).providers, [{ id: 'declared', name: 'Declared', enabled: false, triggerTurns: 90 }]);
  f.providers.push({ id: 'newly-added', name: 'New route' });
  assert.deepEqual((await snapshot(f)).providers.map(provider => provider.id), ['declared']);
  f.directory.push({ provider: 'newly-added', displayName: 'New route', settingsNs: 'none', settingsPath: ['profiles', 'newly-added'], declared: true });
  assert.deepEqual((await snapshot(f)).providers.map(provider => provider.id), ['declared', 'newly-added']);
  assert.equal(f.describeCalls, 0); assert.equal(f.calls, 0);
});

test('whole-section空值和继承默认不视为添加，显式非默认设置或secret-set才显示', async t => {
  const defaults = { baseURL: 'https://default.fixture.invalid', apiKeyEnv: 'DEFAULT_KEY', models: [] };
  const directory = ['empty', 'defaults', 'explicit-defaults', 'custom', 'secret', 'unregistered'].map(provider => ({
    provider, displayName: provider, settingsNs: provider, settingsPath: [],
  }));
  const f = fixture({
    providers: directory.map(({ provider }) => ({ id: provider, name: provider })), directory,
    views: [
      { ns: 'empty', value: {}, base: {}, user: {}, secrets: [{ path: ['apiKey'], set: false }] },
      { ns: 'defaults', value: defaults, base: defaults, user: {} },
      { ns: 'explicit-defaults', value: defaults, base: defaults, user: { baseURL: defaults.baseURL, models: [] } },
      { ns: 'custom', value: { ...defaults, baseURL: 'https://configured.fixture.invalid' }, base: defaults, user: { baseURL: 'https://configured.fixture.invalid' } },
      { ns: 'secret', value: defaults, base: defaults, user: {}, secrets: [{ path: ['apiKey'], set: true }] },
    ],
  }); t.after(f.close);
  const value = await snapshot(f);
  assert.deepEqual(value.providers, [{ id: 'custom', name: 'custom', enabled: false, triggerTurns: 90 }, { id: 'secret', name: 'secret', enabled: false, triggerTurns: 90 }]);
  assert.doesNotMatch(JSON.stringify(value), /fixture.invalid|apiKey|DEFAULT_KEY|secrets/);
  assert.equal(f.calls, 0);
});

test('非空目录路径仅接受真实profile对象，不把null、标量或原型键当作已添加', async t => {
  const entries = ['added', 'null', 'scalar', 'missing', 'toString'].map(provider => ({
    provider, displayName: provider, settingsNs: 'services', settingsPath: ['profiles', provider],
  }));
  const f = fixture({ providers: entries.map(({ provider }) => ({ id: provider, name: provider })), directory: entries,
    views: [{ ns: 'services', value: { profiles: { added: {}, null: null, scalar: 'not-a-profile' } }, base: {}, user: {} }],
  }); t.after(f.close);
  assert.deepEqual((await snapshot(f)).providers, [{ id: 'added', name: 'added', enabled: false, triggerTurns: 90 }]);
});

test('无目录旧设置可改次数或关闭但不能重新开启，GET不自动迁移', async t => {
  const legacy = { ...valid, provider: 'legacy', model: 'old-model', triggerTurns: 70, retainTurns: 4 };
  const disabled = { ...valid, provider: 'disabled-legacy', enabled: false };
  const f = fixture({ providers: [{ id: 'legacy', name: 'Old route' }, { id: 'bare-live', name: 'Not added' }], directory: [], noSettings: true }); t.after(f.close);
  f.target.options.config.rules = [legacy, disabled];
  const before = await snapshot(f);
  assert.deepEqual(before.providers, [{ id: 'legacy', name: 'Old route', enabled: true, triggerTurns: 70 }, { id: 'disabled-legacy', name: 'disabled-legacy', enabled: false, triggerTurns: 90 }]);
  assert.deepEqual(f.target.options.config.rules, [legacy, disabled]);
  await failure(await f.fetch('POST', { provider: 'legacy', enabled: true, revision: before.revision }), 400);
  const edited = await f.fetch('POST', { provider: 'legacy', triggerTurns: 80, revision: before.revision });
  assert.equal(edited.status, 200);
  const changed = await edited.json();
  assert.deepEqual(changed.rules, [disabled, { ...legacy, model: '*', triggerTurns: 80 }]);
  const response = await f.fetch('POST', { provider: 'legacy', enabled: false, revision: changed.revision });
  assert.equal(response.status, 200);
  const after = await response.json();
  assert.deepEqual(after.rules, [disabled, { ...legacy, model: '*', triggerTurns: 80, enabled: false }]);
  assert.equal(after.providers.find(provider => provider.id === 'legacy').triggerTurns, 80);
  assert.equal(after.providers.some(provider => provider.enabled), false);
  await failure(await f.fetch('POST', { provider: 'legacy', enabled: true, revision: after.revision }), 400);
  assert.deepEqual(f.target.options.config.rules, after.rules);
});

test('目录默认供应商有旧启用规则时仍可关闭，但不会把整个内置目录加入列表', async t => {
  const legacy = { ...valid, provider: 'built-in' };
  const f = fixture({ providers: [{ id: 'built-in', name: 'Live default' }], directory: [
    { provider: 'built-in', displayName: 'Built-in', settingsNs: 'builtin', settingsPath: [] },
    { provider: 'not-added', displayName: 'Not added', settingsNs: 'other', settingsPath: [] },
  ], views: [{ ns: 'builtin', value: { apiKeyEnv: 'DEFAULT_KEY' }, base: { apiKeyEnv: 'DEFAULT_KEY' }, user: {} }, { ns: 'other', value: {}, base: {}, user: {} }] }); t.after(f.close);
  f.target.options.config.rules = [legacy];
  const before = await snapshot(f);
  assert.deepEqual(before.providers, [{ id: 'built-in', name: 'Built-in', enabled: true, triggerTurns: 90 }]);
  const response = await f.fetch('POST', { provider: 'built-in', enabled: false, revision: before.revision });
  assert.equal(response.status, 200); assert.deepEqual((await response.json()).providers, [{ id: 'built-in', name: 'Built-in', enabled: false, triggerTurns: 90 }]);
});

test('渠道开启沿用wildcard次数并规范化旧精确规则，关闭保留设置且同名渠道互不影响', async t => {
  const f = fixture({ providers: [{ id: 'offline-relay', name: 'Same name' }, { id: 'other-relay', name: 'Same name' }] }); t.after(f.close);
  const keep = { ...valid, provider: 'other-relay', model: 'kept-exact', triggerTurns: 77, retainTurns: 3 };
  f.target.options.config.rules = [
    { ...valid, triggerTurns: 80 },
    { ...valid, model: 'disabled-exception', enabled: false },
    { ...valid, model: 'enabled-exact', triggerTurns: 70, retainTurns: 2 }, keep,
  ];
  const before = await snapshot(f), other = structuredClone(f.other);
  assert.deepEqual(before.providers.map(provider => provider.enabled), [true, true]);
  const enabledResponse = await f.fetch('POST', { provider: 'offline-relay', enabled: true, revision: before.revision });
  assert.equal(enabledResponse.status, 200);
  const enabled = await enabledResponse.json();
  assert.deepEqual(enabled.rules, [keep, { ...valid, triggerTurns: 80 }]);
  assert.deepEqual(before.providers.map(provider => provider.triggerTurns), [80, 77]);
  assert.notEqual(enabled.revision, before.revision);
  const disabledResponse = await f.fetch('POST', { provider: 'offline-relay', enabled: false, revision: enabled.revision });
  assert.equal(disabledResponse.status, 200);
  const disabled = await disabledResponse.json();
  assert.deepEqual(disabled.rules, [keep, { ...valid, enabled: false, triggerTurns: 80 }]);
  assert.deepEqual(disabled.providers, [
    { id: 'offline-relay', name: 'Same name', enabled: false, triggerTurns: 80 },
    { id: 'other-relay', name: 'Same name', enabled: true, triggerTurns: 77 },
  ]);
  assert.deepEqual(f.target.options.config.preserved, { value: 'keep' });
  assert.deepEqual(f.other, other);
  assert.deepEqual(await snapshot(f), disabled);
});

test('直接关闭只有旧精确模型规则的渠道会移除所有例外而不残留启用规则', async t => {
  const f = fixture(); t.after(f.close);
  const keep = { ...valid, provider: 'preserved-other-channel', enabled: false };
  f.target.options.config.rules = [
    { ...valid, model: 'exact-a' }, { ...valid, model: 'exact-b', enabled: false }, keep,
  ];
  const before = await snapshot(f);
  assert.equal(before.providers[0].enabled, true);
  const response = await f.fetch('POST', { provider: 'offline-relay', enabled: false, revision: before.revision });
  assert.equal(response.status, 200);
  const after = await response.json();
  assert.deepEqual(after.rules, [keep, { ...valid, enabled: false }]); assert.equal(after.providers[0].enabled, false);
});

test('未知、未添加和保存锁内已移除的渠道均拒绝开关且不写入', async t => {
  for (const mode of ['unknown', 'catalog', 'removed']) {
    let f;
    f = fixture({
      directory: [
        ...mode === 'removed' ? [{ provider: 'offline-relay', displayName: 'Offline route', settingsNs: 'none', settingsPath: ['profiles', 'offline-relay'], declared: true }] : [],
        { provider: 'catalog', displayName: 'Catalog', settingsNs: 'none', settingsPath: ['profiles', 'catalog'] },
      ],
      beforeEdit: mode === 'removed' ? () => { f.providers.length = 0; f.directory.length = 0; } : undefined,
    }); t.after(f.close);
    const before = await snapshot(f), config = structuredClone(f.target.options.config);
    const provider = mode === 'removed' ? 'offline-relay' : mode;
    await failure(await f.fetch('POST', { provider, enabled: true, revision: before.revision }), 400, 'invalid-request');
    assert.deepEqual(f.target.options.config, config);
    assert.equal(f.calls, 1, 'directory membership is rechecked inside the editor callback');
  }
});

test('渠道开关严格校验完整请求，不接受混用rules、假布尔、非精确ID或多余字段', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  const good = { provider: 'offline-relay', enabled: true, revision };
  const payloads = [
    { ...good, rules: [] }, { ...good, extra: true }, { ...good, enabled: 'true' }, { ...good, enabled: 1 },
    { provider: 'offline-relay', revision }, { enabled: true, revision }, { provider: 'offline-relay', enabled: true },
    ...['', ' offline-relay', 'offline-relay ', '*', 'route\u0000'].map(provider => ({ ...good, provider })),
    { ...good, provider: null }, { ...good, revision: 1 },
  ];
  for (const body of payloads) await failure(await f.fetch('POST', body), 400, 'invalid-request');
  assert.equal(f.calls, 0); assert.deepEqual(f.target.options.config.rules, []);
});

test('同版本渠道开关并发保存只应用一次，旧版本不覆盖其它请求', async t => {
  const f = fixture({ providers: [{ id: 'offline-relay', name: 'First' }, { id: 'second', name: 'Second' }] }); t.after(f.close);
  const { revision } = await snapshot(f);
  const responses = await Promise.all([
    f.fetch('POST', { provider: 'offline-relay', enabled: true, revision }),
    f.fetch('POST', { provider: 'second', enabled: true, revision }),
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  assert.deepEqual(f.target.options.config.rules, [valid]);
  const calls = f.calls;
  await failure(await f.fetch('POST', { provider: 'offline-relay', enabled: false, revision }), 409, 'revision-conflict');
  assert.equal(f.calls, calls); assert.deepEqual(f.target.options.config.rules, [valid]);
});

test('正常保存只修改指定原生行rules，保留其他配置并等待reconcile后返回快照', async t => {
  const entered = deferred(); const release = deferred();
  const f = fixture({ reconcile: async () => { entered.resolve(); await release.promise; } }); t.after(f.close);
  const before = await snapshot(f); const other = structuredClone(f.other);
  let settled = false;
  const request = f.fetch('POST', { revision: before.revision, rules: [valid] }).then(r => { settled = true; return r; });
  await entered.promise;
  assert.equal(settled, false);
  release.resolve();
  const response = await request;
  assert.equal(response.status, 200);
  const after = await response.json();
  assert.deepEqual(after.rules, [valid]); assert.notEqual(after.revision, before.revision);
  assert.deepEqual(f.target.options.config.preserved, { value: 'keep' });
  assert.deepEqual(f.other, other); assert.equal(f.calls, 1);
  assert.deepEqual(after, await snapshot(f));
});

test('旧revision立即409且不进入editor', async t => {
  const f = fixture(); t.after(f.close);
  await failure(await f.fetch('POST', { rules: [valid], revision: '0'.repeat(64) }), 409, 'revision-conflict');
  assert.equal(f.calls, 0); assert.deepEqual(f.target.options.config.rules, []);
});

test('editor锁内再次比较revision，捕获磁盘重载带来的并发修改', async t => {
  const f = fixture({ beforeEdit: target => { target.options.config = { ...target.options.config, preserved: { value: 'external edit' } }; } });
  t.after(f.close);
  const before = await snapshot(f);
  await failure(await f.fetch('POST', { revision: before.revision, rules: [valid] }), 409, 'revision-conflict');
  assert.deepEqual(f.target.options.config.rules, []);
  assert.deepEqual(f.target.options.config.preserved, { value: 'external edit' });
});

test('两个相同revision并发保存仅一个成功', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  const responses = await Promise.all([
    f.fetch('POST', { revision, rules: [valid] }),
    f.fetch('POST', { revision, rules: [{ ...valid, triggerTurns: 80 }] }),
  ]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual(f.target.options.config.rules, [valid]);
});

test('校验错误、未知字段及缺少字段均400且不写入', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  const payloads = [
    { revision, rules: [{ ...valid, triggerTurns: 1 }] },
    { revision, rules: [{ ...valid, retainTurns: 90 }] },
    { revision, rules: [{ ...valid, provider: '*' }] },
    { revision, rules: [{ ...valid, extra: true }] },
    { revision, rules: [valid, valid] },
    { revision, rules: [], extra: true }, { revision, rules: null }, { revision },
    { rules: [] }, { revision: 1, rules: [] }, [], null, '{',
  ];
  for (const body of payloads) await failure(await f.fetch('POST', body), 400, 'invalid-request');
  assert.equal(f.calls, 0); assert.deepEqual(f.target.options.config.rules, []);
});

test('保存默认值与精确规则例外均复用resolveRules且未知provider不触发网络探测', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  const response = await f.fetch('POST', { revision, rules: [{ provider: 'new-offline-provider' }, { ...valid, model: 'exact-model', enabled: false }] });
  assert.equal(response.status, 200);
  const value = await response.json();
  assert.deepEqual(value.rules[0], { ...valid, provider: 'new-offline-provider', enabled: false });
  assert.equal(value.rules[1].enabled, false);
});

test('编辑器失败只返回503安全错误，不返回路径或凭据', async t => {
  const f = fixture({ editError: new Error('secret-key /private/profile') }); t.after(f.close);
  const { revision } = await snapshot(f);
  const response = await f.fetch('POST', { revision, rules: [valid] });
  await failure(response.clone(), 503, 'settings-unavailable');
  assert.doesNotMatch(await response.text(), /secret-key|private\/profile/);
  assert.deepEqual(f.target.options.config.rules, []);
});

test('没有editor或插件inactive时GET不可编辑，保存503', async t => {
  for (const mode of ['missing-editor', 'disabled', 'failed', 'missing-target']) {
    const f = fixture({ noEditor: mode === 'missing-editor' }); t.after(f.close);
    if (mode === 'disabled') f.target.options.disabled = true;
    if (mode === 'failed') f.target.fiber.state = 3;
    if (mode === 'missing-target') f.rows.pop();
    const value = await snapshot(f);
    assert.equal(value.editable, false);
    assert.equal(value.active, mode === 'missing-editor');
    await failure(await f.fetch('POST', { rules: [], revision: value.revision ?? '0'.repeat(64) }), 503);
    assert.equal(f.calls, 0);
  }
});

test('id相同但name不符或id重复时不选择任何配置', async t => {
  for (const duplicate of [false, true]) {
    const f = fixture(); t.after(f.close);
    if (duplicate) f.rows.push(structuredClone(f.target));
    else f.target.options.name = '@local/not-ours';
    const value = await snapshot(f);
    assert.equal(value.editable, false); assert.equal(value.active, false);
    assert.equal(value.revision, null);
    await failure(await f.fetch('POST', { rules: [valid], revision: '0'.repeat(64) }), 503);
    assert.equal(f.calls, 0);
  }
});

test('缺少受保护的连接接口或模型目录时拒绝注册设置路由', () => {
  const fetch = { register() { assert.fail('must not register a route'); } };
  assert.throws(() => apply({ connection: { fetch } }), /owner-only/);
  assert.throws(() => apply({ connection: { fetch, requestRejection() {} }, llm: {} }), /provider directory/);
});

test('写入前检查原生鉴权、同源、JSON媒体类型和自定义头', async t => {
  for (const rejection of [401, 403]) {
    const f = fixture({ rejection }); t.after(f.close);
    await failure(await f.fetch(), rejection, 'request-rejected');
    await failure(await f.fetch('POST', {}), rejection, 'request-rejected');
    assert.equal(f.calls, 0); assert.equal(f.providerCalls, 0);
  }
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  for (const extra of [{ 'x-turn-compaction-request': '' }, { 'content-type': 'text/plain' }]) {
    await failure(await f.fetch('POST', { rules: [], revision }, extra), 400);
  }
  await failure(await f.fetch('POST', { rules: [], revision }, { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(f.calls, 0);
});

test('限制实际请求字节数与Content-Length，不依赖声明长度', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  const body = JSON.stringify({ revision, rules: [{ ...valid, model: 'x'.repeat(MAX_BODY_BYTES) }] });
  await failure(await f.fetch('POST', body), 400);
  await failure(await f.fetch('POST', { revision, rules: [] }, { 'content-length': String(MAX_BODY_BYTES + 1) }), 400);
  await failure(await f.fetch('POST', { revision, rules: [] }, { 'content-length': '-1' }), 400);
  assert.equal(f.calls, 0);
});

test('卸载注销路由并阻止尚未进入编辑回调的保存', async () => {
  const entered = deferred(); const release = deferred();
  const f = fixture({ beforeEdit: async () => { entered.resolve(); await release.promise; } });
  const { revision } = await snapshot(f);
  const pending = f.fetch('POST', { revision, rules: [valid] });
  await entered.promise;
  const closing = f.close();
  release.resolve();
  await failure(await pending, 503);
  await closing;
  assert.equal(f.disposed, 1); assert.equal(f.registered, undefined);
  assert.deepEqual(f.target.options.config.rules, []);
  await failure(await f.fetch(), 503);
});

test('卸载取消尚未完成的请求体读取', async () => {
  const f = fixture();
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; } });
  const request = new Request(`http://dsh.internal${SETTINGS_PATH}`, { method: 'POST', headers, body, duplex: 'half' });
  const pending = f.route.fetch(request);
  await f.close();
  await failure(await pending, 400);
  assert.equal(cancelled, true); assert.equal(f.calls, 0);
});


test('各渠道可独立设80和90，次数修改不启用，关闭重开沿用80', async t => {
  const f = fixture({ providers: [{ id: 'offline-relay', name: 'First' }, { id: 'second', name: 'Second' }] }); t.after(f.close);
  const other = structuredClone(f.other);
  const send = async patch => { const before = await snapshot(f); const response = await f.fetch('POST', { revision: before.revision, ...patch }); assert.equal(response.status, 200); return response.json(); };
  const first = await send({ provider: 'offline-relay', triggerTurns: 80 });
  assert.deepEqual(first.rules, [{ ...valid, enabled: false, triggerTurns: 80 }]);
  assert.deepEqual(first.providers.map(provider => [provider.enabled, provider.triggerTurns]), [[false, 80], [false, 90]]);
  await send({ provider: 'second', enabled: true, triggerTurns: 90 });
  const opened = await send({ provider: 'offline-relay', enabled: true });
  assert.deepEqual(opened.rules, [{ ...valid, provider: 'second' }, { ...valid, triggerTurns: 80 }]);
  const closed = await send({ provider: 'offline-relay', enabled: false });
  assert.deepEqual(closed.rules, [{ ...valid, provider: 'second' }, { ...valid, triggerTurns: 80, enabled: false }]);
  const reopened = await send({ provider: 'offline-relay', enabled: true });
  assert.deepEqual(reopened.providers.map(provider => [provider.enabled, provider.triggerTurns]), [[true, 80], [true, 90]]);
  assert.deepEqual(reopened.rules, opened.rules);
  assert.deepEqual(f.target.options.config.preserved, { value: 'keep' }); assert.deepEqual(f.other, other);
});

test('关闭时改次数仍关闭，开启时改次数不变开关且重新读取不迁移', async t => {
  const f = fixture(); t.after(f.close);
  f.target.options.config.rules = [{ ...valid, enabled: false, triggerTurns: 80 }];
  const before = await snapshot(f), old = structuredClone(f.target.options.config);
  assert.equal(before.providers[0].triggerTurns, 80); assert.deepEqual(f.target.options.config, old); assert.equal(f.calls, 0);
  const edited = await f.fetch('POST', { provider: 'offline-relay', triggerTurns: 70, revision: before.revision });
  assert.equal(edited.status, 200); const off = await edited.json();
  assert.deepEqual(off.rules, [{ ...valid, enabled: false, triggerTurns: 70 }]);
  const opening = await f.fetch('POST', { provider: 'offline-relay', enabled: true, revision: off.revision });
  const on = await opening.json(); assert.equal(opening.status, 200); assert.equal(on.providers[0].triggerTurns, 70);
  const changing = await f.fetch('POST', { provider: 'offline-relay', triggerTurns: 85, revision: on.revision });
  const changed = await changing.json(); assert.equal(changing.status, 200);
  assert.deepEqual(changed.rules, [{ ...valid, triggerTurns: 85 }]);
  assert.deepEqual(await snapshot(f), changed);
});

test('GET阈值优先wildcard，其次启用精确规则，无规则默认90且不改写配置', async t => {
  const f = fixture({ providers: [{ id: 'offline-relay', name: 'First' }, { id: 'second', name: 'Second' }, { id: 'third', name: 'Third' }] }); t.after(f.close);
  const rules = [{ ...valid, model: 'exact', triggerTurns: 60 }, { ...valid, enabled: false, triggerTurns: 81, retainTurns: 5 }, { ...valid, provider: 'second', model: 'off-exact', enabled: false, triggerTurns: 70 }, { ...valid, provider: 'second', model: 'on-exact', triggerTurns: 80 }];
  f.target.options.config.rules = structuredClone(rules);
  const result = await snapshot(f);
  assert.deepEqual(result.providers.map(provider => provider.triggerTurns), [81, 80, 90]);
  assert.deepEqual(result.providers.map(provider => provider.enabled), [true, true, false]);
  assert.deepEqual(f.target.options.config.rules, rules); assert.equal(f.calls, 0);
});

test('次数为至少2的安全整数，拒绝空值和错误类型但不改原有设置', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  for (const triggerTurns of [0, 1, -1, 1.5, '80', '', null, true, [], {}, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await failure(await f.fetch('POST', { provider: 'offline-relay', triggerTurns, revision }), 400, 'invalid-request');
    await failure(await f.fetch('POST', { provider: 'offline-relay', enabled: true, triggerTurns, revision }), 400, 'invalid-request');
  }
  assert.equal(f.calls, 0); assert.deepEqual(f.target.options.config.rules, []);
});

test('最小阈值2安全缩减近期保留值，最大安全整数不截断，关开不丢次数', async t => {
  const f = fixture(); t.after(f.close);
  let before = await snapshot(f);
  const small = await f.fetch('POST', { provider: 'offline-relay', triggerTurns: 2, revision: before.revision });
  assert.equal(small.status, 200); before = await small.json();
  assert.deepEqual(before.rules, [{ ...valid, enabled: false, triggerTurns: 2, retainTurns: 1 }]);
  const open = await f.fetch('POST', { provider: 'offline-relay', enabled: true, revision: before.revision });
  assert.equal(open.status, 200); before = await open.json();
  assert.deepEqual(before.rules, [{ ...valid, triggerTurns: 2, retainTurns: 1 }]);
  const maximum = await f.fetch('POST', { provider: 'offline-relay', triggerTurns: Number.MAX_SAFE_INTEGER, revision: before.revision });
  assert.equal(maximum.status, 200); const saved = await maximum.json();
  assert.equal(saved.providers[0].triggerTurns, Number.MAX_SAFE_INTEGER); assert.equal(saved.rules[0].retainTurns, 1); assert.equal(saved.rules[0].enabled, true);
});

test('同revision并发编辑次数只有一次成功，旧版本不会覆盖已保存次数', async t => {
  const f = fixture(); t.after(f.close);
  const { revision } = await snapshot(f);
  const results = await Promise.all([80, 70].map(triggerTurns => f.fetch('POST', { provider: 'offline-relay', triggerTurns, revision })));
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  assert.deepEqual(f.target.options.config.rules, [{ ...valid, enabled: false, triggerTurns: 80 }]);
  await failure(await f.fetch('POST', { provider: 'offline-relay', enabled: true, triggerTurns: 90, revision }), 409, 'revision-conflict');
  assert.deepEqual(f.target.options.config.rules, [{ ...valid, enabled: false, triggerTurns: 80 }]);
});
