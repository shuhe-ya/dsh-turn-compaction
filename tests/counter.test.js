import test from 'node:test';
import assert from 'node:assert/strict';
import { initialCounter, applyCounter } from '../src/counter.js';
import { selectRange } from '../src/range.js';
import { mockHistory } from './fixtures.js';

const surface = (seq, type = 'assistant/message') => ({ seq, type, data: {}, surfaceOp: 'append' });

test('按模型回复计数，不把用户输入、多个工具或摘要辅助请求当新回复', () => {
  let state = initialCounter();
  state = applyCounter(state, surface(0, 'user/message'));
  state = applyCounter(state, { ...surface(1), data: { message: { content: Array(3).fill({ type: 'tool-call' }) } } });
  for (let seq = 2; seq < 5; seq += 1) state = applyCounter(state, surface(seq, 'tool/result'));
  const previous = state;
  state = applyCounter(state, { seq: 5, type: 'compaction/summary', data: { rawOutput: 'ignored' } });
  assert.equal(state.count, 1);
  assert.equal(state, previous);
});

test('已提交的中断回复保守计入，纯失败 attempt 不计入', () => {
  let state = applyCounter(initialCounter(), { ...surface(0), data: { interrupted: true } });
  const previous = state;
  state = applyCounter(state, { seq: 1, type: 'assistant/attempt', data: {} });
  assert.equal(state.count, 1);
  assert.equal(state, previous);
});

test('摘要替换减少有效计数但不修改原状态', () => {
  const old = [0, 1, 2, 3, 4].reduce((state, seq) => applyCounter(state, surface(seq)), initialCounter());
  const next = applyCounter(old, { seq: 20, type: 'user/message', data: {}, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 2 } });
  assert.equal(old.count, 5);
  assert.deepEqual(old.nodes.map(node => node.seq), [0, 1, 2, 3, 4]);
  assert.equal(next.count, 2);
  assert.deepEqual(next.nodes.map(node => node.seq), [20, 3, 4]);
});

test('再次替换按当前位置处理，不能把 seq 当数值区间', () => {
  let state = [0, 1, 2, 3, 4].reduce((value, seq) => applyCounter(value, surface(seq)), initialCounter());
  state = applyCounter(state, { seq: 20, type: 'user/message', data: {}, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 2 } });
  state = applyCounter(state, { seq: 30, type: 'user/message', data: {}, surfaceOp: { op: 'replace', startSeq: 20, endSeq: 3 } });
  assert.equal(state.count, 1);
  assert.deepEqual(state.nodes.map(node => node.seq), [30, 4]);
});

test('恢复和 checkpoint 尾部重放与完整重放一致', () => {
  const events = [surface(0), surface(1), surface(2),
    { seq: 3, type: 'user/message', data: {}, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 1 } }, surface(4)];
  const all = events.reduce(applyCounter, initialCounter());
  const checkpoint = JSON.parse(JSON.stringify(events.slice(0, 3).reduce(applyCounter, initialCounter())));
  assert.deepEqual(events.slice(3).reduce(applyCounter, checkpoint), all);
});

test('计数不复制原始输入内容，并可作为纯 JSON 保存', () => {
  const state = applyCounter(initialCounter(), { ...surface(0), data: { message: { content: [{ type: 'text', text: 'private-input-sentinel' }] } } });
  assert.ok(!JSON.stringify(state).includes('private-input-sentinel'));
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});

test('原生成功 end 与失败后已替换历史状态可区分', () => {
  let state = applyCounter(initialCounter(), surface(0));
  state = applyCounter(state, { seq: 1, type: 'compaction/start', data: { compactionId: 'a' } });
  state = applyCounter(state, { seq: 2, type: 'user/message', data: { source: { kind: 'compact-checkpoint', compactionId: 'a' } }, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 } });
  state = applyCounter(state, { seq: 3, type: 'compaction/end', data: { compactionId: 'a', error: 'commit failure' } });
  assert.equal(state.activeCompaction, '');
  assert.equal(state.count, 0);
  assert.equal(state.lastCompactionSucceeded, false);
  assert.equal(state.unsafePartialCompaction, true);
  state = applyCounter(state, { seq: 4, type: 'compaction/start', data: { compactionId: 'b' } });
  state = applyCounter(state, { seq: 5, type: 'compaction/end', data: { compactionId: 'b' } });
  assert.equal(state.lastCompactionId, 'b');
  assert.equal(state.lastCompactionSucceeded, true);
  assert.equal(state.unsafePartialCompaction, false);
});

test('seed 边界不清空有效回复，但未关闭且已替换的事务保持不安全标记', () => {
  let state = applyCounter(initialCounter(), surface(0));
  state = applyCounter(state, { seq: 1, type: 'compaction/start', data: { compactionId: 'a' } });
  state = applyCounter(state, { seq: 2, type: 'user/message', data: { source: { kind: 'compact-checkpoint', compactionId: 'a' } }, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 } });
  state = applyCounter(state, surface(3));
  state = applyCounter(state, { seq: 4, type: 'session/end-seed', data: {} });
  assert.equal(state.count, 1);
  assert.equal(state.activeCompaction, '');
  assert.equal(state.unsafePartialCompaction, true);
});

test('坏替换区间明确报错，不悄悄重置计数', () => {
  const state = applyCounter(initialCounter(), surface(0));
  assert.throws(() => applyCounter(state, { seq: 1, type: 'user/message', data: {}, surfaceOp: { op: 'replace', startSeq: 9, endSeq: 0 } }), /不一致/);
  assert.equal(state.count, 1);
});

test('选择保留 6 次回复的前缀，不压缩系统头，也不压空范围', () => {
  const history = mockHistory(90);
  const range = selectRange(history.session, history.readState(), 6, { before: () => true, after: () => true });
  assert.deepEqual(range, { start: 1, end: 84 });
  assert.equal(selectRange(history.session, history.readState(), 90, { before: () => true, after: () => true }), null);
});

test('工具切口不平衡时向前保留完整单元，而不是切断配对', () => {
  const history = mockHistory(90);
  const range = selectRange(history.session, history.readState(), 6, {
    before: (_session, seq) => seq !== 85, after: (_session, seq) => seq !== 84,
  });
  assert.deepEqual(range, { start: 1, end: 83 });
});

test('投影与真实 surface 不一致时停止，不按过期状态压缩', () => {
  const history = mockHistory(90);
  assert.throws(() => selectRange({ surface: { nodes: [999] } }, history.readState(), 6, { before: () => true, after: () => true }), /不一致/);
});
