import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { entryParser } from './native-fixtures.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as settings from '../src/settings.js';
import { createChannelStore } from '../src/channel-store.js';

const nativeOptions = { skip: !process.env.DSH_INSTALL_DIR, timeout: 15000 };
const rule = { provider: 'offline-native-test', model: '*', enabled: true, triggerTurns: 90, retainTurns: 6 };
const headers = { host: 'localhost:3080', 'content-type': 'application/json', 'x-turn-compaction-request': '1' };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

async function fixture(t, { onApply, hmr, initialRules = [], providers = [{ id: 'offline-native-test', name: 'Offline native fixture' }], directory: providerDirectory = [{ provider: 'offline-native-test', displayName: 'Offline native fixture', settingsNs: 'model-services', settingsPath: ['profiles', 'offline-native-test'], declared: true }], views = [] } = {}) {
  const [{ Context }, { default: Loader }, { default: ConfigEditor }, boot, include] = await Promise.all([
    import('@deepseek-ai/cordis'), import('@deepseek-ai/cordis-plugin-loader'),
    import('@deepseek-ai/dsh-config-editor'), import('@deepseek-ai/dsh-app-boot'),
    import('@deepseek-ai/cordis-plugin-include'),
  ]);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'turn-compaction-settings-native-'));
  const profileDir = path.join(directory, 'profile');
  const homeDir = path.join(directory, 'home');
  const targetDir = path.join(profileDir, 'node_modules/@local/dsh-turn-compaction');
  const bundleDir = path.join(profileDir, 'node_modules/@local/settings-native-fixture');
  const patchPath = path.join(profileDir, 'cordis.patch.yml');
  const root = new Context();
  t.after(async () => {
    await root.fiber.dispose();
    // This exact directory was allocated by this fixture; never follow a replaced link.
    assert.equal(await fs.realpath(directory), directory);
    assert.equal(path.dirname(directory), await fs.realpath(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('turn-compaction-settings-native-'));
    await fs.rm(directory, { recursive: true });
  });
  await Promise.all([fs.mkdir(targetDir, { recursive: true }), fs.mkdir(bundleDir, { recursive: true }), fs.mkdir(homeDir)]);
  const configUrl = new URL('../src/config.js', import.meta.url).href;
  const fixtureSource = `export { Config } from ${JSON.stringify(configUrl)};\nexport const name = 'native-settings-target';\nexport async function apply(ctx, config) {\n const hooks = ctx.get('settingsTestLifecycle');\n hooks.configs.push(structuredClone(config));\n ctx.effect(() => () => { hooks.disposals += 1; });\n await hooks.onApply?.(config);\n}\n`;
  await Promise.all([
    fs.writeFile(path.join(targetDir, 'package.json'), JSON.stringify({ name: '@local/dsh-turn-compaction', version: '0.1.0', type: 'module', exports: './index.js' })),
    fs.writeFile(path.join(targetDir, 'index.js'), fixtureSource),
    fs.writeFile(path.join(bundleDir, 'package.json'), JSON.stringify({ name: '@local/settings-native-fixture', version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } })),
    fs.writeFile(path.join(bundleDir, 'cordis.patch.yml'), `- insert:\n    - id: turn-compaction\n      name: "@local/dsh-turn-compaction"\n      config:\n        rules: ${JSON.stringify(initialRules)}\n`),
    fs.writeFile(path.join(profileDir, 'package.json'), JSON.stringify({ name: 'isolated-settings-test', private: true, dsh: { profile: { bundles: ['@local/settings-native-fixture'] } } })),
    fs.writeFile(path.join(profileDir, 'cordis.yml'), '[]\n'),
    fs.writeFile(patchPath, '# unrelated profile comment must survive\n- insert:\n    - id: untouched-row\n      name: cordis:settings-test-other\n      config:\n        flag: !!js "1 + 1"\n        note: untouched\n'),
  ]);
  const lifecycle = { configs: [], disposals: 0, onApply };
  root.provide('settingsTestLifecycle', lifecycle);
  const profileContext = {
    name: 'isolated-settings-test', dir: profileDir, patchPath,
    installAnchor: path.join(process.env.DSH_INSTALL_DIR, 'package.json'),
    cwd: directory, home: homeDir, startedBundles: ['@local/settings-native-fixture'],
    overlays: [], overlayPaths: [], telemetryDisabledEnv: undefined,
  };
  root.provide('profileContext', profileContext);
  let route;
  root.provide('connection', {
    requestRejection: () => undefined,
    fetch: { register(value) { assert.equal(route, undefined); route = value; return async () => { route = undefined; }; } },
  });
  root.provide('llm', {
    listProviders: () => structuredClone(providers),
    listConfigurableProviders: () => structuredClone(providerDirectory),
    listModels() { throw new Error('network forbidden'); },
    discoverModels() { throw new Error('network forbidden'); },
    stream() { throw new Error('network forbidden'); },
  });
  root.provide('settings', {
    describe(options) {
      assert.deepEqual(options, { redactSecrets: true });
      return structuredClone(views);
    },
    update() { throw new Error('model service settings mutation forbidden'); },
    replace() { throw new Error('model service settings mutation forbidden'); },
    mutate() { throw new Error('model service settings mutation forbidden'); },
  });
  const mount = async (plugin, config) => { const fiber = root.plugin(plugin, config); await fiber.await(); return fiber; };
  await mount(Loader, { baseUrl: pathToFileURL(profileDir + '/').href });
  root.loader.builtins['settings-test-other'] = { name: 'unrelated-native-row', apply() {} };
  await boot.mountRootInclude(root, path.join(profileDir, 'cordis.yml'), boot.readProfilePatches('dsh', profileContext));
  await root.loader.await();
  await mount(ConfigEditor);
  const settingsFiber = await mount(settings);
  // Supply the native queue only after mounting: these fixtures intentionally
  // start no file watcher or application-wide hot-reload service.
  if (hmr) root.provide('hmr', hmr);
  const entry = root.configEditor.entries().find(entry => entry.options.id === 'turn-compaction');
  assert.ok(entry);
  assert.equal(entry.id, 'include:turn-compaction');
  assert.equal(entry.options.name, '@local/dsh-turn-compaction');
  assert.equal(entry.fiber.state, 2);
  const other = root.configEditor.entries().find(entry => entry.options.id === 'untouched-row');
  const fetch = (method = 'GET', payload, signal) => {
    assert.ok(route);
    return route.fetch(new Request(`http://dsh.internal${settings.SETTINGS_PATH}`, {
      method, headers, signal, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }));
  };
  return { root, fetch, entry, other, lifecycle, patchPath, profileDir, settingsFiber,
    get registered() { return route !== undefined; },
    parse: entryParser(include),
  };
}

