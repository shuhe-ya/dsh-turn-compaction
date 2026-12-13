import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pinChannelGroups, groupChannels, channelDisclosureLabel, parseTriggerTurns, channelUpdate, channelDisplayEnabled, matchesChannelUpdate, channelDraftValue, hasUnsavedChannelDrafts } from '../src/channel-view.js';

const route = (id, enabled = false, name = id) => ({ id, name, enabled });
const ids = group => group.map(channel => channel.id);

test('只有已开启渠道直接展示，其余归入折叠组且不修改输入', () => {
  const channels = Object.freeze([route('off-first'), route('on-a', true), route('off-b'), route('on-b', true)].map(Object.freeze));
  const groups = groupChannels(channels, pinChannelGroups(channels));
  assert.deepEqual(ids(groups.primary), ['on-a', 'on-b']);
  assert.deepEqual(ids(groups.other), ['off-first', 'off-b']);
  assert.equal(channelDisclosureLabel(groups), 'otherChannels');
  assert.deepEqual(channels.map(channel => channel.enabled), [false, true, false, true]);
});

test('零开启时只有选择入口对应的折叠组，全开启时无其他渠道', () => {
  const closed = [route('a'), route('b')];
  const groups = groupChannels(closed, pinChannelGroups(closed));
  assert.deepEqual(groups.primary, []);
  assert.equal(groups.other.length, 2);
  assert.equal(channelDisclosureLabel(groups), 'chooseChannels');
  const opened = closed.map(channel => ({ ...channel, enabled: true }));
  assert.deepEqual(groupChannels(opened, pinChannelGroups(opened)).other, []);
  assert.deepEqual(groupChannels([], []), { primary: [], other: [] });
});

test('开关保存后行保留原分组，不突然移动或失去操作位置', () => {
  const channels = [route('a', true), route('b')];
  const pinned = pinChannelGroups(channels);
  const changed = [route('a', false), route('b', true)];
  const groups = groupChannels(changed, pinned);
  assert.deepEqual(ids(groups.primary), ['a']);
  assert.deepEqual(ids(groups.other), ['b']);
  assert.equal(groups.primary[0].enabled, false);
  assert.equal(groups.other[0].enabled, true);
});

test('重新读取后依据最新开关重新分组，新增和移除渠道不产生幽灵行', () => {
  const channels = [route('a', true), route('b')];
  const pinned = pinChannelGroups(channels);
  const changed = [route('b', true), route('new')];
  assert.deepEqual(groupChannels(changed, pinned).primary, []);
  const refreshed = groupChannels(changed, pinChannelGroups(changed));
  assert.deepEqual(ids(refreshed.primary), ['b']);
  assert.deepEqual(ids(refreshed.other), ['new']);
});

test('渠道按ID分组，同名渠道仍各自独立并保持目录顺序', () => {
  const channels = [route('first', false, 'same'), route('second', true, 'same'), route('third', true, 'same')];
  const groups = groupChannels(channels, pinChannelGroups(channels));
  assert.deepEqual(ids(groups.primary), ['second', 'third']);
  assert.deepEqual(ids(groups.other), ['first']);
});

test('浏览器内联分组函数与受测纯函数一致，默认折叠且保存不重排', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const normalize = text => text.split('\n').map(line => line.trim()).join('\n');
  for (const fn of [pinChannelGroups, groupChannels, channelDisclosureLabel, parseTriggerTurns, channelUpdate, channelDisplayEnabled, matchesChannelUpdate, channelDraftValue, hasUnsavedChannelDrafts]) {
    assert.ok(normalize(source).includes(normalize(fn.toString())), `${fn.name}: client copy differs`);
  }
  assert.ok(source.includes("h('details', { className:'tc-other', ref:otherDetails },"));
  assert.ok(source.includes('if (needsAttention && otherDetails.current) otherDetails.current.open = true;'));
  assert.ok(source.includes('const enabled = channelDisplayEnabled(route, pending, queued);'));
  assert.ok(source.includes('void updateChannel(route, !enabled)'));
  assert.ok(source.includes('void retryChannel(route.id)'));
  assert.ok(source.includes("h('summary', { 'aria-controls':otherId }"));
  assert.ok(source.includes("grouping:state.grouping + 1"));
  assert.ok(source.includes('const store = createChannelStore({ request });'));
  assert.ok(source.includes('React.useMemo(() => pinChannelGroups(routes), [view.grouping])'));
});

