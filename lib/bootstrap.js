import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const helper = fileURLToPath(new URL('../scripts/bootstrap.py', import.meta.url));
const requirements = fileURLToPath(new URL('../requirements-sound.txt', import.meta.url));
const win = process.platform === 'win32';
const models = new Set(['tiny', 'base', 'small', 'medium', 'large-v3']);
const uvVersion = '0.9.11';
const pending = new Map();
const unique = items => [...new Set(items.filter(Boolean))];
const file = async path => (await stat(path).catch(() => null))?.isFile();
const check = signal => signal?.throwIfAborted();

// Avoid writing to the user's existing environment through a junction or a symlink.
async function privateDirectory(path) {
  await mkdir(path, { recursive: true });
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('隔离目录不能指向外部路径');
}

function execute(cmd, args, timeout, env, signal) {
  return new Promise(resolve => {
    execFile(cmd, args, { timeout, env: { ...process.env, ...env }, signal,
      windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
    (error, out, err) => resolve({ code: error?.code ?? (error ? -1 : 0), out, err }));
  });
}

// uv publishes platform wheels on PyPI. Extract only the named binary, never arbitrary paths.
function uvBinary(zip, name) {
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'));
  if (end < 0 || end + 22 > zip.length) throw new Error('uv 安装包目录损坏');
  let offset = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) break;
    const size = zip.readUInt32LE(offset + 20), length = zip.readUInt16LE(offset + 28);
    const path = zip.toString('utf8', offset + 46, offset + 46 + length);
    if (path === `uv-${uvVersion}.data/scripts/${name}` || path === `uv/${name}`) {
      const header = zip.readUInt32LE(offset + 42), method = zip.readUInt16LE(offset + 10);
      if (zip.readUInt32LE(header) !== 0x04034b50 || ![0, 8].includes(method)) break;
      const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
      const data = zip.subarray(start, start + size);
      const binary = method === 8 ? inflateRawSync(data, { maxOutputLength: 128 * 1024 * 1024 }) : data;
      if (!binary.length || binary.length !== zip.readUInt32LE(offset + 24)) break;
      return binary;
    }
    offset += 46 + length + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  throw new Error('uv 安装包未找到匹配的可执行文件');
}