test('原生 Connection、模型目录、Settings 和 ConfigEditor 联合验证渠道权限、读写及卸载', nativeOptions, async t => {
  const [connection, { LlmRuntime }, { SettingsForms }] = await Promise.all([
    import('@deepseek-ai/dsh-client-connection'), import('@deepseek-ai/dsh-llm'), import('@deepseek-ai/dsh-settings'),
  ]);
  const f = await fixture(t);
  const ctx = f.root.isolate('connection').isolate('llm').isolate('settings');
  const mount = async plugin => { const fiber = ctx.plugin(plugin); await fiber.await(); return fiber; };
  // An isolated, in-process transport. Supply only a synthetic identity, with
  // no credentials, listeners, Web server or model adapters.
  if (connection.ConnectionAuthentication) {
    await mount(connection);
    ctx['connection.authentication'].register({ authenticate: () => ctx.connection.browserPeer });
  } else {
    new connection.HostConnectionService(ctx, [], { isAuthenticated: () => true });
  }
  await mount(LlmRuntime);
  await mount(SettingsForms);
  ctx.llm.registerConfigurableProviders([
    { provider: rule.provider, displayName: 'Offline native fixture', settingsNs: 'example', settingsPath: [], declared: true },
    { provider: 'catalog-only', displayName: 'Unconfigured', settingsNs: 'example', settingsPath: ['absent'] },
  ]);
  const endpoint = await mount(settings);
  const api = ctx.connection.createSharedFetchHandler('/api');
  const request = body => new Request(`http://dsh.internal${settings.SETTINGS_PATH}`, {
    headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  const owner = ctx.connection.admit(request()).peer;
  assert.equal(owner?.principal.kind, 'owner');
  const guest = ctx.connection.createPeer({ principal: { kind: 'fixture-guest' } });
  assert.equal((await api.fetch(request(), guest)).status, 403);
  const response = await api.fetch(request(), owner);
  assert.equal(response.status, 200);
  const { revision, providers } = await response.json();
  assert.deepEqual(providers, [{ id: rule.provider, name: 'Offline native fixture', enabled: false, triggerTurns: 90 }]);
  const edit = { provider: rule.provider, triggerTurns: 75, revision };
  assert.equal((await api.fetch(request(edit), guest)).status, 403);
  assert.deepEqual(f.entry.options.config.rules, []);
  const saved = await api.fetch(request(edit), owner);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).rules, [{ ...rule, triggerTurns: 75, enabled: false }]);
  assert.deepEqual(f.entry.options.config.rules, [{ ...rule, triggerTurns: 75, enabled: false }]);
  await endpoint.dispose();
  assert.equal((await api.fetch(request(), owner)).status, 404);
});

