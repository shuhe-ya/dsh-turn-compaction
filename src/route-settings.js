import { createHash } from 'node:crypto';
import { resolveRules } from './policy.js';

export const name = 'turn-compaction-settings';
export const inject = ['connection', 'llm'];
export const SETTINGS_PATH = '/api/local-turn-compaction/settings';
export const MAX_BODY_BYTES = 32 * 1024;
const TARGET_ID = 'turn-compaction';
const TARGET_NAME = '@local/dsh-turn-compaction';
// Cordis 4.1.0 declares this as a const enum (not a JavaScript export).
const ACTIVE_STATE = 2;

class SettingsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const unavailable = () => new SettingsError(503, 'settings-unavailable', '设置暂不可用，请稍后重新加载。');
const conflict = () => new SettingsError(409, 'revision-conflict', '规则已被其他页面修改，请重新加载后再保存。');
const bad = message => new SettingsError(400, 'invalid-request', message);
function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}
function revisionOf(config) {
  return createHash('sha256').update(JSON.stringify(stable(config))).digest('hex');
}
function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
function selected(entries) {
  const candidates = entries.filter(entry => entry.options?.id === TARGET_ID);
  return candidates.length === 1 && candidates[0].options.name === TARGET_NAME ? candidates[0] : undefined;
}
function isActive(entry) {
  return entry?.options.disabled !== true && entry?.fiber?.state === ACTIVE_STATE;
}
function rawConfig(entry) {
  const config = entry.options.config ?? {};
  if (!object(config)) throw unavailable();
  return config;
}
function currentRules(config) {
  // Preserve unknown future config fields when editing this row, but validate
  // every rule with the same policy as the compaction plugin.
  try { return resolveRules({ rules: config.rules }); }
  catch { throw unavailable(); }
}
function valueAt(value, path) {
  for (const key of path) {
    value = value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
  }
  return value;
}
function meaningful(value) {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (object(value)) return Object.values(value).some(meaningful);
  return true;
}
function isConfigured(entry, view) {
  if (entry.declared === true) return true;
  if (view === undefined) return false;
  if (entry.settingsPath.length > 0) {
    // A keyed profile, including an empty one, is evidence of an added route.
    return object(valueAt(view.value, entry.settingsPath));
  }
  // A whole-section schema exists for shipped adapters even before setup.
  // Its effective/base values contain defaults; only an explicit non-default
  // user value or a populated redacted secret is evidence here.
  if (view.secrets?.some(secret => secret.set === true)) return true;
  return object(view.user) && Object.entries(view.user).some(([key, value]) =>
    meaningful(value) && JSON.stringify(stable(value)) !== JSON.stringify(stable(valueAt(view.base, [key]))));
}
function configuredProviders(ctx, rules = []) {
  const directory = ctx.llm.listConfigurableProviders();
  const settings = ctx.get('settings');
  const namespaces = new Map((settings?.describe({ redactSecrets: true }) ?? []).map(view => [view.ns, view]));
  const providers = new Map();
  for (const entry of directory) {
    if (isConfigured(entry, namespaces.get(entry.settingsNs))) {
      providers.set(entry.provider, { id: entry.provider, name: entry.displayName || entry.provider });
    }
  }
  // Do not infer user configuration from adapter registration. Legacy saved
  // rules stay visible so their threshold can be changed or disabled safely.
  const live = new Map(ctx.llm.listProviders().map(({ id, name }) => [id, name]));
  const names = new Map(directory.map(entry => [entry.provider, entry.displayName]));
  for (const rule of rules) {
    if (!providers.has(rule.provider)) {
      providers.set(rule.provider, { id: rule.provider, name: names.get(rule.provider) || live.get(rule.provider) || rule.provider });
    }
  }
  return [...providers.values()];
}
function channelReference(rules, provider) {
  const own = rules.filter(rule => rule.provider === provider);
  return own.find(rule => rule.model === '*') ?? own.find(rule => rule.enabled) ?? own[0];
}
function channelRules(config, patch) {
  const current = currentRules(config);
  const reference = channelReference(current, patch.provider);
  const triggerTurns = patch.triggerTurns ?? reference?.triggerTurns ?? 90;
  const enabled = patch.enabled ?? current.some(rule => rule.provider === patch.provider && rule.enabled);
  const retainTurns = Math.min(reference?.retainTurns ?? 6, triggerTurns - 1);
  const rules = current.filter(rule => rule.provider !== patch.provider);
  rules.push({ provider: patch.provider, model: '*', enabled, triggerTurns, retainTurns });
  return rules.map(rule => ({ ...rule }));
}
async function readPayload(request, readers) {
  if (request.headers.get('x-turn-compaction-request') !== '1') throw bad('缺少设置请求标识。');
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw bad('请求必须使用 application/json。');
  }
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) throw bad('请求体过大或长度无效。');
  if (request.body === null) throw bad('请求体不能为空。');
  const reader = request.body.getReader();
  readers.add(reader);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw bad('请求体不能超过 32 KiB。');
      }
      chunks.push(value);
    }
  } finally { readers.delete(reader); reader.releaseLock(); }
  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw bad('请求体不是有效 JSON。'); }
  if (!object(payload) || typeof payload.revision !== 'string' || !/^[a-f0-9]{64}$/.test(payload.revision)) {
    throw bad('请求缺少有效的 revision 版本标识。');
  }
  if (Object.hasOwn(payload, 'provider')) {
    const hasEnabled = Object.hasOwn(payload, 'enabled');
    const hasThreshold = Object.hasOwn(payload, 'triggerTurns');
    if (Object.keys(payload).some(key => !['provider', 'enabled', 'triggerTurns', 'revision'].includes(key))
      || typeof payload.provider !== 'string' || payload.provider.trim() !== payload.provider
      || !payload.provider || /[*\u0000-\u001f\u007f]/.test(payload.provider)
      || (!hasEnabled && !hasThreshold)
      || (hasEnabled && typeof payload.enabled !== 'boolean')
      || (hasThreshold && (!Number.isSafeInteger(payload.triggerTurns) || payload.triggerTurns < 2))) {
      throw bad('渠道设置需要有效的 enabled 或至少为 2 的整数 triggerTurns。');
    }
    return { provider: payload.provider, revision: payload.revision,
      ...(hasEnabled ? { enabled: payload.enabled } : {}),
      ...(hasThreshold ? { triggerTurns: payload.triggerTurns } : {}),
    };
  }
  if (Object.keys(payload).some(key => !['rules', 'revision'].includes(key)) || !Array.isArray(payload.rules)) {
    throw bad('请求只能包含 rules 数组和 revision 版本标识。');
  }
  try { return { rules: resolveRules({ rules: payload.rules }), revision: payload.revision }; }
  catch (error) { throw bad(error.message); }
}

