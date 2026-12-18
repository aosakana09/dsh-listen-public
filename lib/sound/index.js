// 改编自 CixiSVesper 的声音分析实现，MIT 许可见 lib/sound/LICENSE。
import { join, delimiter, dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRaw, normalize, writeSettings, configPath, resolveDevice, MIN_GPU_GB } from './settings.js';
import { readSpec, transcribeSpec, rhythmSpec, melodySpec, chordsSpec, structureSpec } from './tools.js';

const script = fileURLToPath(new URL('../../scripts/soundtry.py', import.meta.url));

export async function soundSettings(request, cfg = {}) {
  if (cfg.worldScoped) throw new Error('请在当前世界的配置中管理声音设置。');
  if (request.method === 'POST') writeSettings(await request.json());
  const config = normalize(readRaw());
  const { vram, effective, warning } = await resolveDevice(config);
  return { ok: true, config, configPath: configPath(), vram, effective, warning, minGpuGb: MIN_GPU_GB };
}

function localAssets(cfg, raw) {
  if (cfg.worldScoped && (!cfg.soundAssets || !isAbsolute(cfg.soundAssets))) {
    throw new Error('请为当前世界设置独立的 soundAssets 绝对目录。');
  }
  return resolve(cfg.soundAssets || process.env.LISTEN_ASSETS || raw.assets || join(dirname(configPath()), 'assets'));
}

export function soundTools(cfg, run) {
  async function invoke(command, { args, signal }) {
    if (signal?.aborted) throw new Error('运行已取消');
    const raw = cfg.worldScoped ? {} : readRaw();
    const settings = normalize({
      device: cfg.device || raw.device, model: cfg.model || raw.model, separator: cfg.separator || raw.separator,
    });
    const assets = localAssets(cfg, raw);
    const device = await resolveDevice(settings);
    const gpu = device.effective === 'gpu';
    const bins = gpu ? ['cublas', 'cudnn', 'cuda_nvrtc'].map(k => join(assets, 'nvidia', k, 'bin')) : [];
    const env = {
      LISTEN_ASSETS: assets, DSH_FFMPEG_PATH: cfg.ffmpegPath || 'ffmpeg', HF_HUB_OFFLINE: '1',
      PATH: [...bins, process.env.PATH].filter(Boolean).join(delimiter),
      SOUNDTRY_DEVICE: gpu ? 'cuda' : 'cpu', SOUNDTRY_COMPUTE: gpu ? 'float16' : 'int8',
      SOUNDTRY_MODEL: settings.model, SOUNDTRY_SEPARATOR: settings.separator,
    };
    if (cfg.worldScoped) Object.assign(env, {
      TORCH_HOME: join(assets, 'models', 'torch'), HF_HOME: join(assets, 'cache', 'hf'),
      SOUNDTRY_PROMPT: '', SOUNDTRY_TRACKER: 'pyin', SOUNDTRY_INPROC_SEPARATE: '0',
      SOUNDTRY_FFMPEG: '', DSH_VIDEO_FFMPEG: '', FFMPEG_PATH: cfg.ffmpegPath || 'ffmpeg',
    });
    if (signal?.aborted) throw new Error('运行已取消');
    const result = await run(cfg.pythonPath || 'python', [script, command, ...args], 1800000, env, signal);
    if (signal?.aborted || result.cancelled) throw new Error('运行已取消');
    if (result.timedOut) throw new Error('分析超时');
    if (result.code !== 0) throw new Error((result.err || result.out || '分析失败').slice(-1500));
    const text = result.out || '';
    const marker = text.lastIndexOf('@@JSON@@');
    let report = (marker < 0 ? text : text.slice(0, marker)).trim();
    if (!report) throw new Error('未生成声音分析报告');
    if (command === 'transcribe' && args.includes('--include-cues') && marker >= 0) {
      const { cues } = JSON.parse(text.slice(marker + '@@JSON@@'.length));
      if (Array.isArray(cues)) report += '\n' + JSON.stringify(cues);
    }
    return { report: [device.warning, report].filter(Boolean).join('\n') };
  }
  return [readSpec, transcribeSpec, rhythmSpec, melodySpec, chordsSpec, structureSpec].map(build => {
    const spec = build(invoke);
    const execute = spec.execute;
    spec.execute = async (args, exec) => {
      try {
        if (cfg.worldScoped) {
          args = { ...args };
          delete args.model;
          delete args.separator;
        }
        return await execute(args, exec);
      } catch (error) {
        if (cfg.worldScoped) throw error;
        return { text: '声音分析失败 ' + (error?.message || String(error)) };
      }
    };
    return spec;
  });
}