test('真实ConfigEditor保存、保留其它profile内容，并在普通配置重装完成后返回快照', nativeOptions, async t => {
  const entered = deferred(); const release = deferred();
  t.after(() => release.resolve());
  const f = await fixture(t, { onApply: async config => {
    if (config.rules.some(rule => rule.enabled)) { entered.resolve(); await release.promise; }
  } });
  const otherBefore = structuredClone(f.other.options);
  const manifestBefore = await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8');
  const before = await (await f.fetch()).json();
  assert.equal(before.active, true); assert.equal(before.editable, true);
  const oldApplications = f.lifecycle.configs.length;
  let completed = false;
  const saving = f.fetch('POST', { rules: [rule], revision: before.revision }).then(response => { completed = true; return response; });
  await entered.promise;
  assert.equal(completed, false, 'POST must wait for the real ordinary-config reload');
  assert.ok(f.lifecycle.disposals >= 1);
  release.resolve();
  const response = await saving;
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const after = await response.json();
  assert.equal(after.active, true); assert.equal(after.editable, true);
  assert.deepEqual(after.rules, [rule]); assert.notEqual(after.revision, before.revision);
  assert.equal(f.lifecycle.configs.length, oldApplications + 1);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, [rule]);
  assert.deepEqual(f.other.options, otherBefore);
  const saved = await fs.readFile(f.patchPath, 'utf8');
  assert.match(saved, /# unrelated profile comment must survive/);
  assert.match(saved, /!!js/);
  const rows = f.parse(saved);
  assert.deepEqual(rows[0].insert[0].config.flag, { __jsExpr: '1 + 1' });
  const override = rows.find(row => row.id === 'turn-compaction');
  assert.equal(override.name, '@local/dsh-turn-compaction');
  assert.deepEqual(override.config.rules, [rule]);
  assert.equal(await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8'), manifestBefore);
  assert.deepEqual(await (await f.fetch()).json(), after);
});

test('真实ConfigEditor渠道开关即时保存并重装，自动识别已有渠道且保留其他渠道与profile内容', nativeOptions, async t => {
  const entered = deferred(), release = deferred();
  t.after(() => release.resolve());
  const keep = { ...rule, provider: 'other-configured-channel', model: 'kept-model', triggerTurns: 65, retainTurns: 4 };
  const old = { ...rule, model: 'old-exact-model', enabled: false, triggerTurns: 75, retainTurns: 3 };
  const chosen = { ...rule, triggerTurns: 80, retainTurns: 3 };
  const f = await fixture(t, {
    initialRules: [old, keep], providers: [],
    directory: [
      { provider: 'offline-native-test', displayName: 'Already added', settingsNs: 'model-services', settingsPath: ['profiles', 'offline-native-test'] },
      { provider: 'other-configured-channel', displayName: 'Already added', settingsNs: 'absent', settingsPath: ['profiles', 'other-configured-channel'], declared: true },
      { provider: 'not-added-catalog', displayName: 'Not added', settingsNs: 'model-services', settingsPath: ['profiles', 'not-added-catalog'] },
    ],
    views: [{ ns: 'model-services', value: { profiles: { 'offline-native-test': {} } } }],
    onApply: async config => {
      if (config.rules.some(value => value.provider === rule.provider && value.model === '*' && value.enabled)) {
        entered.resolve(); await release.promise;
      }
    },
  });
  const otherBefore = structuredClone(f.other.options);
  const manifestBefore = await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8');
  const before = await (await f.fetch()).json();
  assert.deepEqual(before.providers, [
    { id: 'offline-native-test', name: 'Already added', enabled: false, triggerTurns: 75 },
    { id: 'other-configured-channel', name: 'Already added', enabled: true, triggerTurns: 65 },
  ]);
  const oldApplications = f.lifecycle.configs.length;
  let completed = false;
  const saving = f.fetch('POST', { provider: rule.provider, enabled: true, triggerTurns: 80, revision: before.revision }).then(response => { completed = true; return response; });
  await entered.promise;
  assert.equal(completed, false, 'channel switch must wait until native config reload finishes');
  release.resolve();
  const enabledResponse = await saving;
  assert.equal(enabledResponse.status, 200, JSON.stringify(await enabledResponse.clone().json()));
  const enabled = await enabledResponse.json();
  assert.deepEqual(enabled.rules, [keep, chosen]);
  assert.deepEqual(enabled.providers.map(provider => provider.enabled), [true, true]);
  assert.notEqual(enabled.revision, before.revision);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, [keep, chosen]);
  assert.equal(f.lifecycle.configs.length, oldApplications + 1);
  const enabledRows = f.parse(await fs.readFile(f.patchPath, 'utf8'));
  assert.deepEqual(enabledRows.find(row => row.id === 'turn-compaction').config.rules, [keep, chosen]);

  const disabledResponse = await f.fetch('POST', { provider: rule.provider, enabled: false, revision: enabled.revision });
  assert.equal(disabledResponse.status, 200, JSON.stringify(await disabledResponse.clone().json()));
  const disabled = await disabledResponse.json();
  assert.deepEqual(disabled.rules, [keep, { ...chosen, enabled: false }]);
  assert.deepEqual(disabled.providers.map(provider => provider.enabled), [false, true]);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, [keep, { ...chosen, enabled: false }]);
  assert.equal(f.lifecycle.configs.length, oldApplications + 2);
  const saved = await fs.readFile(f.patchPath, 'utf8');
  assert.match(saved, /# unrelated profile comment must survive/);
  assert.match(saved, /!!js/);
  const rows = f.parse(saved);
  assert.deepEqual(rows[0].insert[0].config.flag, { __jsExpr: '1 + 1' });
  assert.deepEqual(rows.find(row => row.id === 'turn-compaction').config.rules, [keep, { ...chosen, enabled: false }]);
  assert.deepEqual(f.other.options, otherBefore);
  assert.equal(await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8'), manifestBefore);
  assert.deepEqual(await (await f.fetch()).json(), disabled);
  assert.equal(disabled.providers.find(provider => provider.id === rule.provider).triggerTurns, 80);
  const reopen = await f.fetch('POST', { provider: rule.provider, enabled: true, revision: disabled.revision });
  assert.equal(reopen.status, 200);
  const reopened = await reopen.json();
  assert.deepEqual(reopened.rules, [keep, chosen]);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, [keep, chosen]);
  assert.equal(reopened.providers.find(provider => provider.id === rule.provider).triggerTurns, 80);
  assert.deepEqual(f.parse(await fs.readFile(f.patchPath, 'utf8')).find(row => row.id === 'turn-compaction').config.rules, [keep, chosen]);
});

