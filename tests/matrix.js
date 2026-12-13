import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Accept explicit installed @deepseek-ai/dsh directories in any order. Never
// install dependencies or reuse a developer's DSH_HOME or model environment.
const project = fileURLToPath(new URL('../', import.meta.url));
const readManifest = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const expected = readManifest(project).engines.dsh.split(' || ');
const runtimes = new Map();
for (const arg of process.argv.slice(2)) {
  const dir = realpathSync(resolve(arg));
  const { name, version } = readManifest(dir);
  assert.equal(name, '@deepseek-ai/dsh');
  assert.ok(expected.includes(version), `Undeclared DSH version ${version}`);
  assert.ok(!runtimes.has(version), `Duplicate DSH version ${version}`);
  runtimes.set(version, dir);
}
const missing = expected.filter(version => !runtimes.has(version));
assert.equal(missing.length, 0, `Pass one DSH package directory per version. Missing ${missing.join(', ')}`);
const tests = readdirSync(join(project, 'tests')).filter(f => f.endsWith('.test.js')).sort().map(f => `tests/${f}`);
const parent = realpathSync(tmpdir());
for (const [version, dir] of runtimes) {
  const home = mkdtempSync(join(parent, 'turn-compaction-matrix-'));
  try {
    const result = spawnSync(process.execPath, [
      '--import', './tests/register-runtime.js', '--test', '--test-concurrency=2', '--test-reporter=tap', ...tests,
    ], {
      cwd: project, timeout: 180000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8', CI: 'true', HOME: home, TMPDIR: home,
        DSH_HOME: join(home, 'dsh'), DSH_INSTALL_DIR: dir },
    });
    if (result.error) throw result.error;
    const count = key => Number(result.stdout.match(new RegExp(`^# ${key} (\\d+)$`, 'm'))?.[1]);
    const passed = count('pass');
    if (result.status !== 0 || !(passed > 0) || passed !== count('tests') || count('skipped') !== 0 || count('todo') !== 0) {
      console.error(result.stdout, result.stderr);
      throw new Error(`DSH ${version} failed or skipped tests`);
    }
    console.log(`DSH ${version} — ${passed} passed, 0 skipped`);
  } finally {
    assert.equal(realpathSync(home), home);
    assert.equal(dirname(home), parent);
    rmSync(home, { recursive: true });
  }
}
