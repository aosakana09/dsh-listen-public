import { lstat, mkdir, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

// Reports, markers and the bin share identities. Serialize the entire read-modify-write
// sequence, including expiry, for all requests served by this plugin instance.
let pending = Promise.resolve();
export function runExclusive(action) {
  const next = pending.then(action);
  pending = next.catch(() => {});
  return next;
}

export function checkName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,199}$/.test(name)
      || name.endsWith('.') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
      || ['__proto__','prototype','constructor','recycled.json'].includes(name.toLowerCase())) {
    throw new Error('记录或回收编号无效。');
  }
  return name;
}

async function inspect(path) {
  try { return await lstat(path); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export async function checkDirectory(path, create = false) {
  const dir = resolve(path);
  let st = await inspect(dir);
  if (!st && create) {
    await mkdir(dir, { recursive: true });
    st = await lstat(dir);
  }
  if (st && !st.isDirectory()) throw new Error('目录无效，不能使用链接。');
  return !!st;
}

export async function checkFile(path) {
  if (!await checkDirectory(dirname(path))) return false;
  const st = await inspect(path);
  if (st && !st.isFile()) throw new Error('文件无效，不能使用链接。');
  return !!st;
}

export async function atomicJson(path, value) {
  await checkDirectory(dirname(path), true);
  await checkFile(path);
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2), { flag: 'wx', flush: true });
    await rename(tmp, path);
  } catch (e) {
    if (e.code !== 'EEXIST') await unlink(tmp).catch(() => {});
    throw e;
  }
}

async function available(path) {
  if (await inspect(path)) throw new Error('目标已有同名文件或目录，未覆盖。');
}

async function assertSource(dir, id) {
  const path = join(dir, checkName(id), 'report.json');
  if (!await checkFile(path)) throw new Error('缺少报告文件。');
  const report = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  if (report?.schemaVersion !== 1 || report.runId !== id) throw new Error('报告编号与目录不一致。');
  return report;
}

// No copy/delete fallback on EXDEV: keep originals intact on cross-device failure.
// The caller's metadata write is the final commit. A failed rollback retains its
// manifest and reports the error instead of deleting any surviving directories.
export async function moveBatch(source, target, ids, commit) {
  await checkDirectory(source);
  await checkDirectory(target, true);
  for (const id of ids) {
    await assertSource(source, id);
    await available(join(target, id));
  }
  const moved = [];
  try {
    for (const id of ids) {
      await available(join(target, id));
      await rename(join(source, id), join(target, id));
      moved.push(id);
    }
    await commit();
  } catch (cause) {
    const errors = [];
    for (const id of moved.reverse()) {
      try {
        await available(join(source, id));
        await rename(join(target, id), join(source, id));
      } catch (e) { errors.push(e); }
    }
    if (errors.length) throw new AggregateError([cause, ...errors], '回滚不完整，请保留现场并检查报告与回收目录。');
    throw cause;
  }
}

export async function clearManifest(dir) {
  // Never recursively remove a bin during rollback or after restoring reports.
  await unlink(join(dir, 'recycled.json')).catch(() => {});
  await rmdir(dir).catch(() => {});
}

export async function createBin(root, note) {
  await checkDirectory(root, true);
  const dir = join(root, `${note.recycledAt.replace(/[:.]/g, '-')}-${randomUUID()}`);
  await mkdir(dir);
  try {
    await writeFile(join(dir, 'recycled.json'), JSON.stringify(note, null, 2), { flag: 'wx', flush: true });
    return dir;
  } catch (e) {
    if (e.code !== 'EEXIST') await clearManifest(dir);
    throw e;
  }
}

export async function readBin(root, id) {
  const dir = join(root, checkName(id));
  const file = join(dir, 'recycled.json');
  if (!await checkDirectory(dirname(root)) || !await checkDirectory(root) || !await checkFile(file)) throw new Error('找不到这条回收记录。');
  const note = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const ids = note?.runIds;
  if (note?.schemaVersion !== 1 || typeof note.recycledAt !== 'string' || !Number.isFinite(Date.parse(note.recycledAt))
      || !Array.isArray(ids) || !ids.length || ids[0] !== note.recordId
      || new Set(ids.map(v => checkName(v).toLowerCase())).size !== ids.length
      || (note.marker != null && typeof note.marker !== 'string')) throw new Error('回收清单无效。');
  const entries = await readdir(dir);
  if (entries.length !== ids.length + 1 || ids.some(v => !entries.includes(v))) throw new Error('回收目录与清单不一致。');
  const kinds = [];
  for (const runId of ids) {
    const report = await assertSource(dir, runId);
    if (typeof report.kind === 'string') kinds.push(report.kind);
  }
  return { dir, note, kinds, id };
}

export async function recycleEntries(root) {
  if (!await checkDirectory(dirname(root)) || !await checkDirectory(root)) return [];
  const bins = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // Invalid, incomplete or unrelated directories are never offered or expired.
    try { bins.push(await readBin(root, entry.name)); } catch { continue; }
  }
  return bins;
}

export async function purgeEntries(root, cutoff) {
  let count = 0;
  for (const { dir, note } of await recycleEntries(root)) {
    if (Date.parse(note.recycledAt) >= cutoff) continue;
    try { await rm(dir, { recursive: true }); count++; } catch { /* retry on a later confirmed recycle */ }
  }
  return count;
}
