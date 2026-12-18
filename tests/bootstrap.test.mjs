import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { prepareEnvironment } from '../lib/bootstrap.js';

const windows = process.platform === 'win32';
const uvName = windows ? 'uv.exe' : 'uv';
const success = (data = {}) => ({ code: 0, out: JSON.stringify(data) });
const absent = { code: -1, out: '', err: 'missing' };
const mockUv = Buffer.from('not an executable');

// A single inert wheel entry. Never invoke a real shell, package manager or network request.
function wheelFixture(version) {
  const name = Buffer.from(`uv-${version}.data/scripts/${uvName}`);
  const data = deflateRawSync(mockUv);
  const local = Buffer.alloc(30), entry = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26);
  entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(mockUv.length, 24); entry.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, entry, name, end]);
}

function fakeRegistry({ corrupt = false } = {}) {
  const arch = process.arch === 'x64' ? 'x86_64' : 'aarch64';
  const tag = windows ? (process.arch === 'x64' ? 'win_amd64' : 'win_arm64') : process.platform === 'darwin'
    ? (process.arch === 'x64' ? 'macosx_10_12_x86_64' : 'macosx_11_0_arm64')
    : (process.report.getReport().header.glibcVersionRuntime ? `manylinux_2_17_${arch}.manylinux2014_${arch}` : `musllinux_1_1_${arch}`);
  let blob;
  return async (url, { redirect }) => {
    assert.equal(redirect, 'error');
    if (url.startsWith('https://pypi.org/pypi/uv/')) {
      const version = new URL(url).pathname.split('/')[3];
      blob = wheelFixture(version);
      return { ok: true, json: async () => ({ urls: [{ filename: `uv-${version}-py3-none-${tag}.whl`,
        url: 'https://files.pythonhosted.org/example.whl', size: blob.length,
        digests: { sha256: corrupt ? '0'.repeat(64) : createHash('sha256').update(blob).digest('hex') } }] }) };
    }
    assert.equal(url, 'https://files.pythonhosted.org/example.whl');
    return { ok: true, arrayBuffer: async () => blob };
  };
}

async function fixture(t, mode, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'listen test '));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const dataDir = join(dir, '独立环境'), assets = join(dir, '外部资源'), root = join(dataDir, 'runtime');
  const venv = join(root, 'venv'), python = join(venv, windows ? 'Scripts/python.exe' : 'bin/python');
  const local = join(dir, 'existing-python'), ff = join(dir, 'imageio-ffmpeg');
  const calls = [], events = [];
  let installed = false;
  await writeFile(local, 'fixture');
  const createModel = async (base, model = 'tiny') => {
    const folder = join(base, 'models', model);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'model.bin'), 'fixture');
  };
  const runner = async (cmd, args, timeout, env, signal) => {
    assert.ok(timeout > 0);
    assert.equal(signal?.aborted ?? false, false);
    calls.push([cmd, args]);
    if (args[0] === '-version') return cmd === ff ? { code: 0, out: 'ffmpeg version mock' } : absent;
    if (args[0] === '--version') return cmd === 'uv' && mode === 'uv' ? success() : absent;
    if (args[4] === 'probe') {
      if (cmd === local && ['reuse', 'pip', 'venv-fail'].includes(mode))
        return success({ compatible: true, python: local, core: true, speech: mode === 'reuse', ffmpeg: mode === 'reuse' ? ff : null });
      if (cmd === python && installed) return success({ compatible: true, python, core: true, speech: true, ffmpeg: ff });
      return absent;
    }
    if (args.includes('venv')) {
      assert.equal(args.at(-1), venv);
      if (cmd === local && mode === 'venv-fail') return absent;
      if (cmd !== local) {
        assert.ok(args.includes('--managed-python'));
        assert.equal(env.UV_PYTHON_INSTALL_DIR, join(root, 'python'));
        if (cmd !== 'uv') assert.deepEqual(await readFile(cmd), mockUv);
      }
      await mkdir(dirname(python), { recursive: true });
      await writeFile(python, 'fixture');
      await writeFile(join(venv, 'pyvenv.cfg'), 'fixture');
      return success();
    }
    if (args[0] === '-I') {
      assert.equal(cmd, python);
      return options.badPrefix ? absent : success();
    }
    if (args.includes('install')) {
      if (cmd === python) assert.ok(args.includes('--require-virtualenv'));
      else assert.equal(args[args.indexOf('--python') + 1], python);
      assert.ok(args.includes('imageio-ffmpeg'));
      assert.ok(args.includes('--only-binary=:all:'));
      assert.ok(args.some(a => a.endsWith('requirements-sound.txt')));
      installed = true;
      return success();
    }
    if (args[4] === 'download') {
      assert.equal(env.HF_HUB_OFFLINE, '0');
      assert.equal(args[5], join(dataDir, 'assets', 'models', `.${args[6]}.partial`));
      await writeFile(join(args[5], 'model.bin'), 'fixture');
      if (options.abort) options.abort();
      return options.failDownload ? { code: 1, out: '{"error":"TimeoutError"}', err: 'private log' } : success({ ready: true });
    }
    if (args[4] === 'validate') {
      assert.equal(env.HF_HUB_OFFLINE, '1');
      return args[5].startsWith(dir) && !options.invalid ? success({ ready: true }) : absent;
    }
    assert.fail('unexpected process');
  };
  const setup = (extra = {}) => prepareEnvironment({ dataDir, assets, pythonPath: local, runner,
    onProgress: (message, stage) => { assert.ok(message); events.push(stage); },
    request: () => assert.fail('unexpected network'), ...extra });
  return { dir, dataDir, assets, root, python, local, ff, calls, events, createModel, setup };
}