test('真实ConfigEditor保留无目录旧渠道设置以供改次数和关闭，不把其它live注册列出来', nativeOptions, async t => {
  const legacy = { ...rule, model: 'old-model', triggerTurns: 75, retainTurns: 4 };
  const f = await fixture(t, { initialRules: [legacy], directory: [], providers: [
    { id: rule.provider, name: 'Legacy route' }, { id: 'unconfigured-live', name: 'Never added' },
  ] });
  const before = await (await f.fetch()).json();
  assert.deepEqual(before.providers, [{ id: rule.provider, name: 'Legacy route', enabled: true, triggerTurns: 75 }]);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, [legacy]);
  const rejected = await f.fetch('POST', { provider: rule.provider, enabled: true, revision: before.revision });
  assert.equal(rejected.status, 400);
  const response = await f.fetch('POST', { provider: rule.provider, enabled: false, revision: before.revision });
  assert.equal(response.status, 200);
  const after = await response.json();
  const remembered = { ...legacy, model: '*', enabled: false };
  assert.deepEqual(after.providers, [{ id: rule.provider, name: 'Legacy route', enabled: false, triggerTurns: 75 }]);
  assert.deepEqual(after.rules, [remembered]);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, [remembered]);
  const rows = f.parse(await fs.readFile(f.patchPath, 'utf8'));
  assert.deepEqual(rows.find(row => row.id === 'turn-compaction').config.rules, [remembered]);
  const edited = await f.fetch('POST', { provider: rule.provider, triggerTurns: 80, revision: after.revision });
  assert.equal(edited.status, 200);
  const changed = await edited.json();
  assert.deepEqual(changed.rules, [{ ...remembered, triggerTurns: 80 }]);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, changed.rules);
  assert.equal((await f.fetch('POST', { provider: rule.provider, enabled: true, revision: changed.revision })).status, 400);
});

