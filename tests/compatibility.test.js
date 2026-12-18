import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const options = { skip: !process.env.DSH_INSTALL_DIR };

test('宿主版本、压缩组件和兼容声明一致，未验证的版本不放行', options, async () => {
  const { getDshRuntimeVersion, evaluatePluginCompatibility } = await import('@deepseek-ai/dsh-app-boot');
  const host = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
  const runtime = getDshRuntimeVersion();
  assert.equal(host('./package.json').name, '@deepseek-ai/dsh');
  assert.equal(host('./package.json').version, runtime);
  for (const pkg of ['@deepseek-ai/dsh-compaction', '@deepseek-ai/dsh-compaction-basic']) {
    assert.equal(host(`${pkg}/package.json`).version, runtime);
    assert.equal(manifest.peerDependencies[pkg], manifest.engines.dsh);
  }
  assert.equal(evaluatePluginCompatibility(manifest), undefined);
  for (const version of ['0.2.1-rc.5', '0.2.2-alpha.2', '0.2.2-rc.6', '0.2.2', '0.2.3-alpha.3', '0.3.0-alpha.1', '0.3.0-rc.2', '0.3.0-rc.5']) {
    const issue = evaluatePluginCompatibility(manifest, {}, version);
    assert.equal(issue?.exempted, false, version);
    assert.equal(issue.requirements['engines.dsh'], manifest.engines.dsh);
  }
});

test('发布的 Web 客户端包含侧栏、主面板和插件设置插槽', options, () => {
  const host = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.ok(client.includes(`name:'turn-compaction-settings-${manifest.version}'`));
  for (const [pkg, slot, kind] of [
    ['ui-sidebar', 'sidebar.panellist', 'list'], ['ui-layout', 'main', 'keyed'],
    ['ui-plugin-manager', 'plugins.bundle.config', 'keyed'],
  ]) {
    const source = readFileSync(host.resolve(`@deepseek-ai/dsh-client-${pkg}/client`), 'utf8');
    assert.ok(source.includes('__ModuleLoader__.load('), pkg);
    // Published bundles differ in whitespace, quoting and minification.
    const declaration = new RegExp(`['"\x60]?${slot.replaceAll('.', '\\.')}['"\x60]?\\s*:\\s*\\{\\s*kind:\\s*['"\x60]${kind}['"\x60]`);
    assert.ok(declaration.test(source), `${pkg} must declare ${slot} as ${kind}`);
    assert.ok(client.includes(`ctx.slots.inject('${slot}'`));
    if (pkg === 'ui-layout') assert.ok(source.includes('selectPanel('));
  }
});
