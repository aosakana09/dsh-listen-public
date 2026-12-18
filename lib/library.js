import { readFile, readdir, stat, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve, relative, extname, isAbsolute, basename } from 'node:path';
import { atomicJson, checkDirectory, checkFile, checkName, runExclusive, moveBatch, createBin, clearManifest, readBin, recycleEntries, purgeEntries } from './recycle.js';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { homedir } from 'node:os';

export const HOME = process.env.DSH_HOME || join(homedir(), '.dsh');
export const DATA = join(HOME, 'dsh-listen');
export const fileHash = async (path) => new Promise((ok, fail) => {
  const hash = createHash('sha256'), stream = createReadStream(path);
  stream.on('data', d => hash.update(d)); stream.on('error', fail);
  stream.on('end', () => ok(hash.digest('hex')));
});
export async function jsonFile(path, fallback = null) {
  try { return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
export const canonical = value => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const within = (root, path) => { const r = relative(root, path); return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))); };
const text = (v, max=2000) => typeof v === 'string' ? v.slice(0,max) : '';
const finite = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
async function asset(path, root = null) {
  if (!path) return null;
  try {
    const p = await realpath(path), s = await stat(p);
    if (!s.isFile() || !s.size || (root && !within(await realpath(root), p))) return null;
    return { path: p, size: s.size };
  } catch { return null; }
}
async function directories(path, warnings) {
  try { return (await readdir(path, { withFileTypes:true })).filter(e=>e.isDirectory()).map(e=>join(path,e.name)); }
  catch (e) { warnings.push(`无法读取目录 ${path}：${e.message}`); return []; }
}
// ── 记录：一次“听”就是一条记录 ──────────────────────────────
// 一次听会连着跑粗扫、频谱这几次分析，中间只隔几秒。同一条音源、
// 落在同一个 15 分钟窗口里的报告，算同一次记录。
export const RECORD_WINDOW_MS = 15 * 60 * 1000;
export const RECYCLE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const reportsRootOf = cfg => resolve(cfg.outputRoot || join(cfg.dataDir || DATA, 'reports'));
export const recycleRootOf = cfg => join(cfg.dataDir || DATA, 'recycle');
const statePathOf = cfg => join(cfg.dataDir || DATA, 'records.json');

export async function loadReports(reportRoot, warnings = []) {
  const reports = [];
  if (!await checkDirectory(reportRoot)) return reports;
  for (const dir of await directories(reportRoot, warnings)) {
    try {
      const path = join(dir, 'report.json');
      if (!await checkDirectory(dir) || !await checkFile(path)) continue;
      const r = await jsonFile(path);
      if (r?.schemaVersion !== 1) continue;
      if (checkName(r.runId) !== basename(dir)) throw new Error('报告编号与目录名不一致。');
      reports.push({ ...r, dir });
    } catch (e) { warnings.push(`报告无法读取：${dir}：${e.message}`); }
  }
  return reports;
}

export function groupRecords(reports) {
  const buckets = new Map();
  for (const r of reports || []) {
    const sha = r.input?.sha256 || '';
    const at = Date.parse(r.createdAt) || 0;
    const path = typeof r.input?.path === 'string' ? canonical(r.input.path) : '';
    const key = JSON.stringify([sha, path, Math.floor(at / RECORD_WINDOW_MS)]);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }
  return [...buckets.values()].map(list => {
    const sorted = list.slice().sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
    return { id: sorted[0].runId, createdAt: sorted[0].createdAt, audioSha256: sorted[0].input?.sha256 || null, reports: sorted };
  }).sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
}

export async function readRecordState(cfg = {}) {
  const file = statePathOf(cfg);
  if (!await checkFile(file)) return { schemaVersion: 1, markers: {} };
  const state = await jsonFile(file);
  if (state?.schemaVersion !== 1 || !state.markers || typeof state.markers !== 'object'
      || Array.isArray(state.markers) || Object.values(state.markers).some(v => typeof v !== 'string')) {
    throw new Error('记录标记文件无效，已保留原件。');
  }
  return state;
}

export async function writeRecordState(cfg = {}, state = {}) {
  const markers = Object.create(null);
  for (const [key, value] of Object.entries(state.markers || {})) {
    if (typeof value === 'string' && value.trim()) markers[key] = value.trim().slice(0, 200);
  }
  const saved = { schemaVersion: 1, markers: { ...markers } };
  await atomicJson(statePathOf(cfg), saved);
  return saved;
}

async function selectedRecord(cfg, recordId) {
  checkName(recordId);
  const reports = await loadReports(reportsRootOf(cfg));
  const completed = reports.filter(r => r.status === 'completed' && typeof r.input?.path === 'string' && r.input.path && r.input.sha256);
  const record = groupRecords(completed).find(r => r.id === recordId);
  if (!record) throw new Error('找不到对应的已完成记录，请刷新歌架。');
  return record;
}