test('次数输入只接受至少2的安全整数，支持80和90，不把空输入当0', () => {
  assert.equal(parseTriggerTurns('80'),80);
  assert.equal(parseTriggerTurns('90'),90);
  assert.equal(parseTriggerTurns(' 80 '),80);
  assert.equal(parseTriggerTurns('2'),2);
  for (const value of ['', ' ', '1', '0', '-1', '80.5', 'invalid', 'Infinity', String(Number.MAX_SAFE_INTEGER + 1), null]) assert.equal(parseTriggerTurns(value),null);
});

test('关闭中修改次数不启用，重新开启保留80而不是重置90', () => {
  const off = { id:'a', enabled:false, triggerTurns:90 };
  const edit = channelUpdate(off,'80');
  assert.deepEqual(edit.patch,{provider:'a',triggerTurns:80});
  assert.deepEqual(edit.target,{id:'a',enabled:false,triggerTurns:80});
  const enabled = channelUpdate({...off,triggerTurns:80},undefined,true);
  assert.deepEqual(enabled.patch,{provider:'a',enabled:true});
  assert.equal(enabled.target.triggerTurns,80);
  const disabled = channelUpdate({id:'a',enabled:true,triggerTurns:80},undefined,false);
  assert.deepEqual(disabled.patch,{provider:'a',enabled:false});
  assert.equal(disabled.target.triggerTurns,80);
});

test('编辑次数后点开关合并为一次渠道更新，不丢掉输入值', () => {
  const result = channelUpdate({id:'a',enabled:false,triggerTurns:90},'80',true);
  assert.deepEqual(result.patch,{provider:'a',triggerTurns:80,enabled:true});
  assert.deepEqual(result.target,{id:'a',triggerTurns:80,enabled:true});
});

test('次数未改不写入，非法草稿不提交或启用渠道', () => {
  const provider = {id:'a',enabled:false,triggerTurns:80};
  assert.equal(channelUpdate(provider,'080').patch,null);
  const invalid = channelUpdate(provider,'',true);
  assert.equal(invalid.valid,false);
  assert.equal(invalid.patch,null);
});

test('非法草稿仍允许关闭，关闭补丁只含开关并保留已保存次数', () => {
  for (const draft of ['', '1', '80.5']) {
    const update = channelUpdate({ id:'a', enabled:true, triggerTurns:80 }, draft, false);
    assert.equal(update.valid, true);
    assert.deepEqual(update.patch, { provider:'a', enabled:false });
    assert.deepEqual(update.target, { id:'a', enabled:false, triggerTurns:80 });
    assert.equal(update.preserveDraft, true);
  }
});

test('保存结果必须同时符合渠道、开关和次数，不能只凭开关声称保存成功', () => {
  const target={id:'a',enabled:true,triggerTurns:80};
  assert.equal(matchesChannelUpdate({providers:[{...target}]},target),true);
  assert.equal(matchesChannelUpdate({providers:[{...target,triggerTurns:90}]},target),false);
  assert.equal(matchesChannelUpdate({providers:[{...target,enabled:false}]},target),false);
  assert.equal(matchesChannelUpdate({providers:[{...target,id:'b'}]},target),false);
});

test('已移除渠道的孤立草稿不再触发离开警告，重现渠道时仍可保留', () => {
 const drafts={removed:'80',current:'90'};
 const data={providers:[{id:'current',triggerTurns:90}]};
 assert.equal(hasUnsavedChannelDrafts(data,drafts),false);
 assert.equal(hasUnsavedChannelDrafts({providers:[{id:'removed',triggerTurns:90}]},drafts),true);
 assert.equal(drafts.removed,'80');
 assert.equal(hasUnsavedChannelDrafts(null,drafts),false);
});

test('草稿仅按自有渠道ID读取，不把原型属性当作用户输入', () => {
 const values={};
 assert.equal(channelDraftValue(values,'toString'),undefined);
 assert.equal(channelDraftValue(values,'__proto__'),undefined);
 const drafts={['__proto__']:'80'};
 assert.equal(channelDraftValue(drafts,'__proto__'),'80');
 assert.equal(hasUnsavedChannelDrafts({providers:[{id:'__proto__',triggerTurns:90}]},drafts),true);
});
