// Run with WORLD_ROOT pointing at a patched World checkout or extracted package.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';

if (!process.env.WORLD_ROOT) throw new Error('Set WORLD_ROOT to the isolated patched dsh-world tree');
const root = resolve(process.env.WORLD_ROOT);
const ts = process.env.WORLD_SOURCE === '1';
const load = name => import(pathToFileURL(join(root, ts ? 'src' : 'lib', `${name}.${ts ? 'ts' : 'js'}`)).href);
const { createSenses } = await load('senses/index');
const { createToolCatalog } = await load('toolCatalog');
const { createToolRegistry } = await load('life/toolRegistry');
const { Faults } = await load('faults');
const toolsUrl = createRequire(join(root, 'package.json')).resolve('@deepseek-ai/dsh-tools');
const sdk = await import(pathToFileURL(toolsUrl).href);
const base = ['listen_scan', 'listen_view', 'listen_segments', 'sound_read', 'sound_transcribe', 'sound_rhythm', 'sound_melody', 'sound_chords', 'sound_structure'];
const unavailable = async () => { throw new Error('unexpected subprocess'); };
async function setup(t, overrides = {}) {
  const worldDir = await mkdtemp(join(tmpdir(), 'world-listen-test-'));
  const roomDir = join(worldDir, 'room');
  await mkdir(roomDir);
  t.after(() => rm(worldDir, { recursive: true, force: true }));
  return { worldDir, roomDir, enabled: () => true, faults: new Faults(), run: unavailable,
    prepareEnvironment: async () => ({ pythonPath: 'unused', ffmpegPath: 'unused' }), ...overrides };
}
function gate() {
  let release;
  const done = new Promise(resolve => { release = resolve; });
  return { done, release };
}

test('off never loads the peer; preparation is once per start, stopped calls cannot outlive a generation', async t => {
  let count = 0, enabled = false, imports = 0;
  const opts = await setup(t, { enabled: () => enabled, prepareEnvironment: async ({signal}) => {
    count++; signal.throwIfAborted(); return {};
  }});
  const senses = createSenses(opts, async () => { imports++; return import('dsh-listen/world'); });
  await senses.start(); assert.equal(imports, 0); assert.equal(count, 0);
  enabled = true;
  const first = senses.start(); assert.equal(first, senses.start()); assert.ok(senses.status().checking);
  await first; await senses.start(); assert.equal(count, 1); assert.equal(imports, 1);
  const names = senses.tools().map(tool => tool.name);
  assert.deepEqual(names.sort(), [...base].sort());
  const scan = senses.tools().find(tool => tool.name === 'listen_scan');
  const revision = senses.revision();
  enabled = false; senses.stop(); assert.notEqual(senses.revision(), revision);
  assert.deepEqual(senses.tools(), []);
  await assert.rejects(scan.execute({path:'song.wav'}, {signal:new AbortController().signal}), /关闭|abort/i);
});

test('missing peer, bad probe and duplicate name are health faults, clean start recovers', async t => {
  const opts = await setup(t);
  let attempts = 0;
  const senses = createSenses(opts, async () => {
    if (++attempts === 1) throw new Error('missing peer');
    if (attempts < 4) return { createListenModule: () => ({
      stop() {}, async probe() { if (attempts === 2) throw new Error('probe failed'); },
      tools: () => ['listen_scan','listen_view','listen_view'].map(name => ({name})),
    }) };
    return import('dsh-listen/world');
  });
  for (const msg of [/missing peer/, /probe failed/, /重名/]) {
    await senses.start(); assert.deepEqual(senses.tools(), []); assert.match(opts.faults.list().join(' '), msg);
    assert.equal(senses.status().checking, false);
  }
  await senses.start(); assert.deepEqual(opts.faults.list(), []); assert.ok(senses.status().running);
  senses.stop();
});

test('late import and aborted probe cannot publish or cancel a newer activation', async t => {
  const started = gate(), slow = gate(), preparing = gate(), finish = gate(); let signal, imports = 0;
  const opts = await setup(t, {prepareEnvironment: async env => {
    if (!signal) { signal = env.signal; preparing.release(); await finish.done; }
    return {};
  }});
  const senses = createSenses(opts, async () => {
    if (++imports === 1) { started.release(); await slow.done; }
    return import('dsh-listen/world');
  });
  const p = senses.start(); await started.done; senses.stop();
  const q = senses.start(); await preparing.done; slow.release(); await p;
  assert.ok(senses.status().checking); assert.equal(senses.start(), q);
  senses.stop(); assert.ok(signal.aborted); await senses.start();
  finish.release(); await q; assert.ok(senses.status().running); assert.deepEqual(opts.faults.list(), []);
  senses.stop();
});

test('real World home registry, DSH schemas, collision guard, scope revocation, compaction and shutdown', async t => {
  const opts = await setup(t, {config: {demucsPython:'stub'}});
  const senses = createSenses(opts); await senses.start();
  assert.equal(senses.tools().length, 10, opts.faults.list().join(' '));
  for (const tool of senses.tools()) {
    assert.equal(typeof sdk.assertObjectJsonSchema, 'function', 'Use DSH 0.3.0-rc.2 for schema checks');
    sdk.assertObjectJsonSchema(tool.parameters); sdk.assertSupportedJsonSchema(tool.output.schema);
    assert.ok(tool.parameters.required.every(name => Object.hasOwn(tool.parameters.properties, name)));
  }
  const events = new Map(), catalog = createToolCatalog({on: (name, cb) => events.set(name, cb)});
  function makeAgent(id) {
    const table = new Map();
    return {id,session:{id},table,ctx:{tools:{
      registered: name => table.get(name),
      register(tool) { assert.ok(!table.has(tool.name)); table.set(tool.name, tool); return () => table.delete(tool.name); },
    }}};
  }
  const home = makeAgent('home'), other = makeAgent('other'); let active = home;
  const registry = createToolRegistry({catalog, faults: opts.faults, logger:{error: assert.fail}, tools:()=>[],
    isHome:a=>a===active, inWorld:()=>true, extras: {tools:()=>[], listen:senses.tools, revision:senses.revision}});
  registry.attach(home); registry.attach(other); assert.equal(other.table.size, 0);
  const group = home.table.get('open_tool_group'); assert.match(group.description, /transcription/);
  home.table.set('sound_melody', {});
  await assert.rejects(group.execute({group:'listen_song'}), /registerTools/);
  assert.equal(home.table.size, 2); home.table.delete('sound_melody');
  await group.execute({group:'listen_song'}); await group.execute({group:'listen_song'});
  assert.deepEqual([...home.table.keys()].sort(), ['open_tool_group','listen_stems', ...base].sort());
  events.get('session/event')(home.session, {type:'compaction/end', data:{turn:null}});
  assert.deepEqual([...home.table.keys()], ['open_tool_group']);
  await group.execute({group:'listen_song'});
  const scan = home.table.get('listen_scan'); active = other;
  await assert.rejects(async () => scan.execute({path:'x'}, {}), /工作区/);
  registry.releaseOldHomes(); assert.equal(home.table.size, 0); registry.attach(other);
  const next = other.table.get('open_tool_group'); await next.execute({group:'listen_song'});
  senses.stop(); registry.attach(other); assert.equal(other.table.size,0); registry.clear();
});
