import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createChannelStore } from '../src/channel-store.js';
import { channelDisplayEnabled } from '../src/channel-view.js';

const deferred = () => Promise.withResolvers();
const route = (id, enabled = false, triggerTurns = 90) => ({ id, name:id, enabled, triggerTurns });
function fixture(providers = [route('a', true), route('b')]) {
  let revision = 1;
  let data = { providers:structuredClone(providers), rules:[], editable:true, active:true, revision:String(revision) };
  const calls = [];
  let beforePost = null;
  let getFailure = null;
  const snapshot = () => structuredClone(data);
  const change = (id, patch) => {
    data.providers = data.providers.map(provider => provider.id === id ? { ...provider, ...patch } : provider);
    data.revision = String(++revision);
  };
  const request = async payload => {
    calls.push(payload === undefined ? { method:'GET' } : { method:'POST', ...structuredClone(payload) });
    if (!payload) {
      if (getFailure) throw getFailure;
      return snapshot();
    }
    if (beforePost) await beforePost(payload);
    if (payload.revision !== data.revision) throw Object.assign(new Error('revision conflict'), { status:409 });
    const { provider, enabled, triggerTurns } = payload;
    change(provider, { ...(enabled === undefined ? {} : { enabled }), ...(triggerTurns === undefined ? {} : { triggerTurns }) });
    return snapshot();
  };
  const store = createChannelStore({ request });
  return { store, calls, snapshot, change, setBeforePost:fn => { beforePost = fn; }, setGetFailure:error => { getFailure = error; } };
}
const posts = f => f.calls.filter(call => call.method === 'POST');
const saved = (f, id = 'a') => f.store.getSnapshot().data.providers.find(provider => provider.id === id);

test('非法次数不阻止独立关闭：保存原阈值、保留草稿及错误且不谎报次数已存', async () => {
  for (const value of ['', '1', '80.5']) {
    const f = fixture(); await f.store.load();
    f.store.setDraft('a', value);
    assert.equal((await f.store.updateChannel('a', false)).status, 'saved');
    assert.deepEqual(posts(f)[0], { method:'POST', provider:'a', enabled:false, revision:'1' });
    assert.equal(saved(f).triggerTurns, 90); assert.equal(saved(f).enabled, false);
    assert.equal(f.store.getSnapshot().drafts.a, value);
    assert.equal(f.store.getSnapshot().fieldErrors.a, 'invalidTurns');
    assert.equal(f.store.getSnapshot().announcement.key, 'disabled');
    assert.equal((await f.store.updateChannel('a', true)).status, 'invalid');
    assert.equal(posts(f).length, 1);
    f.store.dispose();
  }
});

test('自动刷新检测同渠道外部修改：保留输入并阻止Enter或离行静默覆盖', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 });
  await f.store.load();
  assert.equal(saved(f).triggerTurns, 70); assert.equal(f.store.getSnapshot().drafts.a, '80');
  assert.ok(f.store.getSnapshot().conflicts.a);
  assert.equal((await f.store.updateChannel('a')).status, 'conflict');
  assert.equal(posts(f).length, 0);
  assert.equal((await f.store.applyMine('a')).status, 'saved');
  assert.equal(saved(f).triggerTurns, 80);
  assert.equal(posts(f)[0].revision, '2');
  assert.equal(f.store.getSnapshot().drafts.a, undefined);
  assert.equal(f.store.getSnapshot().conflicts.a, undefined);
});

test('采用当前设置只在显式选择后丢弃草稿，不写入', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
  assert.equal(f.store.useLatest('a'), true);
  assert.equal(f.store.getSnapshot().drafts.a, undefined);
  assert.equal(f.store.getSnapshot().conflicts.a, undefined);
  assert.equal(saved(f).triggerTurns, 70); assert.equal(posts(f).length, 0);
});

test('显式应用期间服务器又改值仍409，保持草稿和冲突，不自动重复写入', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
  f.setBeforePost(() => { f.change('a', { triggerTurns:60 }); f.setBeforePost(null); });
  assert.equal((await f.store.applyMine('a')).status, 'conflict');
  assert.equal(saved(f).triggerTurns, 60); assert.equal(f.store.getSnapshot().drafts.a, '80');
  assert.ok(f.store.getSnapshot().conflicts.a); assert.equal(posts(f).length, 1);
});

