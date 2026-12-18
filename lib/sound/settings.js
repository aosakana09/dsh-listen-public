// 改编自 CixiSVesper 的声音分析实现，MIT 许可见 lib/sound/LICENSE。
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG_NAME = 'dsh-listen/sound.json';

export function configPath(env = process.env) {
  return join(env.DSH_HOME?.trim() || join(homedir(), '.dsh'), CONFIG_NAME);
}

export function readRaw(env = process.env, strict = false) {
  const path = configPath(env);
  try {
    const value = JSON.parse(fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要 JSON 对象');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    if (strict) throw new Error('请先修复声音设置文件，未覆盖原文件。');
    console.warn('[dsh-listen] 声音设置文件无法读取，暂时使用默认设置。');
    return {};
  }
}

/** 只接受白名单里的种类，避免把任意键写进配置文件。 */
export const ALLOWED = {
  device: ['auto', 'gpu', 'cpu'],
  separator: ['auto', 'onnx', 'demucs', 'hpss', 'none'],
  model: ['tiny', 'base', 'small', 'medium', 'large-v3'],
};

export function normalize(raw = {}) {
  const pick = (k, fallback) => (ALLOWED[k].includes(raw[k]) ? raw[k] : fallback);
  return {
    device: pick('device', 'auto'),
    separator: pick('separator', 'auto'),
    model: pick('model', 'medium'),
  };
}

/** 读-改-写：只覆盖白名单里的键。 */
export function writeSettings(patch, env = process.env) {
  const current = readRaw(env, true);
  const next = { ...current };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!Object.hasOwn(ALLOWED,k)) continue;
    if (!ALLOWED[k].includes(v)) throw new Error(`${k} 只能是 ${ALLOWED[k].join(' / ')}`);
    next[k] = v;
  }
  const file = configPath(env);
  fs.mkdirSync(join(file, '..'), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

/**
 * 第一块 NVIDIA 显卡的显存（GB）。查不到返回 null —— 不假装知道。
 * 用 nvidia-smi 而不是 torch：设置页必须在没有它时也能工作。
 * 诊断用：SOUNDTRY_FAKE_VRAM=3.2 可模拟小显存机器，验证"降级 + 提示"这条路径。
 */
export function vramGb() {
  const fake = Number.parseFloat(process.env.SOUNDTRY_FAKE_VRAM ?? '');
  if (Number.isFinite(fake)) return Promise.resolve(fake);
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=memory.total', '--format=csv,noheader,nounits'],
      { timeout: 4000, windowsHide: true },
      (err, stdout) => {
        if (err) { resolve(null); return; }
        const first = String(stdout).trim().split(/\r?\n/)[0];
        const mb = Number.parseFloat(first);
        resolve(Number.isFinite(mb) ? Math.round((mb / 1024) * 10) / 10 : null);
      },
    );
  });
}

export const MIN_GPU_GB = 4;

/** 把「用户想要什么」翻译成「实际会怎么跑」，并把原因说清楚。 */
export async function resolveDevice(cfg = normalize(readRaw())) {
  const want = cfg.device;
  if (want === 'cpu') {
    return { want, effective: 'cpu', vram: null, reason: 'user-cpu', warning: null };
  }
  const vram = await vramGb();
  if (want === 'gpu') {
    if (vram === null) {
      return {
        want, effective: 'cpu', vram,
        reason: 'no-gpu',
        warning: '没有检测到可用的 NVIDIA 显卡，已改用 CPU 推理。',
      };
    }
    if (vram < MIN_GPU_GB) {
      return {
        want, effective: 'cpu', vram,
        reason: 'vram-too-small',
        warning: `显存 ${vram} GB，小于 ${MIN_GPU_GB} GB，暂不支持 GPU 推理加速（已强制 CPU）。`,
      };
    }
    return { want, effective: 'gpu', vram, reason: 'ok', warning: null };
  }
  // auto
  const effective = vram !== null && vram >= MIN_GPU_GB ? 'gpu' : 'cpu';
  return {
    want, effective, vram, reason: effective === 'gpu' ? 'auto-gpu' : 'auto-cpu',
    warning: effective === 'cpu' && vram !== null && vram < MIN_GPU_GB
      ? `显存 ${vram} GB，小于 ${MIN_GPU_GB} GB，自动使用 CPU。`
      : null,
  };
}
