import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { apply } from '../lib/index.js';
import { fileHash, listRecycle, loadReports, markRecord, purgeRecycle, readLibrary, readRecordState, recycleRecord, restoreRecycle } from '../lib/library.js';

async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'listen-recycle-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cfg = { dataDir: dir, singingDir: join(dir, 'singing'), outputRoot: join(dir, 'reports') };
  const song = join(cfg.singingDir, 'songs', 'test');
  await fs.mkdir(song, { recursive: true });
  await fs.writeFile(join(song, 'song.json'), '{}');
  const path = join(song, 'mix.mp3');
  await fs.writeFile(path, 'test audio');
  const sha256 = await fileHash(path);
  async function report(runId, overrides = {}) {
    const folder = join(cfg.outputRoot, runId);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(join(folder, 'report.json'), JSON.stringify({
      schemaVersion: 1, runId, kind: 'scan', status: 'completed', createdAt: '2026-01-01T12:01:00Z',
      input: { path, sha256 }, conditions: { hasLocalLrc: true }, ...overrides,
    }));
  }
  await report('run-a');
  await report('run-b', { createdAt: '2026-01-01T12:02:00Z', kind: 'view' });
  const routes = new Map();
  apply({ inject: (deps, cb) => {
    if (deps.includes('connection')) cb({ effect: fn => fn(), connection: { fetch: { register: route => routes.set(route.path, route) } } });
  } }, cfg);
  async function call(name, body) {
    const route = routes.get('/api/dsh-listen/' + name);
    const request = new Request('http://localhost' + route.path, body ? { method: 'POST', body: JSON.stringify(body) } : {});
    const response = await route.fetch(request);
    return name === 'asset' ? response.status : response.json();
  }
  return { dir, cfg, report, call, sha256, path };
}

test('confirmed recycle and restore round-trip both reports and the marker through the UI routes', async t => {
  const { cfg, call, path, sha256 } = await fixture(t);
  const { songs: [song] } = await call('library');
  assert.equal(song.records[0].conditions.hasLocalLrc, true);
  const args = { recordId: 'run-a', songId: song.id };
  assert.equal((await call('report-marker', { ...args, marker: '  first  ' })).marker, 'first');
  assert.equal((await call('report-recycle', args)).ok, false);
  const result = await call('report-recycle', { ...args, confirmed: true });
  assert.deepEqual(result.moved, ['run-a', 'run-b']);
  assert.deepEqual((await readRecordState(cfg)).markers, {});
  const { items: [item] } = await call('recycle');
  assert.deepEqual(item.kinds, ['scan', 'view']);
  assert.equal(item.songId, song.id);
  assert.equal((await call('recycle-restore', { recycleId: item.id })).ok, false);
  const restored = await call('recycle-restore', { recycleId: item.id, confirmed: true });
  assert.deepEqual(restored.restored, result.moved);
  assert.equal((await readLibrary(cfg)).songs[0].records[0].marker, 'first');
  assert.deepEqual(await listRecycle(cfg), []);
  assert.equal(await fileHash(path), sha256);
});

test('GET never expires files; purge only removes fully validated expired bins', async t => {
  const { dir, cfg, call } = await fixture(t);
  const { recycleDir } = await recycleRecord(cfg, 'run-a');
  const manifest = join(recycleDir, 'recycled.json');
  const note = JSON.parse(await fs.readFile(manifest));
  note.recycledAt = '2001-01-01T00:00:00.000Z';
  await fs.writeFile(manifest, JSON.stringify(note));
  const malformed = join(dir, 'recycle', 'malformed');
  await fs.mkdir(malformed);
  await fs.writeFile(join(malformed, 'recycled.json'), JSON.stringify({ ...note, runIds: ['../escape'] }));
  await call('library');
  assert.equal(await call('asset'), 404);
  const { items } = await call('recycle');
  assert.equal(items.length, 1);
  assert.equal(items[0].daysLeft, 0);
  await fs.writeFile(join(recycleDir, 'unknown.txt'), 'keep');
  assert.equal(await purgeRecycle(cfg), 0);
  await fs.unlink(join(recycleDir, 'unknown.txt'));
  assert.equal(await purgeRecycle(cfg), 1);
  assert.deepEqual(await fs.readdir(join(dir, 'recycle')), ['malformed']);
});