test('冲突草稿可独立关闭，关闭保留当前保存次数和未解决草稿', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
  assert.equal((await f.store.updateChannel('a', false)).status, 'saved');
  assert.deepEqual(posts(f)[0], { method:'POST', provider:'a', enabled:false, revision:'2' });
  assert.equal(saved(f).triggerTurns, 70); assert.equal(saved(f).enabled, false);
  assert.equal(f.store.getSnapshot().drafts.a, '80'); assert.ok(f.store.getSnapshot().conflicts.a);
  await f.store.applyMine('a');
  assert.equal(saved(f).triggerTurns, 80); assert.equal(saved(f).enabled, false);
});

test('关闭请求途中新增的开启冲突意图不会被旧响应清除，显式应用后开启', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async payload => { if (payload.enabled === false) { entered.resolve(); await gate.promise; } });
  const closing = f.store.updateChannel('a', false); await entered.promise;
  assert.equal((await f.store.updateChannel('a', true)).status, 'conflict');
  assert.equal(f.store.getSnapshot().conflicts.a.enabled, true);
  gate.resolve(); assert.equal((await closing).status, 'saved');
  assert.equal(f.store.getSnapshot().conflicts.a.enabled, true);
  assert.equal(f.store.getSnapshot().drafts.a, '80');
  assert.equal((await f.store.applyMine('a')).status, 'saved');
  assert.equal(saved(f).enabled, true); assert.equal(saved(f).triggerTurns, 80);
  assert.deepEqual(posts(f).map(call => [call.enabled, call.triggerTurns]), [[false, undefined], [true, 80]]);
});

test('关闭响应只清除发起关闭时已有的开启冲突意图', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
  await f.store.updateChannel('a', true);
  assert.equal((await f.store.updateChannel('a', false)).status, 'saved');
  assert.equal(f.store.getSnapshot().conflicts.a.enabled, undefined);
  assert.equal((await f.store.applyMine('a')).status, 'saved');
  assert.equal(saved(f).enabled, false); assert.equal(saved(f).triggerTurns, 80);
});

for (const outcome of ['conflict', 'confirmed-read', 'unconfirmed-read']) {
  test(`关闭请求${outcome}保留请求途中新增的开启意图`, async () => {
    const f = fixture(); await f.store.load();
    f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
    const gate = deferred(), entered = deferred();
    f.setBeforePost(async () => {
      entered.resolve(); await gate.promise; f.setBeforePost(null);
      if (outcome === 'conflict') {
        f.change('a', { triggerTurns:60 });
        throw Object.assign(new Error('conflict'), { status:409 });
      }
      if (outcome === 'confirmed-read') f.change('a', { enabled:false });
      throw new Error('response lost');
    });
    const closing = f.store.updateChannel('a', false); await entered.promise;
    await f.store.updateChannel('a', true); gate.resolve();
    assert.equal((await closing).status, outcome === 'conflict' ? 'conflict' : outcome === 'confirmed-read' ? 'saved' : 'failed');
    assert.equal(f.store.getSnapshot().conflicts.a.enabled, true);
    assert.equal(f.store.getSnapshot().drafts.a, '80');
    assert.equal(posts(f).length, 1);
    assert.equal((await f.store.applyMine('a')).status, 'saved');
    assert.equal(saved(f).enabled, true); assert.equal(saved(f).triggerTurns, 80);
    assert.equal(posts(f).length, 2);
  });
}

test('关闭途中先开启再关闭以最后一次关闭为准，重复关闭无需额外写入', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '80'); f.change('a', { triggerTurns:70 }); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async () => { entered.resolve(); await gate.promise; });
  const closing = f.store.updateChannel('a', false); await entered.promise;
  await f.store.updateChannel('a', true);
  const closingAgain = f.store.updateChannel('a', false);
  assert.equal(closing, closingAgain);
  assert.equal(f.store.getSnapshot().conflicts.a.enabled, false);
  gate.resolve(); await closingAgain;
  assert.equal(f.store.getSnapshot().conflicts.a.enabled, undefined);
  assert.equal(posts(f).length, 1);
  assert.equal((await f.store.applyMine('a')).status, 'saved');
  assert.equal(saved(f).enabled, false); assert.equal(saved(f).triggerTurns, 80);
});

test('跨行blur保存期间开关入队并串行完成，不丢第二行点击', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async payload => { if (payload.provider === 'a') { entered.resolve(); await gate.promise; } });
  f.store.setDraft('a', '80'); const first = f.store.updateChannel('a'); await entered.promise;
  const second = f.store.updateChannel('b', true);
  assert.equal(posts(f).length, 1); assert.equal(f.store.getSnapshot().queued[0].id, 'b');
  gate.resolve(); assert.deepEqual((await Promise.all([first, second])).map(result => result.status), ['saved', 'saved']);
  assert.equal(saved(f, 'a').triggerTurns, 80); assert.equal(saved(f, 'b').enabled, true);
  assert.deepEqual(posts(f).map(call => call.revision), ['1', '2']);
});