async function getUv(root, signal, request) {
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  const platform = { win32: `win_${process.arch === 'x64' ? 'amd64' : 'arm64'}`,
    darwin: `macosx_\\d+_\\d+_${process.arch === 'x64' ? 'x86_64' : 'arm64'}`,
    linux: `${process.report?.getReport?.().header.glibcVersionRuntime ? 'manylinux' : 'musllinux'}[^-]*_${arch}` }[process.platform];
  if (!platform || !arch) throw new Error('当前平台缺少匹配的 uv，请配置 Python 3.10–3.13');
  const get = async (url, ms) => {
    const deadline = AbortSignal.timeout(ms);
    const response = await request(url, { redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    if (!response.ok) throw new Error(`无法获取 uv（HTTP ${response.status}）`);
    return response;
  };
  const meta = await (await get(`https://pypi.org/pypi/uv/${uvVersion}/json`, 30000)).json();
  const match = new RegExp(`^uv-${uvVersion.replaceAll('.', '\\.')}-py3-none-${platform}(?:\\.[\\w]+)*\\.whl$`);
  const wheel = meta.urls.find(item => !item.yanked && match.test(item.filename));
  if (!wheel || new URL(wheel.url).origin !== 'https://files.pythonhosted.org'
    || !(wheel.size > 0 && wheel.size <= 96 * 1024 * 1024)) throw new Error('找不到适配本机的 uv 安装包，请配置 Python');
  const zip = Buffer.from(await (await get(wheel.url, 300000)).arrayBuffer());
  if (zip.length !== wheel.size || createHash('sha256').update(zip).digest('hex') !== wheel.digests.sha256)
    throw new Error('uv 安装包 SHA-256 校验失败');
  check(signal);
  const name = win ? 'uv.exe' : 'uv', target = join(root, name), temp = `${target}.${randomUUID()}`;
  await writeFile(temp, uvBinary(zip, name), { flag: 'wx', mode: 0o700 });
  await rename(temp, target);
  return target;
}

async function prepare({ dataDir, pythonPath, ffmpegPath, assets, model, signal, offline = false,
  onProgress, runner = execute, request = globalThis.fetch }) {
  const progress = (stage, message) => { check(signal); onProgress?.(message, stage); };
  const root = join(dataDir, 'runtime'), localAssets = join(dataDir, 'assets');
  const venv = join(root, 'venv'), python = join(venv, win ? 'Scripts/python.exe' : 'bin/python');
  const uv = join(root, win ? 'uv.exe' : 'uv');
  const env = {
    PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1',
    PYTHONPATH: '', PYTHONHOME: '', NUMBA_CACHE_DIR: join(root, 'cache', 'numba'),
    PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1', PIP_CACHE_DIR: join(root, 'cache', 'pip'),
    UV_PYTHON_INSTALL_DIR: join(root, 'python'), UV_CACHE_DIR: join(root, 'cache', 'uv'),
    UV_NO_MODIFY_PATH: '1', UV_NO_PROGRESS: '1', UV_LINK_MODE: 'copy', UV_NO_CONFIG: '1',
    UV_PYTHON_BIN_DIR: join(root, 'bin'), UV_SYSTEM_PYTHON: '0', UV_PYTHON_DOWNLOADS: 'automatic',
    HF_HOME: join(root, 'cache', 'hf'), HF_HUB_DISABLE_IMPLICIT_TOKEN: '1', HF_HUB_DISABLE_TELEMETRY: '1',
    HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_PROGRESS_BARS: '1', HF_HUB_DISABLE_XET: '1',
  };
  const run = async (cmd, args, timeout = 60000, extra = {}) => {
    check(signal);
    const res = await runner(cmd, args, timeout, { ...env, ...extra }, signal);
    check(signal);
    if (res.cancelled) throw new Error('准备已取消');
    return res;
  };
  const ensure = async (cmd, args, message) => {
    const result = await run(cmd, args, 1800000);
    if (result.code !== 0) throw new Error(`${message}（${result.timedOut ? '超时' : '退出码 ' + result.code}）`);
  };
  const probe = async (cmd, operation, ...params) => {
    const result = await run(cmd, ['-B', '-X', 'utf8', helper, operation, ...params],
      operation === 'download' ? 3600000 : 120000, operation === 'download' ? { HF_HUB_OFFLINE: '0' } : {});
    let data;
    try { data = JSON.parse(String(result.out).trim().split(/\r?\n/).at(-1)); } catch { /* missing or unusable runtime */ }
    if (operation === 'download' && (result.code || !data?.ready))
      throw new Error(`转词模型 ${model} 下载或 CPU 校验失败（${result.timedOut ? '超时' : data?.error || result.code}），请检查网络及剩余空间`);
    return result.code === 0 ? data : undefined;
  };
  const ffmpeg = async candidates => {
    for (const path of unique(candidates)) {
      const result = await run(path, ['-version'], 15000);
      if (result.code === 0 && /^ffmpeg version /im.test(result.out)) return path;
    }
  };
  progress('probe', '检查本地 Python、分析依赖与 FFmpeg');
  let ff = await ffmpeg([ffmpegPath, process.env.DSH_FFMPEG_PATH, process.env.FFMPEG_PATH, 'ffmpeg']);
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const bundled = join(home, 'dsh-runtimes', 'dsh-next-primary-runtime', 'dependencies', 'python', win ? 'python.exe' : 'bin/python3');
  const candidates = unique([pythonPath, process.env.LISTEN_PYTHON, python, process.env.DSH_PYTHON_PATH, bundled,
    ...(win ? ['python', 'python3'] : ['python3', 'python'])]);
  let selected, base, reusable;
  for (const path of candidates) {
    if (isAbsolute(path) && !(await file(path))) continue;
    const info = await probe(path, 'probe');
    if (!info?.python || !isAbsolute(info.python)) continue;
    if (info.compatible && path !== python) base ||= info.python;
    if (path === python && info.compatible) reusable = true;
    if (!ff && info.ffmpeg) ff = await ffmpeg([info.ffmpeg]);
    if (info.core && info.speech && ff) { selected = info.python; break; }
  }
  if (!selected) {
    if (offline) throw new Error(`离线模式：缺少兼容的 Python 分析及转词环境${ff ? '' : '或 FFmpeg'}，未安装任何依赖`);
    await privateDirectory(root);
    await privateDirectory(venv);
    progress('python', '准备插件专用 Python 环境');
    let pip = reusable && (await run(python, ['-m', 'pip', '--version'])).code === 0;
    if (!pip && base && !reusable && !(await file(python))) {
      pip = (await run(base, ['-m', 'venv', venv], 180000)).code === 0;
    }
    const deps = ['--only-binary=:all:', '-r', requirements, ...(!ff ? ['imageio-ffmpeg'] : [])];
    let installer;
    if (!pip) {
      for (const path of [uv, 'uv']) {
        if ((await run(path, ['--version'], 10000)).code === 0) { installer = path; break; }
      }
      if (!installer) {
        progress('uv', '下载并校验 uv 引导程序');
        installer = await getUv(root, signal, request);
      }
      if (!reusable) {
        progress('managed', '下载并校验托管 Python 3.12');
        if (await stat(venv).catch(() => null)) await rename(venv, join(root, `incomplete-${randomUUID()}`));
        await ensure(installer, ['venv', '--managed-python', '--python', '3.12', venv], '无法创建托管 Python 环境');
      }
    }
    progress('packages', '为听歌安装分析、转词与音频解码依赖');
    if (!(await file(join(venv, 'pyvenv.cfg'))) || !(await file(python)) ||
      (await run(python, ['-I', '-c', 'import os,sys; sys.exit(not (sys.prefix != sys.base_prefix and os.path.samefile(sys.prefix,sys.argv[1])))', venv])).code !== 0)
      throw new Error('未生成隔离环境，已停止安装');
    if (pip) await ensure(python, ['-m', 'pip', '--isolated', '--require-virtualenv', 'install', '--disable-pip-version-check', '--no-input',
      '--cache-dir', env.PIP_CACHE_DIR, ...deps], '插件依赖安装失败，请检查 PyPI 连接和 Python 版本');
    else await ensure(installer, ['pip', 'install', '--python', python, ...deps], '插件依赖安装失败，请检查 PyPI 连接');
    const info = await probe(python, 'probe');
    if (!info?.core || !info.speech) throw new Error('依赖安装后导入失败，请检查本机动态库和 Python 版本');
    ff ||= await ffmpeg([info.ffmpeg]);
    if (!ff) throw new Error('FFmpeg 验证失败，请手动指定可执行文件');
    selected = python;
  }
  progress('model', `检查 ${model} 本地转词模型`);
  const ready = soundAssets => {
    progress('ready', '听歌环境已就绪');
    return { pythonPath: selected, ffmpegPath: ff, soundAssets, model };
  };
  for (const source of unique([assets, process.env.LISTEN_ASSETS, localAssets])) {
    const folder = join(resolve(source), 'models', model);
    if (await file(join(folder, 'model.bin')) && (await probe(selected, 'validate', folder))?.ready) return ready(resolve(source));
  }
  if (offline) throw new Error(`离线模式：找不到可供 CPU 使用的 ${model} 模型，请检查 assets/models/${model}`);
  progress('download', `下载并校验 ${model} 本地转词模型`);
  const parent = join(localAssets, 'models'), target = join(parent, model), temp = join(parent, `.${model}.partial`);
  for (const path of [localAssets, parent, temp]) await privateDirectory(path);
  await probe(selected, 'download', temp, model);
  check(signal);
  const previous = join(parent, `${model}.incomplete-${randomUUID()}`);
  const replacing = await lstat(target).catch(() => null);
  if (replacing) await rename(target, previous);
  try { await rename(temp, target); }
  catch (error) {
    if (replacing) await rename(previous, target);
    throw error;
  }
  return ready(localAssets);
}

/** Serialize writes per data directory. A later call can request a different model or offline policy. */
export async function prepareEnvironment(options = {}) {
  const { dataDir, model = 'tiny', signal } = options;
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) throw new Error('需要绝对路径 dataDir');
  if (!models.has(model)) throw new Error('不支持的转词模型');
  check(signal);
  const key = resolve(dataDir);
  const task = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(() => prepare({ ...options, dataDir: key, model }));
  pending.set(key, task);
  try { return await task; } finally { if (pending.get(key) === task) pending.delete(key); }
}
