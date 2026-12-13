const ROOT_KEYS = new Set(['rules']);
const RULE_KEYS = new Set(['provider', 'model', 'enabled', 'triggerTurns', 'retainTurns']);
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function plainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertKeys(value, allowed, location) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`${location}：未知配置字段 ${key}`);
  }
}

function identifier(value, location) {
  if (typeof value !== 'string' || value.trim().length === 0 || CONTROL_CHARACTERS.test(value)) {
    throw new TypeError(`${location}：必须填写非空的精确标识，不能含控制字符`);
  }
  return value.trim();
}

/** Validate and detach rules; never infer a relay's restrictions or change routes. */
export function resolveRules(config = {}) {
  if (!plainObject(config)) throw new TypeError('轮次压缩配置必须是对象');
  assertKeys(config, ROOT_KEYS, '轮次压缩配置');
  const rules = config.rules ?? [];
  if (!Array.isArray(rules)) throw new TypeError('rules 必须是数组');
  const seen = new Set();
  return Object.freeze(rules.map((input, index) => {
    const at = `rules[${index}]`;
    if (!plainObject(input)) throw new TypeError(`${at} 必须是对象`);
    assertKeys(input, RULE_KEYS, at);
    const provider = identifier(input.provider, `${at}.provider`);
    const model = identifier(input.model ?? '*', `${at}.model`);
    if (provider.includes('*')) throw new TypeError(`${at}.provider 不支持通配，必须指定一条线路`);
    if (model !== '*' && model.includes('*')) throw new TypeError(`${at}.model 只支持精确标识或整个 *`);
    const enabled = input.enabled ?? false;
    const triggerTurns = input.triggerTurns ?? 90;
    const retainTurns = input.retainTurns ?? 6;
    if (typeof enabled !== 'boolean') throw new TypeError(`${at}.enabled 必须是布尔值`);
    if (!Number.isSafeInteger(triggerTurns) || triggerTurns < 2) {
      throw new TypeError(`${at}.triggerTurns 必须是至少 2 的安全整数`);
    }
    if (!Number.isSafeInteger(retainTurns) || retainTurns < 0 || retainTurns >= triggerTurns) {
      throw new TypeError(`${at}.retainTurns 必须是非负安全整数，且小于 triggerTurns`);
    }
    const key = JSON.stringify([provider, model]);
    if (seen.has(key)) throw new TypeError(`${at} 与已有线路／模型规则重复`);
    seen.add(key);
    return Object.freeze({ provider, model, enabled, triggerTurns, retainTurns });
  }));
}

/** A disabled exact-model rule deliberately overrides an enabled wildcard rule. */
export function matchRule(rules, selection) {
  if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') return null;
  const exact = rules.find(rule => rule.provider === selection.provider && rule.model === selection.model);
  const chosen = exact ?? rules.find(rule => rule.provider === selection.provider && rule.model === '*');
  return chosen?.enabled === true ? chosen : null;
}
