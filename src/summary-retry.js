// Detect a conversation ceiling only in the provider's error message. Keep
// the number, unit and limit together so a different error cannot supply one.
const englishCeilings = [
  /\b(?:max(?:imum)?(?: (?:number|limit|conversation length))?(?: of)?|limit of) 100 (?:conversation |chat )?(?:turns|rounds)\b/,
  /(?<![\d.,])\b100[ -](?:turns?|rounds?) (?:limit|cap)\b/,
  /\b(?:max(?:imum)? (?:allowed )?(?:number of )?(?:conversation )?(?:turns|rounds)(?: for this conversation)?|(?:turn|round) limit)(?: of| is|:)? ?\(?100\b\)?(?: for this conversation)?(?=$|["'\]}]| (?:has been |was |is )?(?:reached|exceeded|hit)\b)/,
];

// A request quota sometimes appears in a different clause from the count.
const timeWindow = /\b(?:daily|hourly|weekly|monthly|today|tomorrow)\b|(?:\b(?:per|in|within|every|over|for) |\/ ?)(?:(?:the )?(?:last |next )?\d+ ?|an? )?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|[smhd])\b/;
const timeWindowZh = /(?:今[天日]|明[天日]|本[周月日]|每日|每天|(?:每|\/)(?:\d+)?(?:秒|分钟?|小时|天|日|周|月)|\d+(?:秒|分钟|小时|天)内)/;

export function isHundredTurnLimit(message) {
  if (typeof message !== 'string' || !message.includes('100')) return false;
  return message.toLowerCase().split(/[;；。！!\n]|\.(?!\d)/).some(sentence => {
    const text = sentence.replace(/\s+/g, ' ').trim();
    if (timeWindow.test(text) || /\b(?:rate|request|quota) limit\b/.test(text)) return false;
    // Check quotas before the count and reset instructions that qualify it.
    // An unrelated later clause does not change an explicit conversation limit.
    if (/明[天日](?:再试|重试|恢复|重置)/.test(text)) return false;
    let timed = false;
    for (const clause of text.split(/，|,(?!\d)/)) {
      timed ||= timeWindowZh.test(clause.replaceAll(' ', ''));
      if (!timed && limitClause(clause)) return true;
    }
    return false;
  });
}

function limitClause(clause) {
  const text = clause.trim();
  if (/[?？]|\b(?:not|never|remaining|left)\b|n['’]t\b/.test(text)) return false;
  if (/\b(?:conversation|chat|session) (?:is limited to|allows (?:at most|a maximum of)|cannot exceed) 100 (?:turns|rounds)\b/.test(text)) return true;
  if (/\b(?:maximum (?:number of )?(?:conversation )?turns|conversation turn limit) (?:exceeded|reached)[: (]+100\)?$/.test(text)) return true;
  for (const pattern of englishCeilings) {
    const match = pattern.exec(text);
    if (!match) continue;
    if (/\b(?:reached|exceeded|hit) (?:the )?$/.test(text.slice(0, match.index))
      || /^ (?:has been |was |is )?(?:reached|exceeded|hit)\b/.test(text.slice(match.index + match[0].length))) return true;
  }

  const zh = text.replaceAll(' ', '');
  if (/(?:未|未能|没|没有|未曾|不曾)(?:达|超|触及)|(?:上限|限制)(?:后|时|前)/.test(zh)) return false;
  return /(?:达到|达|超过|超出|触及)了?(?:本次|当前|单次|每个|每次)?(?:会话|对话|聊天)?的?(?:最大|最多)?100轮次?(?:对话|会话|聊天)?的?(?:限制|上限)/.test(zh)
    || /(?:对话|会话|聊天)(?:轮数|轮次|回合数)(?:已|已经)?(?:达到|达|超出|超过)了?(?:最大)?(?:上限|限制)(?:为|是)?[（(:：]?100(?:轮|[)）]|$)/.test(zh)
    || /(?:对话|会话|聊天)(?:已|已经)?(?:达到|达|超出|超过)了?(?:最大轮数|上限|限制)[（(:：]?100轮/.test(zh)
    || /(?:最大(?:对话|会话)轮数|(?:对话|会话|聊天)的?(?:轮数|轮次|回合数)?(?:最多(?:支持|允许)?|上限|限制为|不能超过|最大轮数(?:限制)?))(?:为|是)?[（(:：]?100轮/.test(zh)
    || /(?:达到|达|超过|超出)最大(?:会话|对话)轮数[（(]100[)）]/.test(zh)
    || /(?<![\d.,])100轮(?:对话|会话|聊天)?(?:已达(?:到)?上限|(?:上限|限制)已达(?:到)?)/.test(zh);
}

// The Host exposes the resolved policy, but its executor belongs to an open
// agent step. Summary calls run before that step and have their own budget.
export function retryDelay(policy, failure, retries, random = Math.random) {
  if (policy?.mode === 'normal') {
    if (retries >= policy.maxRetries || !policy.retryableCodes.includes(failure.code)) return;
  } else if (policy?.mode !== 'always') return;

  const after = failure.providerRetryAfterMs;
  if (Number.isFinite(after) && after > 0) {
    if (after <= policy.maxDelayMs) return after;
    if (policy.mode === 'normal') return;
  }
  const base = Math.min(policy.maxDelayMs, policy.initialDelayMs * 2 ** Math.min(retries, 1024));
  const factor = 1 - policy.jitterRatio + 2 * policy.jitterRatio * random();
  return Math.min(policy.maxDelayMs, base * factor);
}