export function markRecord(cfg, recordId, marker) {
  return runExclusive(async () => {
    if (typeof marker !== 'string') throw new Error('请提供文字标记。');
    await selectedRecord(cfg, recordId);
    const state = await readRecordState(cfg);
    const value = marker.trim().slice(0, 200);
    if (value) state.markers[recordId] = value;
    else delete state.markers[recordId];
    await writeRecordState(cfg, state);
    return { recordId, marker: value };
  });
}

function binRoot(cfg) {
  const root = resolve(recycleRootOf(cfg));
  const reports = reportsRootOf(cfg);
  if (within(root, reports) || within(reports, root)) throw new Error('回收目录与报告目录不能重叠。');
  return root;
}

export function recycleRecord(cfg, recordId, songId) {
  return runExclusive(async () => {
    const record = await selectedRecord(cfg, recordId);
    const state = await readRecordState(cfg);
    const marker = Object.hasOwn(state.markers, recordId) ? state.markers[recordId] : '';
    const root = binRoot(cfg);
    const moved = record.reports.map(r => r.runId);
    const dir = await createBin(root, {
      schemaVersion: 1, recordId, songId: text(songId, 120) || null,
      marker, recycledAt: new Date().toISOString(), runIds: moved,
    });
    try {
      await moveBatch(reportsRootOf(cfg), dir, moved, async () => {
        if (!marker) return;
        delete state.markers[recordId];
        await writeRecordState(cfg, state);
      });
    } catch (error) {
      if (!(error instanceof AggregateError)) await clearManifest(dir);
      throw error;
    }
    const purged = await purgeEntries(root, Date.now() - RECYCLE_KEEP_MS).catch(() => 0);
    return { recordId, moved, recycleDir: dir, purged };
  });
}

export function purgeRecycle(cfg = {}) {
  return runExclusive(() => purgeEntries(binRoot(cfg), Date.now() - RECYCLE_KEEP_MS));
}

export async function listRecycle(cfg = {}) {
  const bins = await recycleEntries(binRoot(cfg));
  return bins.map(({ id, note, kinds }) => ({
    id, recordId: note.recordId, songId: text(note.songId, 120) || null,
    recycledAt: note.recycledAt, runIds: note.runIds, kinds,
    daysLeft: Math.max(0, Math.ceil((Date.parse(note.recycledAt) + RECYCLE_KEEP_MS - Date.now()) / 86400000)),
  })).sort((a, b) => Date.parse(b.recycledAt) - Date.parse(a.recycledAt));
}

export function restoreRecycle(cfg = {}, id) {
  return runExclusive(async () => {
    const { dir, note } = await readBin(binRoot(cfg), id);
    const { recordId, runIds, marker } = note;
    const state = await readRecordState(cfg);
    if (marker && Object.hasOwn(state.markers, recordId) && state.markers[recordId] !== marker) {
      throw new Error('已有同名标记，未覆盖。');
    }
    await moveBatch(dir, reportsRootOf(cfg), runIds, async () => {
      if (!marker) return;
      state.markers[recordId] = marker;
      await writeRecordState(cfg, state);
    });
    await clearManifest(dir);
    return { restored: runIds, kept: [], recordId };
  });
}
function recordConditions(group, context) {
  const variant = (context.variants || []).find(v => v.sha256 === group.audioSha256) || null;
  const saved = group.reports[0]?.conditions || null;
  const source = saved?.source
    || (variant?.kind === 'source' ? (context.sourceInfo?.origin || variant?.label) : variant?.label)
    || null;
  const hasLocalLrc = typeof saved?.hasLocalLrc === 'boolean' ? saved.hasLocalLrc : null;
  return { source, hasLocalLrc };
}

export function buildRecords(reports, context = {}) {
  const records = groupRecords(reports).map(group => ({
    id: group.id, createdAt: group.createdAt, audioSha256: group.audioSha256,
    conditions: recordConditions(group, context),
    marker: text(context.markers?.[group.id], 200),
    stale: group.reports.some(r => r.stale),
    reports: group.reports, judgments: []
  }));
  const legacyJudgments = [];
  for (const j of context.judgments || []) {
    const at = Date.parse(j.at);
    const target = Number.isFinite(at)
      ? [...records].reverse().find(r => r.audioSha256 === j.audioSha256 && (Date.parse(r.createdAt) || 0) <= at)
      : null;
    if (target) target.judgments.push({ text: j.text, at: j.at });
    else legacyJudgments.push({ text: j.text, at: j.at });
  }
  return { records, legacyJudgments };
}