test('保存途中继续输入不会被旧响应清除，后续保存按自己已确认版本继续', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async () => { entered.resolve(); await gate.promise; });
  f.store.setDraft('a', '80'); const first = f.store.updateChannel('a'); await entered.promise;
  f.store.setDraft('a', '75'); gate.resolve(); await first;
  assert.equal(saved(f).triggerTurns, 80); assert.equal(f.store.getSnapshot().drafts.a, '75');
  assert.equal(f.store.getSnapshot().conflicts.a, undefined);
  assert.equal((await f.store.updateChannel('a')).status, 'saved');
  assert.equal(saved(f).triggerTurns, 75); assert.equal(f.store.getSnapshot().drafts.a, undefined);
});

test('保存途中继续输入并离行，排队的新草稿不会被清除或错误标成冲突', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async () => { entered.resolve(); await gate.promise; });
  f.store.setDraft('a', '80'); const first = f.store.updateChannel('a'); await entered.promise;
  f.store.setDraft('a', '75'); const second = f.store.updateChannel('a'); gate.resolve();
  assert.deepEqual((await Promise.all([first, second])).map(result => result.status), ['saved','saved']);
  assert.equal(saved(f).triggerTurns, 75); assert.equal(f.store.getSnapshot().drafts.a, undefined);
});

test('排队关闭非法草稿后继续编辑，新输入保留且不会被关闭请求顺带保存', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async payload => { if (payload.provider === 'b') { entered.resolve(); await gate.promise; } });
  const first = f.store.updateChannel('b', true); await entered.promise;
  f.store.setDraft('a', ''); const closing = f.store.updateChannel('a', false);
  f.store.setDraft('a', '80'); gate.resolve(); await Promise.all([first, closing]);
  assert.equal(saved(f).enabled, false); assert.equal(saved(f).triggerTurns, 90);
  assert.equal(f.store.getSnapshot().drafts.a, '80'); assert.equal(f.store.getSnapshot().conflicts.a, undefined);
  await f.store.updateChannel('a'); assert.equal(saved(f).triggerTurns, 80); assert.equal(saved(f).enabled, false);
});

test('仅开关保存遇409也保留明确意图，显式应用后使用最新次数', async () => {
  const f = fixture([route('a', false)]); await f.store.load();
  f.setBeforePost(() => { f.change('a', { triggerTurns:70 }); f.setBeforePost(null); });
  assert.equal((await f.store.updateChannel('a', true)).status, 'conflict');
  assert.equal(f.store.getSnapshot().conflicts.a.enabled, true); assert.equal(f.store.getSnapshot().drafts.a, undefined);
  assert.equal((await f.store.applyMine('a')).status, 'saved');
  assert.equal(saved(f).enabled, true); assert.equal(saved(f).triggerTurns, 70);
});

test('保存失败读取外部变化后不把后续旧草稿用新revision覆盖', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async payload => {
    if (payload.provider === 'a') { entered.resolve(); await gate.promise; f.change('b', { triggerTurns:60 }); throw Object.assign(new Error('conflict'), { status:409 }); }
  });
  f.store.setDraft('a', '80'); const first = f.store.updateChannel('a'); await entered.promise;
  f.store.setDraft('b', '75'); const second = f.store.updateChannel('b'); gate.resolve();
  assert.deepEqual((await Promise.all([first, second])).map(result => result.status), ['conflict','conflict']);
  assert.equal(posts(f).length, 1); assert.equal(saved(f, 'b').triggerTurns, 60);
  assert.equal(f.store.getSnapshot().drafts.b, '75'); assert.ok(f.store.getSnapshot().conflicts.b);
});

test('未知保存结果暂停未发送队列，刷新确认后继续，无自动重试原写入', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async () => { entered.resolve(); await gate.promise; throw new Error('network'); });
  f.store.setDraft('a', '80'); const first = f.store.updateChannel('a'); await entered.promise;
  const second = f.store.updateChannel('b', true); f.setGetFailure(new Error('offline')); gate.resolve();
  assert.equal((await first).status, 'uncertain'); assert.equal(posts(f).length, 1);
  assert.equal(f.store.getSnapshot().queued.length, 1); assert.equal(f.store.getSnapshot().verified, false);
  f.setGetFailure(null); f.setBeforePost(null); await f.store.load();
  assert.equal((await second).status, 'saved'); assert.equal(posts(f).length, 2);
  assert.equal(saved(f).triggerTurns, 90); assert.equal(f.store.getSnapshot().drafts.a, '80');
});

