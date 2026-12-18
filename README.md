# dsh-listen 0.3.0

在本机分析原曲、查看频谱、转写语音和歌词。核心工具和声音分析模块在同一包里，无需安装旧转词插件、歌唱插件或其他 DSH 音频插件。代码采用 MIT 许可，改编的声音分析模块保留了 [CixiSVesper 的许可](lib/sound/LICENSE)。模型权重、媒体、个人配置和 Python 环境均不随包发布。

## 获取和打包

[下载 0.3.0 源码](https://github.com/aosakana09/dsh-listen-public/archive/refs/tags/v0.3.0.zip) 并解压，或用 Git 获取。以下命令在装有 Node.js 和 npm 的终端里运行。

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/aosakana09/dsh-listen-public.git
cd dsh-listen-public
npm pack --ignore-scripts
```

解压源码的用户只需在解压后的项目根目录执行最后一行。生成的 `dsh-listen-0.3.0.tgz` 是本地安装包。此版本通过 GitHub 分发，未发布到 npm 注册表。

## 从 World 开启

**World 0.9.1 已包含可选后端入口**，默认仍使用内置听歌。只需要内置听歌时无需安装本包。使用独立后端时，先按[对接说明](integration/README.md)让 World 能加载 `dsh-listen/world`。同时使用独立歌架时，在独立包配置中设置 `registerTools: false`，避免全局工具绕过世界开关。

采用可选后端方案时，在 World 中显式选择 `listen.adapter: dsh-listen`。新版接入默认只复用本地环境，允许联网准备时需设置 `listen.offline: false`。开启后先检查解释器、分析依赖、FFmpeg 和转词模型。能复用就直接复用。全新环境会在当前世界的 `senses/listen-runtime` 下准备专用 Python 环境。需要网络时会访问 PyPI、托管 Python 的发行源与 Hugging Face，下载 Python 依赖、必要的运行时和转词模型。不会下载歌曲或发送原曲。检查成功后才向该世界开放工具。关闭后撤下工具并取消当前任务，保留已准备的环境。准备失败时查看健康栏提示，修正网络、空间或路径问题后重新开启。

- `config.listen.python`、`ffmpeg`、`musicDir` 可指定本机程序和允许的音乐目录。未指定音乐目录时仅允许房间内的输入。报告位于当前世界的 `senses/listen_song`。
- `assets` 指向资源根目录。未指定模型时优先寻找本地 medium、small、base、tiny、large-v3，首次没有模型时下载 tiny，默认使用 CPU。`model` 可以指定其中一种。`offline: true` 只复用已有环境，缺依赖时明确失败。模型选择和启动配置在接入端设置。
- 轻量 `tiny` 适合快速试跑，歌词可能有错词或漏字。需要更高准确度时可选 `medium`，已有权重可复用，否则还需下载约 1.5 GB 的模型，CPU 耗时和内存占用也会增加。首次准备 Python 和依赖的下载量另计。模型输出仍需对照原声校对。
- 自动分离优先用已备好的 MDX 或 Demucs，缺少模型时可退回 HPSS。HPSS 只区分谐波和打击成分，无法保证得到独立人声。首次启用不自动下载分离权重。`demucsPython` 仅用于额外的 `listen_stems`，显式调用该工具时 Demucs 可能下载权重。

## 独立使用

从源码目录运行 `npm pack --ignore-scripts` 生成本地 tgz，按宿主的本地插件包流程安装。`private: true` 防止误发 npm 公共注册表。独立模式使用 `cordis.patch.yml` 注册全局工具。独立模式不会在加载时自动安装依赖。先用 `listen_doctor` 检查本机环境。可在自己的虚拟环境内运行以下命令，另准备 FFmpeg。

```sh
python -m pip install -r requirements-sound.txt
```

只需核心分析可以改用 `requirements.txt`。独立配置支持 `pythonPath`、`ffmpegPath`、`demucsPython`、`ytdlpPath`、`dataDir`、`outputRoot`、`soundAssets`。解释器和 FFmpeg 也可通过 `LISTEN_PYTHON` 和 `FFMPEG_PATH` 指定。默认数据目录是 `DSH_HOME/dsh-listen`，未设 `DSH_HOME` 时使用主目录下的 `.dsh`。单独转词要先备好模型，默认 medium，设置页可更改。模型目录为 `LISTEN_ASSETS/models/<型号>`，默认资源根为数据主目录的 `assets`。模型需要 `model.bin`、`config.json`、`tokenizer.json` 和 `vocabulary.*`。MDX 可放置 `models/uvr/Kim_Vocal_2.onnx` 或 `models/uvr/UVR-MDX-NET-Voc_FT.onnx`。中文字体可以用 `LISTEN_FONT` 指定。

| 用途 | 工具 |
|---|---|
| 环境自检、整曲、区间分析 | `listen_doctor`、`listen_scan`、`listen_view` |
| 分轨、分段测量、三列表图 | `listen_stems`、`listen_segments`、`listen_table` |
| 综合分析、时间码转词 | `sound_read`、`sound_transcribe` |
| 节奏、旋律、和弦、结构 | `sound_rhythm`、`sound_melody`、`sound_chords`、`sound_structure` |

World 只开放授权目录内的测量和识别。它不提供全局自检、任意输出路径或写字幕的参数。独立工具支持新建字幕与节拍表。请勿同时注册同名的旧版声音工具。

## 歌架与报告

歌架读取已有歌库，没有歌库时仍可直接传本地文件做分析。播放的是原曲。只有报告与当前原曲指纹一致且未过期时才能按时间跳转。没有保存起始秒的旧分段不会推算跳转位置。报告记录保存当次是否发现同名歌词，未记录和没有歌词分别显示。

查看歌架不会清理文件。确认回收时只移动对应报告与标记，保留音频和曲目听感。下次确认回收时清理满七天且清单有效的旧条目。还原遇到重名会拒绝整批操作。回收与报告目录应在同一卷，进程中断或断电时请先核对磁盘内容。

## 验证

使用 Node 24 运行 `npm run check` 和 `npm test`。设置好 FFmpeg 后运行 `python tests/audio-smoke.py` 及 `python tests/lyrics-filter.py`。`node tests/smoke-local.mjs <音频路径>` 在临时目录生成真实报告。浏览器测试另需 React 19、React DOM 和 Chromium，可通过 `LISTEN_BROWSER` 指定浏览器。

详见[听歌流程手册](听歌流程手册.md)。