export async function readLibrary(cfg = {}) {
  const singing = resolve(cfg.singingDir || join(HOME,'dsh-singinglab'));
  const settings = await jsonFile(join(singing,'settings.json'), {}).catch(()=>({}));
  const roots = [...new Set([settings.songsDir || join(singing,'songs'), ...(settings.libraries || []), ...(cfg.libraryDirs || [])].filter(v=>typeof v==='string' && v.trim()).map(p=>resolve(p)))];
  const catalog = await jsonFile(join(cfg.dataDir || DATA,'catalog.json'), {}).catch(()=>({}));
  const jobs = await jsonFile(join(singing,'jobs.json'), []).catch(()=>[]);
  const warnings = [], songs = [], assets = new Map();
  const reportRoot = reportsRootOf(cfg);
  const seen = new Set();
  const reports = await loadReports(reportRoot, warnings);
  const state = await readRecordState(cfg).catch(e => {
    warnings.push(`记录标记无法读取：${e.message}`);
    return { markers: {} };
  });
  for (const root of roots) {
    for (const dir of await directories(root,warnings)) {
      try {
        const songFile = await asset(join(dir,'song.json'),root);
        if (!songFile) { warnings.push(`缺少 song.json：${dir}`); continue; }
        const canonicalDir = await realpath(dir);
        const id = digest(canonical(canonicalDir)).slice(0,24);
        if (seen.has(id)) continue;
        seen.add(id);
        const raw = await jsonFile(songFile.path);
        const metadataHash = await fileHash(songFile.path);
        const folder = dir.split(/[\\/]/).pop();
        const saved = catalog.songs?.[id];
        const bound = saved?.songSha256 === metadataHash && canonical(saved.dir || '') === canonical(canonicalDir) ? saved : null;
        const recipe = await jsonFile(join(dir,'recipe.json'),{}).catch(()=>({}));
        const job = canonical(root) === canonical(settings.songsDir || join(singing,'songs')) && Array.isArray(jobs) ? jobs.find(j=>j.id===folder) : null;
        const problems = [];
        if (saved && !bound) problems.push('歌目录内容已变化，旧的来源补充和听感未套用到新版本。');
        const variants = [];
        async function addAudio(kind,label,path,source=null,checkRoot=root) {
          const a = await asset(path,checkRoot);
          if (!a) { problems.push(`${label}缺失或不可读：${path || '未指定文件'}`); return null; }
          const sha256 = await fileHash(a.path);
          if (source && (!/^[a-f0-9]{64}$/i.test(source.sha256 || '') || sha256.toLowerCase() !== source.sha256.toLowerCase())) {
            problems.push(`${label}的文件指纹缺失或已变化，已停用该版本试听。`); return null;
          }
          const key = `${id}:${kind}:${sha256}`;
          assets.set(key,{...a,type:'audio',name:label});
          const variant={key,kind,label,size:a.size,file:a.path,sha256,source:source ? {origin:text(source.origin),evidence:text(source.evidence),sha256:source.sha256} : null};
          variants.push(variant);
          return variant;
        }
        let sourceInfo={status:'unverified',origin:null,evidence:null};
        if (bound?.source?.path) {
          const sourceVariant=await addAudio('source','原音源',bound.source.path,bound.source,null);
          sourceInfo=sourceVariant
            ? {status:'fingerprint-matched',origin:text(bound.source.origin)||'来源声明未核实',evidence:text(bound.source.evidence),path:sourceVariant.file,sha256:sourceVariant.sha256,provenanceVerified:false}
            : {status:'invalid',origin:null,evidence:text(bound.source.evidence),declaredPath:text(bound.source.path),declaredSha256:text(bound.source.sha256)};
        } else await addAudio('source','学习时保留的原音频',join(dir,'edit','orig.mp3'));
        await addAudio('mix','演唱成品',join(dir,'mix.mp3'));
        const lyric = await asset(join(dir,'lyrics.lrc'),root);
        const lyricHash = lyric ? await fileHash(lyric.path) : null;
        const lyricKey = lyric ? `${id}:lyrics:${lyricHash}` : null;
        const recipeHash = digest(JSON.stringify(recipe));
        const version = digest(JSON.stringify({metadataHash,recipeHash,audio:variants.map(a=>[a.kind,a.sha256]),lyricHash}));
        if (lyric) assets.set(lyricKey,{...lyric,type:'lyrics',name:'歌词'});
        const measurements = reports.filter(r=>r.status==='completed' && variants.some(v=>r.input?.path && canonical(r.input.path)===canonical(v.file))).map(r=>({
          runId:r.runId, kind:r.kind, createdAt:r.createdAt, input:r.input, conditions:r.conditions || null,
          measurements:r.measurements || null, interval:r.interval || null, dependencies:r.dependencies || [], inputs:r.inputs || [], artifacts:[], stale:false
        }));
        for (const report of measurements) {
          const stored = reports.find(r=>r.runId===report.runId);
          const inputFile = await asset(report.input.path);
          report.stale = !inputFile || !report.input.sha256 || await fileHash(inputFile.path)!==report.input.sha256;
          const dependencies = report.inputs?.slice(1)?.length ? report.inputs.slice(1) : report.dependencies;
          for (const dep of dependencies || []) {
            const d = await asset(dep.path);
            if (!d || !dep.sha256 || await fileHash(d.path)!==dep.sha256) report.stale = true;
          }
          for (const [i,p] of (stored.artifacts || []).entries()) {
            const a = await asset(p,stored.dir);
            if (!a) { problems.push(`报告产物缺失：${p}`); continue; }
            const key = `${id}:report:${report.runId}:${i}`;
            assets.set(key,{...a,type:'report',name:p.split(/[\\/]/).pop()});
            report.artifacts.push({key,name:p.split(/[\\/]/).pop()});
          }
        }
        const training={state:job?.state || (variants.some(v=>v.kind==='mix')?'has-output':'未记录'),label:text(job?.label)||(variants.some(v=>v.kind==='mix')?'有演唱产物；训练状态未记录':'训练状态未记录'),
          voice:text(recipe.voice)||'嗓子未记录',model:text(recipe.rvcModel)||text(raw.model)||'未记录',modelVersion:'模型路径为历史记录；训练时模型文件指纹未记录',endedAt:finite(job?.endedAt)};
        const judgments=Array.isArray(bound?.judgments)?bound.judgments.filter(j=>j && typeof j.text==='string' && j.text.trim() && variants.some(v=>v.sha256===j.audioSha256)).map(j=>({text:text(j.text),at:text(j.at),audioSha256:j.audioSha256})):[];
        const {records,legacyJudgments}=buildRecords(measurements,{variants,sourceInfo,markers:state.markers,judgments});
        songs.push({
          id, songId:folder, title:text(raw.title,300)||folder, artist:text(raw.artist,300)||'歌手未记录',
          version, metadataHash, dir:canonicalDir, durationSec:finite(raw.durationSec), source:sourceInfo,
          historicalSource:text(raw.source), historicalSourceVerified:false,
          audio:variants, lyrics:{available:!!lyric,key:lyricKey,sha256:lyricHash,method:text(raw.lyricsFrom?.method)||'未记录',hit:finite(raw.lyricsFrom?.hit),bindingVerified:false,origin:'当前目录内的 LRC；原始歌词来源未记录'},
          training,
          machine:{estimatedBpm:finite(raw.bpm),origin:'学歌插件保存的测量值',key:null},
          records, legacyJudgments,
          learningRecords:[{id:job?.id||id,label:training.label,state:training.state,voice:training.voice,model:training.model,modelVersion:training.modelVersion,endedAt:training.endedAt,sourceVersion:(sourceInfo.origin||'来源未核实')+' · 版本 '+version.slice(0,8)}],
          judgments,
          reports:measurements, problems
        });
      } catch(e) { warnings.push(`歌曲无法读取：${dir}：${e.message}`); }
    }
  }
  songs.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN') || a.id.localeCompare(b.id));
  return {songs,warnings,assets};
}
const TYPES = {'.mp3':'audio/mpeg','.m4a':'audio/mp4','.wav':'audio/wav','.flac':'audio/flac','.ogg':'audio/ogg','.png':'image/png','.json':'application/json; charset=utf-8','.tsv':'text/tab-separated-values; charset=utf-8','.md':'text/plain; charset=utf-8','.txt':'text/plain; charset=utf-8','.lrc':'text/plain; charset=utf-8'};
export async function serveAsset(request, item) {
  if (!item) return new Response('找不到文件', {status:404});
  const s=await stat(item.path).catch(()=>null);
  if (!s?.isFile() || !s.size) return new Response('文件已缺失或为空',{status:404});
  const size=s.size, headers={'content-type':TYPES[extname(item.path).toLowerCase()] || 'application/octet-stream','cache-control':'no-store','accept-ranges':'bytes','x-content-type-options':'nosniff'};
  const value=request.method==='HEAD'?null:request.headers.get('range');
  if (!value) return new Response(request.method==='HEAD'?null:Readable.toWeb(createReadStream(item.path)),{headers:{...headers,'content-length':String(size)}});
  const m=/^bytes=(\d*)-(\d*)$/.exec(value);
  if (!m || (!m[1]&&!m[2])) return new Response(null,{status:416,headers:{...headers,'content-range':`bytes */${size}`}});
  const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
  const end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=size)
    return new Response(null,{status:416,headers:{...headers,'content-range':`bytes */${size}`}});
  return new Response(request.method==='HEAD'?null:Readable.toWeb(createReadStream(item.path,{start,end})),{status:206,headers:{...headers,'content-length':String(end-start+1),'content-range':`bytes ${start}-${end}/${size}`}});
}
