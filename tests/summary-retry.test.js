import test from 'node:test';
import assert from 'node:assert/strict';
import { isHundredTurnLimit, retryDelay } from '../src/summary-retry.js';

const timing = { initialDelayMs: 100, maxDelayMs: 400, jitterRatio: 0.25 };
const normal = { ...timing, mode: 'normal', maxRetries: 5, retryableCodes: ['TRANSPORT', 'EXTRA'] };
const always = { ...timing, mode: 'always' };
const transport = { code: 'TRANSPORT', message: 'offline' };
const midpoint = () => 0.5;

test('仅临时错误按渠道错误码与次数判定，0 次和缺少策略不安排重试', () => {
  assert.equal(retryDelay(undefined, transport, 0), undefined);
  assert.equal(retryDelay({ ...normal, maxRetries: 0 }, transport, 0), undefined);
  assert.equal(retryDelay(normal, { code: 'EXTRA' }, 0, midpoint), 100);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => retryDelay(normal, transport, i, midpoint)),
    [100, 200, 400, 400, 400, undefined]);
  const http2 = { code: 'PI_AI_ERROR', message: 'Upstream HTTP/2 stream failed' };
  assert.equal(retryDelay(normal, http2, 0), undefined);
  assert.equal(retryDelay({ ...normal, retryableCodes: ['PI_AI_ERROR'] }, http2, 0, midpoint), 100);
});

test('所有错误不设次数上限，含鉴权、配额、上下文和未分类错误', () => {
  for (const code of ['AUTH', 'QUOTA', 'CONTEXT_WINDOW_EXCEEDED', 'PI_AI_ERROR', 'ABORTED']) {
    assert.equal(retryDelay(always, { code }, 1500, midpoint), 400);
  }
});

test('官方等待参数包含对称抖动、单次上限和两种模式的 Retry-After 边界', () => {
  assert.equal(retryDelay(normal, transport, 0, () => 0), 75);
  assert.equal(retryDelay(normal, transport, 0, () => 1), 125);
  assert.equal(retryDelay(normal, transport, 3, () => 0), 300);
  assert.equal(retryDelay(normal, transport, 3, () => 1), 400);
  for (const policy of [normal, always]) {
    for (const ms of [7, 400]) {
      assert.equal(retryDelay(policy, { ...transport, providerRetryAfterMs: ms }, 0, () => assert.fail()), ms);
    }
    const tooLong = retryDelay(policy, { ...transport, providerRetryAfterMs: 401 }, 0, midpoint);
    assert.equal(tooLong, policy === normal ? undefined : 100);
    for (const value of [0, -5, Infinity, NaN]) {
      assert.equal(retryDelay(policy, { ...transport, providerRetryAfterMs: value }, 1, midpoint), 200);
    }
  }
});

test('时间配额、请求次数和否定语句仍适用渠道策略', () => {
  for (const message of [
    'You have reached the 100-turn limit for today', 'Maximum 100 turns reached in 24 hours',
    'Rate limit of 100 turns exceeded', 'Request limit of 100 rounds exceeded',
    'Daily maximum 100 turns reached', 'reached the 100-turn limit per 24h',
    '今日对话已达到100轮上限', '每24小时最多对话100轮，已达到100轮限制',
    '已达100轮限制，请明天再试', '每5分钟已达到100轮限制', '未曾达到100轮上限',
    '对话轮数已达上限（1000轮）', '该会话已达到100轮限制了吗？', '已达100轮限制/天',
    '1,100-turn limit reached', '2.100-turn limit exceeded', '对话未能达到100轮限制',
    'Daily limit of 100 turns exceeded', '每月已达到100轮上限', '尚未触及100轮上限',
  ]) assert.equal(isHundredTurnLimit(message), false, message);
});

test('仅在上游明确报出对话的 100 轮上限时停止，文案均为合成样例', () => {
  for (const message of [
    '429 Maximum 100 turns reached', 'Maximum number of turns (100) exceeded',
    'You have reached the 100-turn limit.', 'Conversation limit of 100 turns exceeded',
    'This conversation is limited to 100 turns.', 'Exceeded the maximum of 100 rounds.',
    'The maximum number of turns for this conversation (100) has been exceeded.',
    'You have reached the maximum number of turns (100) for this conversation.',
    'Conversation exceeded the maximum allowed number of turns (100).',
    'Maximum turns (100) reached. Please do not retry.',
    'Maximum conversation length of 100 turns exceeded', 'Conversation turn limit exceeded: 100',
    'Maximum number of turns exceeded (100)', '对话已达到上限（100轮）', '本次会话已达到最大轮数（100轮）',
    '对话轮次限制为100轮', '该会话已超过最大对话轮数（100）',
    '已达到 100 轮对话上限，请开启新会话', '当前会话已超过100轮限制', '对话轮数已达上限（100轮）',
    '会话已达到100轮限制，每天可能发生多次', '已达到对话最大轮数限制（100轮）',
    '本次对话最多支持 100 轮', '对话回合数不能超过100轮', '已达到最大对话轮数（100轮）',
  ]) assert.equal(isHundredTurnLimit(message), true, message);
  for (const message of [
    undefined, '100', '429', '100 turns', 'Rate limit reached: 100 requests per minute',
    '100 turns left', 'Not yet reached the 100-turn limit', 'maximum 100 turns per minute reached',
    'maximum 1000 turns reached', 'maximum 1100 turns reached', '100 tokens limit exceeded',
    'Maximum turns reached', 'Upstream HTTP/2 stream failed', 'context window exceeded by 100 tokens',
    'turn limit 1000 exceeded', 'turn limit 100,000 exceeded', 'request #100: turn limit exceeded',
    'turn limit 100 tokens exceeded', 'reached turn limit 100 tokens', 'rate limit exceeded; maximum 100 turns available',
    'Rate limit exceeded, you can send a maximum of 100 turns', "You haven't reached the 100-turn limit",
    '已达到 1000 轮对话上限', '本月剩余 100 轮', '每分钟最多100轮', '已达到 100 次请求限制',
    '还没有达到100轮上限', '对话轮数已达到上限（100,000）', '达到100轮对话上限后再提醒我',
    '模型上下文上限为 100 个 token', '未达到100轮上限', '100 轮之前的历史',
  ]) assert.equal(isHundredTurnLimit(message), false, String(message));
});