test('restore rejects any collision before moving the first directory', async t => {
  const { cfg } = await fixture(t);
  const { recycleDir } = await recycleRecord(cfg, 'run-a');
  await fs.mkdir(join(cfg.outputRoot, 'run-b'));
  await assert.rejects(restoreRecycle(cfg, basename(recycleDir)), /同名/);
  assert.deepEqual(await fs.readdir(cfg.outputRoot), ['run-b']);
  assert.equal((await listRecycle(cfg)).length, 1);
});

test('reject unsafe names, unrelated directories, symlinks and mismatched manifests', async t => {
  const { cfg, dir, report } = await fixture(t);
  for (const id of ['..', '../outside', 'C:foo', 'aux', 'folder.', 'x/y', '__proto__', 'foo\\bar']) {
    await assert.rejects(restoreRecycle(cfg, id));
    await assert.rejects(markRecord(cfg, id, 'bad'));
  }
  await report('fake', { runId: '../outside' });
  await assert.rejects(recycleRecord(cfg, 'fake'));
  const { recycleDir } = await recycleRecord(cfg, 'run-a');
  const out = join(dir, 'elsewhere');
  await fs.mkdir(out);
  await fs.rename(join(recycleDir, 'run-b'), join(out, 'run-b'));
  await fs.symlink(join(out, 'run-b'), join(recycleDir, 'run-b'), 'junction');
  assert.deepEqual(await listRecycle(cfg), []);
  await assert.rejects(restoreRecycle(cfg, basename(recycleDir)));
  assert.equal((await fs.stat(join(out, 'run-b', 'report.json'))).isFile(), true);
});

test('concurrent markers do not lose writes, failed and unrelated reports are not recycled', async t => {
  const { cfg, report, sha256, dir } = await fixture(t);
  await report('run-c', { input: { path: join(dir, 'another.mp3'), sha256 } });
  await report('run-d', { status: 'running' });
  await Promise.all([markRecord(cfg, 'run-a', 'A'), markRecord(cfg, 'run-c', 'C')]);
  assert.deepEqual((await readRecordState(cfg)).markers, { 'run-a': 'A', 'run-c': 'C' });
  const results = await Promise.allSettled([recycleRecord(cfg, 'run-a'), recycleRecord(cfg, 'run-a')]);
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
  assert.deepEqual((await loadReports(cfg.outputRoot)).map(r => r.runId).sort(), ['run-c', 'run-d']);
  await fs.writeFile(join(dir, 'records.json'), '{');
  await assert.rejects(markRecord(cfg, 'run-c', 'overwrite'));
  assert.equal(await fs.readFile(join(dir, 'records.json'), 'utf8'), '{');
});

for (const failAt of ['run-b', 'records.json']) {
  test(`roll back both directions on injected rename failure for ${failAt}`, async t => {
    const { cfg } = await fixture(t);
    await markRecord(cfg, 'run-a', 'keep');
    const original = fs.rename;
    async function failOnce(operation) {
      let triggered = false;
      fs.rename = async (from, to) => {
        if (!triggered && basename(to) === failAt) {
          triggered = true;
          throw new Error('injected');
        }
        return original(from, to);
      };
      syncBuiltinESMExports();
      try { await assert.rejects(operation(), /injected/); }
      finally { fs.rename = original; syncBuiltinESMExports(); }
    }
    await failOnce(() => recycleRecord(cfg, 'run-a'));
    assert.equal((await loadReports(cfg.outputRoot)).length, 2);
    assert.deepEqual(await listRecycle(cfg), []);
    assert.equal((await readRecordState(cfg)).markers['run-a'], 'keep');
    const { recycleDir } = await recycleRecord(cfg, 'run-a');
    await failOnce(() => restoreRecycle(cfg, basename(recycleDir)));
    assert.deepEqual(await fs.readdir(cfg.outputRoot), []);
    assert.equal((await listRecycle(cfg)).length, 1);
    assert.deepEqual((await readRecordState(cfg)).markers, {});
    await restoreRecycle(cfg, basename(recycleDir));
    assert.equal((await readRecordState(cfg)).markers['run-a'], 'keep');
  });
}