test('真实ConfigEditor渠道开关重载外部磁盘修改后第二次CAS拒绝覆盖', nativeOptions, async t => {
  const f = await fixture(t);
  const before = await (await f.fetch()).json();
  const original = await fs.readFile(f.patchPath, 'utf8');
  const externalRule = { ...rule, enabled: false, triggerTurns: 70 };
  const external = `${original}\n# external writer\n- id: turn-compaction\n  name: "@local/dsh-turn-compaction"\n  config:\n    rules: ${JSON.stringify([externalRule])}\n`;
  await fs.writeFile(f.patchPath, external);
  // The Loader still has the old revision until the editor reloads under lock.
  assert.equal((await (await f.fetch()).json()).revision, before.revision);
  const response = await f.fetch('POST', { provider: rule.provider, enabled: true, revision: before.revision });
  assert.equal(response.status, 409, JSON.stringify(await response.clone().json()));
  assert.equal((await response.json()).code, 'revision-conflict');
  assert.equal(await fs.readFile(f.patchPath, 'utf8'), external);
  const after = await (await f.fetch()).json();
  assert.deepEqual(after.rules, [externalRule]); assert.notEqual(after.revision, before.revision);
});


test('真实ConfigEditor可先设80不启用，关闭时改70并重开保留，其他渠道90独立', nativeOptions, async t => {
  const f = await fixture(t, { directory: [
    { provider: rule.provider, displayName: 'First', settingsNs: 'model-services', settingsPath: ['profiles', rule.provider], declared: true },
    { provider: 'other-native', displayName: 'Second', settingsNs: 'model-services', settingsPath: ['profiles', 'other-native'], declared: true },
  ] });
  const send = async patch => { const before = await (await f.fetch()).json(); const response = await f.fetch('POST', { revision: before.revision, ...patch }); assert.equal(response.status, 200, JSON.stringify(await response.clone().json())); return response.json(); };
  const off = await send({ provider: rule.provider, triggerTurns: 80 });
  assert.deepEqual(off.rules, [{ ...rule, enabled: false, triggerTurns: 80 }]);
  assert.deepEqual(off.providers.map(provider => [provider.enabled, provider.triggerTurns]), [[false, 80], [false, 90]]);
  await send({ provider: 'other-native', enabled: true, triggerTurns: 90 });
  const edited = await send({ provider: rule.provider, triggerTurns: 70 });
  assert.equal(edited.providers[0].enabled, false); assert.equal(edited.providers[0].triggerTurns, 70);
  const opened = await send({ provider: rule.provider, enabled: true });
  assert.deepEqual(opened.rules, [{ ...rule, provider: 'other-native' }, { ...rule, triggerTurns: 70 }]);
  const closed = await send({ provider: rule.provider, enabled: false });
  const reopened = await send({ provider: rule.provider, enabled: true });
  assert.deepEqual(reopened.rules, opened.rules); assert.equal(closed.providers[0].triggerTurns, 70);
  assert.deepEqual(f.lifecycle.configs.at(-1).rules, reopened.rules);
  const saved = await fs.readFile(f.patchPath, 'utf8');
  assert.match(saved, /# unrelated profile comment must survive/); assert.match(saved, /!!js/);
  assert.deepEqual(f.parse(saved).find(row => row.id === 'turn-compaction').config.rules, reopened.rules);
  assert.deepEqual(await (await f.fetch()).json(), reopened);
});

// Exercise the installed HMR queue algorithm without starting watchers. Only
// this isolated test object supplies its queue fields; production uses the
// public configEditor.edit API and does not depend on HMR internals.
async function nativeHmrQueue(onQueued = () => {}) {
  const { default: Hmr } = await import('@deepseek-ai/dsh-hmr');
  const queue = { operations: Promise.resolve(), executing: new AsyncLocalStorage(), closing: false };
  let count = 0;
  return {
    runExclusive(operation) {
      const work = Hmr.prototype.runExclusive.call(queue, operation);
      onQueued(++count);
      return work;
    },
    drain: () => queue.operations,
  };
}

async function bounded(work) {
  let timer;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Settings lifecycle did not settle')), 1500);
    })]);
  } finally { clearTimeout(timer); }
}