test('reuse working local assets in offline mode without running an installer', async t => {
  const f = await fixture(t, 'reuse');
  await f.createModel(f.assets, 'medium');
  assert.deepEqual(await f.setup({ model: 'medium', offline: true }), {
    pythonPath: f.local, ffmpegPath: f.ff, soundAssets: f.assets, model: 'medium',
  });
  assert.deepEqual(f.events, ['probe', 'model', 'ready']);
  assert.ok(!f.calls.some(([, args]) => args.includes('install') || args.includes('download')));
  await assert.rejects(readdir(f.dataDir), { code: 'ENOENT' });
});

test('offline without runtime, missing model and invalid model fail before installation', async t => {
  const f = await fixture(t, 'absent');
  await assert.rejects(f.setup({ offline: true }), /离线模式/);
  const g = await fixture(t, 'reuse');
  await assert.rejects(g.setup({ offline: true, model: 'base' }), /base/);
  await assert.rejects(g.setup({ model: '../bad' }), /不支持/);
  await assert.rejects(g.setup({ dataDir: '.' }), /绝对路径/);
  await assert.rejects(readdir(g.dataDir), { code: 'ENOENT' });
});

for (const mode of ['pip', 'uv', 'empty', 'venv-fail']) {
  test(`isolated automatic setup (${mode}), second launch reuses both runtime and model`, async t => {
    const f = await fixture(t, mode);
    const first = await f.setup(['empty', 'venv-fail'].includes(mode) ? { request: fakeRegistry() } : {});
    assert.deepEqual(first, { pythonPath: f.python, ffmpegPath: f.ff, model: 'tiny', soundAssets: join(f.dataDir, 'assets') });
    assert.deepEqual(await f.setup({ offline: true }), first);
    assert.equal(f.calls.filter(([, a]) => a.includes('install')).length, 1);
    assert.equal(f.calls.filter(([, a]) => a.includes('download')).length, 1);
    assert.equal(await readFile(f.local, 'utf8'), 'fixture');
    assert.equal(f.events.includes('uv'), ['empty', 'venv-fail'].includes(mode));
  });
}

test('reject mismatched digest and a false virtual environment before package installation', async t => {
  const f = await fixture(t, 'empty');
  await assert.rejects(f.setup({ request: fakeRegistry({ corrupt: true }) }), /SHA-256/);
  assert.ok(!f.calls.some(([, a]) => a.includes('venv')));
  const g = await fixture(t, 'pip', { badPrefix: true });
  await assert.rejects(g.setup(), /隔离环境/);
  assert.ok(!g.calls.some(([, a]) => a.includes('install')));
});

test('failed model transfer does not replace the previous local directory or leak stderr', async t => {
  const f = await fixture(t, 'reuse', { invalid: true, failDownload: true });
  const localAssets = join(f.dataDir, 'assets');
  await f.createModel(localAssets, 'large-v3');
  await assert.rejects(f.setup({ model: 'large-v3' }), e => /TimeoutError/.test(e.message) && !/private log/.test(e.message));
  assert.equal(await readFile(join(localAssets, 'models', 'large-v3', 'model.bin'), 'utf8'), 'fixture');
  assert.ok(!f.events.includes('ready'));
});

test('abort never publishes a partial model', async t => {
  const ctl = new AbortController();
  const f = await fixture(t, 'reuse', { abort: () => ctl.abort() });
  await assert.rejects(f.setup({ signal: ctl.signal }), { name: 'AbortError' });
  await assert.rejects(readdir(join(f.dataDir, 'assets', 'models', 'tiny')), { code: 'ENOENT' });
  const n = f.calls.length;
  await assert.rejects(f.setup({ signal: ctl.signal }), { name: 'AbortError' });
  assert.equal(f.calls.length, n);
});

test('simultaneous starts serialize the download', async t => {
  const f = await fixture(t, 'reuse');
  const [a, b] = await Promise.all([f.setup(), f.setup()]);
  assert.deepEqual(a, b);
  assert.equal(f.calls.filter(([, args]) => args.includes('download')).length, 1);
});