test('连续开关意图按顺序执行，重复离行不会重复提交', async () => {
  const f = fixture([route('a', false)]); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async () => { entered.resolve(); await gate.promise; });
  const on = f.store.updateChannel('a', true); await entered.promise;
  const off = f.store.updateChannel('a', false); const onAgain = f.store.updateChannel('a', true);
  gate.resolve(); await Promise.all([on, off, onAgain]);
  assert.deepEqual(posts(f).map(call => call.enabled), [true,false,true]);
  f.store.setDraft('a', '80'); const one = f.store.updateChannel('a'), duplicate = f.store.updateChannel('a');
  assert.equal(one, duplicate); await one;
  assert.equal(posts(f).filter(call => call.triggerTurns === 80).length, 1);
});

test('dispose不发送排队请求，活动请求结束后也不读取或写入其他内容', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(), entered = deferred();
  f.setBeforePost(async () => { entered.resolve(); await gate.promise; throw new Error('aborted'); });
  const first = f.store.updateChannel('a', false); await entered.promise;
  const second = f.store.updateChannel('b', true); f.store.dispose(); gate.resolve();
  assert.equal((await first).status, 'disposed'); assert.equal((await second).status, 'disposed');
  assert.equal(f.calls.length, 2); assert.equal(posts(f).length, 1);
});

test('无实际修改的输入不形成幽灵草稿，其他渠道变化不产生误冲突', async () => {
  const f = fixture(); await f.store.load();
  f.store.setDraft('a', '090'); assert.equal(f.store.getSnapshot().drafts.a, undefined);
  f.store.setDraft('a', '80'); f.change('b', { enabled:true }); await f.store.load();
  assert.equal(f.store.getSnapshot().conflicts.a, undefined);
  await f.store.updateChannel('a'); assert.equal(saved(f).triggerTurns, 80);
});

const displayed = (f, id) => {
  const { pending, queued } = f.store.getSnapshot();
  return channelDisplayEnabled(saved(f, id), pending, queued);
};

for (const initial of [true, false]) {
  test(`开关从${initial}切换后排队保存次数，再次点击按显示状态反向切换`, async () => {
    const f = fixture([route('a', initial)]); await f.store.load();
    const gate = deferred();
    f.setBeforePost(() => gate.promise);
    const first = f.store.updateChannel('a', !displayed(f, 'a'));
    f.store.setDraft('a', '80');
    const count = f.store.updateChannel('a');
    assert.equal(displayed(f, 'a'), !initial);
    assert.equal(f.store.getSnapshot().queued[0].enabled, !initial);
    const reverse = f.store.updateChannel('a', !displayed(f, 'a'));
    assert.equal(displayed(f, 'a'), initial);
    gate.resolve();
    await Promise.all([first, count, reverse]);
    assert.deepEqual(posts(f).map(({enabled,triggerTurns}) => [enabled,triggerTurns]),
      [[!initial,undefined],[undefined,80],[initial,undefined]]);
    assert.deepEqual(saved(f), route('a', initial, 80));
    assert.deepEqual(f.store.getSnapshot().saveFailures, {});
  });
}

test('另一行占用队列时，本行次数沿用最近一次明确的排队开关意图', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred(); f.setBeforePost(() => gate.promise);
  const first = f.store.updateChannel('a', false);
  const toggle = f.store.updateChannel('b', true);
  f.store.setDraft('b', '78'); const count = f.store.updateChannel('b');
  assert.equal(displayed(f, 'a'), false);
  assert.equal(displayed(f, 'b'), true);
  const seen = [];
  const unsubscribe = f.store.subscribe(() => seen.push(displayed(f, 'b')));
  gate.resolve(); await Promise.all([first, toggle, count]); unsubscribe();
  assert.equal(seen.every(Boolean), true, 'the switch must not flicker while moving from queued to pending');
  assert.deepEqual(saved(f, 'b'), route('b', true, 78));
  assert.equal(Object.hasOwn(posts(f).at(-1), 'enabled'), false);
});