for (const cancelBy of ['dispose', 'abort']) {
  test(`原生HMR队列与ConfigEditor：${cancelBy}解除排队请求，晚到回调不写入`, nativeOptions, async t => {
    const editQueued = deferred(), entered = deferred(), release = deferred();
    t.after(() => release.resolve());
    const hmr = await nativeHmrQueue(count => { if (count === 2) editQueued.resolve(); });
    const f = await fixture(t, { hmr });
    const before = await (await f.fetch()).json();
    const diskBefore = await fs.readFile(f.patchPath, 'utf8');
    const requests = new AbortController();
    let closeFinished = false;
    const holding = hmr.runExclusive(async () => {
      entered.resolve();
      await release.promise;
      if (cancelBy === 'dispose') {
        await f.settingsFiber.dispose();
        closeFinished = true;
      }
    });
    await entered.promise;
    const saving = f.fetch('POST', { provider: rule.provider, enabled: true, revision: before.revision }, requests.signal);
    await editQueued.promise;
    if (cancelBy === 'dispose') release.resolve();
    else requests.abort();
    // For abort this must finish while the queue is still held; for dispose the
    // queued edit must not prevent the owning HMR transaction from finishing.
    const response = await bounded(saving);
    assert.equal(response.status, 503);
    if (cancelBy === 'dispose') {
      await bounded(holding);
      assert.equal(closeFinished, true);
      assert.equal(f.registered, false);
    } else release.resolve();
    await bounded(holding);
    await bounded(hmr.drain());
    assert.equal(await fs.readFile(f.patchPath, 'utf8'), diskBefore);
    assert.deepEqual(f.entry.options.config, { rules: [] });
    assert.deepEqual(f.lifecycle.configs.at(-1).rules, []);
    assert.equal(f.lifecycle.configs.length, 1, 'a late edit must never apply its candidate');
    if (cancelBy === 'abort') assert.equal((await f.fetch()).status, 200);
  });
}

for (const rejectApply of [false, true]) {
  test(`原生ConfigEditor：已开始写入在卸载时等待${rejectApply ? '回滚' : '提交'}完成`, nativeOptions, async t => {
    const entered = deferred(), release = deferred();
    t.after(() => release.resolve());
    const hmr = await nativeHmrQueue();
    const f = await fixture(t, { hmr, onApply: async config => {
      if (!config.rules.some(value => value.enabled)) return;
      entered.resolve();
      await release.promise;
      if (rejectApply) throw new Error('Isolated activation failure');
    } });
    const before = await (await f.fetch()).json();
    const diskBefore = await fs.readFile(f.patchPath, 'utf8');
    const requests = new AbortController();
    let saveFinished = false, closeFinished = false;
    const saving = f.fetch('POST', { provider: rule.provider, enabled: true, revision: before.revision }, requests.signal)
      .then(response => { saveFinished = true; return response; });
    await entered.promise;
    const closing = f.settingsFiber.dispose().then(() => { closeFinished = true; });
    requests.abort();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saveFinished, false, 'an admitted native edit must remain tracked through reconciliation');
    assert.equal(closeFinished, false, 'disposal must not abandon an admitted native edit');
    release.resolve();
    const response = await bounded(saving);
    await bounded(closing);
    await bounded(hmr.drain());
    assert.equal(response.status, 503, 'an unloading endpoint must not report a usable saved snapshot');
    assert.equal(f.registered, false);
    if (rejectApply) {
      assert.equal(await fs.readFile(f.patchPath, 'utf8'), diskBefore);
      assert.deepEqual(f.entry.options.config, { rules: [] });
      assert.deepEqual(f.lifecycle.configs.at(-1).rules, []);
    } else {
      const disk = f.parse(await fs.readFile(f.patchPath, 'utf8'));
      assert.deepEqual(disk.find(row => row.id === 'turn-compaction').config.rules, [rule]);
      assert.deepEqual(f.entry.options.config.rules, [rule]);
      assert.deepEqual(f.lifecycle.configs.at(-1).rules, [rule]);
    }
  });
}

