// 改编自 CixiSVesper 的声音分析实现，MIT 许可见 lib/sound/LICENSE。
export const READ_TOOL = 'sound_read';
export const TRANSCRIBE_TOOL = 'sound_transcribe';
export const RHYTHM_TOOL = 'sound_rhythm';
export const MELODY_TOOL = 'sound_melody';
export const CHORDS_TOOL = 'sound_chords';
export const STRUCTURE_TOOL = 'sound_structure';

const string = description => ({ type: 'string', description });
const number = description => ({ type: 'number', description });
const input = string('本地音频或带音轨的视频文件路径。');
const separate = { type: 'boolean', description: '默认启用分离，分析干声或混音本身时可关闭。' };
const separation = {
  separate,
  separator: { type: 'string', enum: ['auto', 'onnx', 'demucs', 'hpss', 'none'],
    description: '自动依次尝试本地 MDX、Demucs 和 HPSS。HPSS 只区分谐波与打击成分。' },
};
const windows = { type: 'array', items: { type: 'string' }, description: '音高窗口，如「副歌:67.8:70.2」，单位秒。' };
const speech = {
  model: string('已准备好的本地转写模型名，默认使用设置中的模型。'),
  language: string('语言代码，如 zh、en 或 auto，默认自动识别。'),
  prompt: string('转写提示词。'),
  lyrics: string('本地歌词文本文件，用于辅助转写和核对。'),
  srt: string('可选的新 .srt 文件路径，不覆盖已有文件。'),
  head: { type: 'integer', description: '报告显示的转写行数，默认 20。' },
  vad: { type: 'boolean', description: '启用混音语音检测，可能漏掉歌声。' },
  vadMode: { type: 'string', enum: ['auto', 'vocals', 'off', 'mix'], description: '默认自动选择语音检测方式。' },
};
const aliases = { language: 'lang', windows: 'window' };

function define(name, command, description, options) {
  const properties = { input, ...options };
  return run => ({
    name, description,
    parameters: { type: 'object', properties, required: ['input'], additionalProperties: false },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
      render: (_args, value) => [{ type: 'text', text: value?.text ?? '' }],
    },
    timeoutMs: 30 * 60 * 1000,
    isConcurrencySafe: () => false,
    presentCall: (args = {}) => ({ card: 'generic', title: name, kind: 'read', rawInput: args }),
    async execute(args, exec) {
      if (!args?.input?.trim()) throw new Error('请提供本地音频或视频文件。');
      // input 是位置参数。其余参数只从公开的工具定义里挑选，禁止透传任意 CLI 开关。
      if (args.head != null && (!Number.isSafeInteger(args.head) || args.head < 0)) throw new Error('字幕行数须为非负整数。');
      const argv = [args.input];
      for (const key of Object.keys(options)) {
        const value = args[key];
        if (key === 'separate' && value === false) argv.push('--no-separate');
        if (value == null || value === false) continue;
        const flag = '--' + (aliases[key] || key).replace(/[A-Z]/g, c => '-' + c.toLowerCase());
        if (value === true) argv.push(flag);
        else for (const item of [].concat(value)) argv.push(flag, String(item));
      }
      const { report } = await run(command, { args: argv, signal: exec?.signal });
      return { text: report };
    },
  });
}

export const readSpec = define(READ_TOOL, 'all', '综合分析本地音视频的节奏、旋律、和弦。具备本地模型时附带转写。', { ...speech, windows, ...separation });
export const transcribeSpec = define(TRANSCRIBE_TOOL, 'transcribe', '用本地 faster-whisper 转写语音或歌词，可指定时间段。时间戳和歌词需要核对。', {
  ...speech, start: number('开始秒数，默认 0。'), end: number('结束秒数，默认到文件末尾。'),
  includeCues: { type: 'boolean', description: '在报告中附加全部字幕时间码与文本。' }, ...separation,
});
export const rhythmSpec = define(RHYTHM_TOOL, 'rhythm', '估算 BPM、鼓点和节拍网格，可核对视频切点。留意半速与倍速歧义。', {
  video: string('可选的本地视频路径。'), bpm: number('指定 BPM。'), fps: number('导出时间码帧率，默认 25。'),
  gridLevel: { type: 'string', enum: ['bar', 'beat'], description: '按小节或拍点导出。' },
  gridCsv: string('新建节拍网格 .csv 的路径。'), barsCsv: string('新建小节能量 .csv 的路径。'), separate,
});
export const melodySpec = define(MELODY_TOOL, 'melody', '估算音域、调性和窗口内旋律。混音低音可能干扰主唱音高。', { windows, ...separation });
export const chordsSpec = define(CHORDS_TOOL, 'chords', '估算和弦时间线及持续时间，和弦性质只作参考。', { ...separation, key: string('可选的调性提示，如 G#m。') });
export const structureSpec = define(STRUCTURE_TOOL, 'structure', '按能量和分离结果推测段落边界，段名和人声起止需核对。', {
  window: number('分析窗长，默认 0.25 秒。'), minLen: number('最短段长，默认 2 秒。'), ...separation,
});