/** Exact Fetch routes are owner-only and pass Connection's Host/Origin/auth fence. */
export function apply(ctx) {
  let closed = false;
  const connection = ctx.connection;
  const legacyCheck = typeof connection?.requestRejection === 'function';
  if (typeof connection?.fetch?.register !== 'function' || (!legacyCheck &&
      (typeof connection.admit !== 'function' || typeof connection.createSharedFetchHandler !== 'function'))) {
    throw new Error('turn-compaction-settings requires DSH owner-only Connection Fetch routes');
  }
  if (typeof ctx.llm?.listConfigurableProviders !== 'function' || typeof ctx.llm.listProviders !== 'function') {
    throw new Error('turn-compaction-settings requires the DSH model provider directory');
  }
  const pending = new Set();
  const readers = new Set();
  const queuedEdits = new Set();

  function editConfiguration(request, editor, entry, change) {
    return new Promise((resolve, reject) => {
      let started = false;
      let cancelled = false;
      const detach = () => {
        queuedEdits.delete(cancel);
        request.signal.removeEventListener('abort', cancel);
      };
      const cancel = () => {
        if (started) return;
        cancelled = true;
        detach();
        reject(unavailable());
      };
      queuedEdits.add(cancel);
      request.signal.addEventListener('abort', cancel, { once: true });
      if (closed || request.signal.aborted) { cancel(); return; }
      let work;
      try {
        work = editor.edit(entry, current => {
          // The editor may still be waiting behind the HMR operation that is
          // unloading us. Its public API has no queue cancellation, so a late
          // callback must reject before deriving any config or writing it.
          if (cancelled || closed || request.signal.aborted) throw unavailable();
          started = true;
          detach();
          return change(current);
        });
      } catch (error) { detach(); reject(error); return; }
      // Once the callback starts, the native editor owns validation, commit and
      // rollback. Keep waiting for it, even on abort/dispose. For a cancelled
      // queued call these handlers also observe its eventual rejection safely.
      void Promise.resolve(work).then(
        value => { detach(); resolve(value); },
        error => { detach(); reject(error); },
      );
    });
  }

  function state() {
    const service = ctx.get('configEditor');
    const editor = typeof service?.entries === 'function' && typeof service.edit === 'function' ? service : undefined;
    const entries = editor?.entries() ?? [...(ctx.get('loader')?.entries() ?? [])];
    return { editor, entry: selected(entries) };
  }
  function snapshot() {
    if (closed) throw unavailable();
    const { editor, entry } = state();
    const config = entry ? rawConfig(entry) : {};
    const active = isActive(entry);
    const rules = entry ? currentRules(config) : [];
    const providers = configuredProviders(ctx, rules).map(provider => ({
      ...provider, enabled: rules.some(rule => rule.provider === provider.id && rule.enabled),
      triggerTurns: channelReference(rules, provider.id)?.triggerTurns ?? 90,
    }));
    return {
      rules,
      revision: entry ? revisionOf(config) : null,
      editable: Boolean(editor && entry && active), providers, active,
    };
  }
  async function handle(request) {
    try {
      if (closed || request.signal.aborted) throw unavailable();
      // Connection dispatches exact Fetch routes only after admitting an owner.
      // Older versions also expose requestRejection. On newer DSH the WebServer
      // owns admission and the handler must not authenticate the same request again.
      if (legacyCheck) {
        const rejected = connection.requestRejection(request);
        if (rejected !== undefined) return json({ code: 'request-rejected', message: '请求未通过身份或同源校验。' }, rejected);
      }
      if (request.method === 'GET') return json(snapshot());
      if (request.method !== 'POST') throw bad('仅支持 GET 和 POST。');
      const payload = await readPayload(request, readers);
      if (closed || request.signal.aborted) throw unavailable();
      const { editor, entry } = state();
      if (!editor || !entry || !isActive(entry)) throw unavailable();
      if (revisionOf(rawConfig(entry)) !== payload.revision) throw conflict();
      await editConfiguration(request, editor, entry, current => {
        if (closed || request.signal.aborted) throw unavailable();
        if (state().entry !== entry || entry.options.id !== TARGET_ID || entry.options.name !== TARGET_NAME) throw conflict();
        if (!object(current)) throw unavailable();
        // This runs under ConfigEditor's profile lock after its disk reload.
        if (revisionOf(current) !== payload.revision) throw conflict();
        if (payload.provider !== undefined) {
          const configured = configuredProviders(ctx).some(provider => provider.id === payload.provider);
          const legacyPreference = payload.enabled !== true && currentRules(current).some(rule => rule.provider === payload.provider);
          if (!configured && !legacyPreference) {
            throw bad('该渠道已不在模型服务配置中，请刷新列表。');
          }
          return { ...current, rules: channelRules(current, payload) };
        }
        return { ...current, rules: payload.rules.map(rule => ({ ...rule })) };
      });
      // edit resolves only after native validation, persistence and reconciliation.
      return json(snapshot());
    } catch (error) {
      const safe = error instanceof SettingsError ? error : unavailable();
      return json({ code: safe.code, message: safe.message }, safe.status);
    }
  }
  const unregister = connection.fetch.register({
    path: SETTINGS_PATH,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch(request) {
      const work = handle(request);
      pending.add(work);
      void work.finally(() => pending.delete(work));
      return work;
    },
  });
  ctx.effect(() => async () => {
    closed = true;
    // Do not wait for editor calls queued behind this very unload operation.
    // Started writes are no longer in queuedEdits and stay owned by pending.
    for (const cancel of queuedEdits) cancel();
    await unregister();
    await Promise.allSettled([...readers].map(reader => reader.cancel()));
    await Promise.allSettled([...pending]);
  });
}