function settingsClient(t, f) {
  const writes = [];
  const store = createChannelStore({ request: async payload => {
    if (payload) writes.push(structuredClone(payload));
    const response = await f.fetch(payload ? 'POST' : 'GET', payload);
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status });
    return data;
  } });
  t.after(() => store.dispose());
  return { store, writes };
}

test('真实设置链路：自动刷新保留80草稿但不覆盖另一页面的70，显式选择后才保存', nativeOptions, async t => {
  const f = await fixture(t, { initialRules: [rule] });
  const { store, writes } = settingsClient(t, f);
  await store.load();
  store.setDraft(rule.provider, '80');
  const before = await (await f.fetch()).json();
  const external = await f.fetch('POST', { provider: rule.provider, triggerTurns: 70, revision: before.revision });
  assert.equal(external.status, 200);
  await store.load();
  assert.equal(store.getSnapshot().drafts[rule.provider], '80');
  assert.equal(store.getSnapshot().data.providers[0].triggerTurns, 70);
  assert.ok(store.getSnapshot().conflicts[rule.provider]);
  assert.equal((await store.updateChannel(rule.provider)).status, 'conflict');
  assert.equal(writes.length, 0);
  assert.equal((await (await f.fetch()).json()).rules[0].triggerTurns, 70);
  assert.equal((await store.applyMine(rule.provider)).status, 'saved');
  assert.equal(writes.length, 1);
  assert.equal((await (await f.fetch()).json()).rules[0].triggerTurns, 80);
  assert.equal(store.getSnapshot().drafts[rule.provider], undefined);
});

test('真实设置链路：非法次数仍能关闭，保存值保持90且无效草稿不冒充已保存', nativeOptions, async t => {
  const f = await fixture(t, { initialRules: [rule] });
  const { store, writes } = settingsClient(t, f);
  await store.load();
  store.setDraft(rule.provider, '');
  assert.equal((await store.updateChannel(rule.provider, false)).status, 'saved');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].enabled, false);
  assert.equal(Object.hasOwn(writes[0], 'triggerTurns'), false);
  assert.deepEqual((await (await f.fetch()).json()).rules, [{ ...rule, enabled: false }]);
  assert.equal(store.getSnapshot().drafts[rule.provider], '');
  assert.equal(store.getSnapshot().fieldErrors[rule.provider], 'invalidTurns');
  assert.equal((await store.updateChannel(rule.provider, true)).status, 'invalid');
  assert.equal(writes.length, 1);
});

test('真实设置链路：离行保存和另一个渠道关闭串行执行，不丢第二次操作', nativeOptions, async t => {
  const other = { ...rule, provider: 'other-native' };
  const f = await fixture(t, { initialRules: [rule, other], directory: [rule, other].map(value => ({
    provider: value.provider, displayName: value.provider, settingsNs: 'model-services', settingsPath: ['profiles', value.provider], declared: true,
  })) });
  const { store, writes } = settingsClient(t, f);
  await store.load();
  store.setDraft(rule.provider, '80');
  const first = store.updateChannel(rule.provider);
  const second = store.updateChannel(other.provider, false);
  assert.equal((await first).status, 'saved');
  assert.equal((await second).status, 'saved');
  assert.equal(writes.length, 2);
  assert.notEqual(writes[0].revision, writes[1].revision);
  const after = await (await f.fetch()).json();
  assert.deepEqual(after.rules.find(value => value.provider === rule.provider), { ...rule, triggerTurns: 80 });
  assert.deepEqual(after.rules.find(value => value.provider === other.provider), { ...other, enabled: false });
});