test('前一行失败，另一行保存和刷新后仍能核对原值，离行不重发，显式重试读取新草稿', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred();
  f.setBeforePost(async ({provider}) => { if (provider === 'a') { await gate.promise; throw new Error('offline'); } });
  f.store.setDraft('a','80'); const failed = f.store.updateChannel('a');
  const success = f.store.updateChannel('b', true); gate.resolve();
  assert.deepEqual((await Promise.all([failed,success])).map(r => r.status), ['failed','saved']);
  assert.equal(saved(f).triggerTurns, 90); assert.equal(saved(f,'b').enabled,true);
  await f.store.load();
  assert.equal(f.store.getSnapshot().saveFailures.a.code, 'saveError');
  assert.equal(f.store.getSnapshot().saveFailures.b, undefined);
  assert.equal(f.store.getSnapshot().drafts.a,'80');
  assert.equal((await f.store.updateChannel('a')).status, 'failed');
  assert.equal(posts(f).length, 2);
  f.setBeforePost(null); f.store.setDraft('a','77');
  assert.equal((await f.store.retryChannel('a')).status,'saved');
  assert.equal(posts(f)[2].triggerTurns, 77);
  assert.equal(Object.hasOwn(posts(f)[2], 'enabled'), false);
  assert.deepEqual(f.store.getSnapshot().saveFailures, {});
});

test('开启失败后排队次数可以单独保存，不补发开关，也不抹掉重试入口', async () => {
  const f = fixture(); await f.store.load();
  const gate = deferred();
  f.setBeforePost(async () => { await gate.promise; f.setBeforePost(null); throw new Error('offline'); });
  const toggle = f.store.updateChannel('b', true);
  f.store.setDraft('b','80'); const count = f.store.updateChannel('b');
  gate.resolve(); await Promise.all([toggle,count]);
  assert.deepEqual(saved(f,'b'), route('b',false,80));
  assert.deepEqual(posts(f).map(p => p.enabled), [true,undefined]);
  assert.equal(f.store.getSnapshot().saveFailures.b.enabled, true);
  assert.equal(displayed(f,'b'), false);
  assert.equal((await f.store.retryChannel('b')).status, 'saved');
  assert.deepEqual(saved(f,'b'), route('b',true,80));
  assert.equal(f.store.getSnapshot().saveFailures.b, undefined);
});

test('开关保存失败可以明确放弃，其他行权限错误仍保留', async () => {
  const f = fixture(); await f.store.load();
  f.setBeforePost(() => { throw Object.assign(new Error('forbidden'), { status:403 }); });
  await Promise.all([f.store.updateChannel('a',false),f.store.updateChannel('b',true)]);
  assert.equal(f.store.getSnapshot().saveFailures.a.enabled,false);
  assert.equal(f.store.getSnapshot().saveFailures.b.code,'forbidden');
  assert.equal(f.store.useLatest('a'),true);
  assert.equal(f.store.getSnapshot().saveFailures.a,undefined);
  assert.equal(f.store.getSnapshot().saveFailures.b.enabled,true);
  assert.equal(posts(f).length,2);
});

test('开关和次数一起失败后外部修改，必须核对两项并显式选择', async () => {
  const f = fixture(); await f.store.load();
  f.setBeforePost(() => { throw new Error('offline'); });
  f.store.setDraft('b','80'); await f.store.updateChannel('b',true);
  f.setBeforePost(null); f.change('b',{triggerTurns:70}); await f.store.load();
  assert.equal(f.store.getSnapshot().conflicts.b.enabled,true);
  assert.equal(posts(f).length,1);
  assert.equal((await f.store.applyMine('b')).status,'saved');
  assert.deepEqual(saved(f,'b'), route('b',true,80));
  assert.deepEqual(f.store.getSnapshot().saveFailures,{});
});

test('保存后回读失败，刷新确认已写入的次数，清除待确认提示且不产生虚假冲突', async () => {
  const f = fixture(); await f.store.load();
  f.setBeforePost(() => { f.change('a',{triggerTurns:80}); f.setGetFailure(new Error('offline')); throw new Error('lost response'); });
  f.store.setDraft('a','80');
  assert.equal((await f.store.updateChannel('a')).status,'uncertain');
  assert.equal(f.store.getSnapshot().saveFailures.a.uncertain,true);
  assert.equal((await f.store.retryChannel('a')).status,'unavailable');
  f.setGetFailure(null); await f.store.load();
  assert.deepEqual(f.store.getSnapshot().saveFailures,{});
  assert.deepEqual(f.store.getSnapshot().conflicts,{});
  assert.deepEqual(f.store.getSnapshot().drafts,{});
  assert.equal(posts(f).length,1);
});

test('生产内联store与测试模块完全一致，不通过模拟React或DOM验证', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const normalize = text => text.split('\n').map(line => line.trim()).join('\n');
  assert.ok(normalize(source).includes(normalize(createChannelStore.toString())));
  assert.ok(source.includes('const store = createChannelStore({ request });'));
  assert.ok(source.includes('const blocked = !verified || !data.editable;'));
  assert.ok(source.includes("t('latestValue')")); assert.ok(source.includes("t('localValue')"));
  assert.ok(source.includes('useLatest(route.id)')); assert.ok(source.includes('applyMine(route.id)'));
});
