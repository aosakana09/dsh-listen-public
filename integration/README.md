# World 的听歌开关接入

## 当前可选后端方案

[World 0.9.1](https://github.com/chenkezhen480/dsh-world/pull/172) 已提供独立后端入口。在项目副本中，将打包得到的 `dsh-listen-0.3.0.tgz` 放在可解析依赖的项目根目录。下面给出本地 npm 项目的验证方式。已安装的桌面版请使用宿主支持的插件管理流程，不要手动覆盖正在运行的依赖目录。

```sh
npm install --ignore-scripts --no-save --package-lock=false ./dsh-listen-0.3.0.tgz
node --input-type=module -e "import {createListenModule} from 'dsh-listen/world'; console.log(typeof createListenModule)"
```

在 World 所在目录验证输出为 `function` 后，在 World 插件配置中设置 `listen: { adapter: dsh-listen, offline: true }`，无需叠加下方补丁。让 World 能解析到 `dsh-listen/world`，同时使用独立歌架时关闭其全局工具注册。重载后到健康栏开启听歌，默认只复用本地环境。若同意首次联网准备，可将 `offline` 改为 `false`。首次无本地模型时选择 tiny；希望减少歌词错漏可指定 `model: medium`，另需约 1.5 GB 权重和更多运算时间。切回 `adapter: builtin` 可恢复内置路径。下方两份补丁和 `verify-world.mjs` 仅用于旧基线复现，旧版验证脚本假定加载独立实现。

## 旧基线复现

面向 [dsh-world dev 455d1c9](https://github.com/chenkezhen480/dsh-world/tree/455d1c959a4681207be7cd1975ff54fde786bdaf) 的可选接入方案。适配器由 `dsh-listen` 0.3.0 的 ESM 子路径 `dsh-listen/world` 导出。此处的两个补丁是替代方案。运行 `dsh-listen` 自身不会修改或修补 World。

### 仅供旧版使用的补丁步骤

1. 在独立的 World 源码副本上应用 `world-dev.patch`。它同步声明 `dsh-listen` 为可选 peer，保留原单元测试的内置后端及测试替身，运行时只加载外部适配器。`world-0.8.11-lib.patch` 仅供没有 TS 源码时在 World 0.8.11 **解包副本**上验证编译入口，不能叠加在已由前一个补丁构建的产物上。
2. 将可信的 `dsh-listen@0.3.x` 包作为依赖放在 World 的 Node ESM 解析路径内。可用上面的本地安装包先在副本里核实子路径。可选 peer 不保证依赖自动安装；准备环境仅指探测或补齐本地音频运行环境。不要直接改在线配置中的 `node_modules`。
3. 只需 World 的听歌工具时，保持独立插件的入口未挂载。若还需要独立歌架，请在独立版上设 `registerTools: false`，保留 UI/API，并先重新加载那一侧。只关闭 World 的听歌开关不会卸掉另一个插件已全局注册的工具。若宿主提供 `tools.registered`，打开目录时会检查是否已有同名工具，有冲突则拒绝打开整组并给出配置提示。旧宿主仍依赖上面的配置和目录注册失败回滚。
4. World 生活线开启时，通过世界控制台原有的听歌开关启动。在家会话请求 `open_tool_group({group:'listen_song'})`。现有的家会话判定、房间范围、插件启停和压缩后的目录收起逻辑仍由 World 执行。

```sh
# 在单独的 World 源码副本根目录运行。LISTEN 是 dsh-listen 项目根目录的绝对路径。
git apply --check "$LISTEN/integration/world-dev.patch"
git apply "$LISTEN/integration/world-dev.patch"
node --input-type=module -e "import {createListenModule} from 'dsh-listen/world'; console.log(typeof createListenModule)"
# 编译副本改用 world-0.8.11-lib.patch，测试时去掉 WORLD_SOURCE=1。
WORLD_ROOT="$PWD" WORLD_SOURCE=1 node "$LISTEN/integration/verify-world.mjs"
```

PowerShell 下设置 `$env:WORLD_ROOT` 为副本根目录，`$env:WORLD_SOURCE` 设为 `1`（TS）或 `0`（JS）。在已准备好 `@deepseek-ai/dsh-tools` 0.3.0-rc.2 的副本内，使用支持直接运行 TypeScript 的 Node 24+。测试程序在临时目录运行，以离线替身代替实际安装与模型准备，使用真实的 World 工具目录和家庭作用域注册逻辑，模拟代理及工具注册表。它不调用在线模型或播放音乐。完整上游验收另需运行 World 自身的 typecheck、build 和测试。

## 启动成本与数据边界

- 默认关闭时不导入适配器、不运行探测、不下载。已保存为开启的世界也会在下次启动时准备环境。首次使用前请决定是否允许下载，离线机器应先设置 `listen.offline: true`。只在这个世界的听歌服务启动后才会调用 `probe()`，并发启动共用准备操作。
- World 的 `listen` 配置保留 `python`、`ffmpeg`、`musicDir`、`demucsPython`，增加 `assets`（资源目录）、`model`（`tiny`、`base`、`small`、`medium`、`large-v3`）和 `offline`。例如 `{"listen":{"model":"tiny","offline":true}}`。运行时目录为世界下的 `senses/listen-runtime`，报告写到 `senses/listen_song`。准备逻辑见主包 `lib/bootstrap.js`，已有兼容环境可复用，缺失时联网模式可能下载 Python、包和模型。离线准备失败时查世界健康状态，修正配置后重新开启。离线设置针对环境准备，另配 Demucs 时需自行预置其权重。
- 关闭会中止准备及在途调用。旧启动尝试即使迟到，也不能覆盖新的启动结果。适配器缺失或探测失败时不对外发布工具，保留生活线和其他目录。缺包时把相容的本地包加入解析路径并重启副本，不会自动安装全局插件。
- 可用工具为 `listen_scan`、`listen_view`、`listen_segments`、`sound_read`、`sound_transcribe`、`sound_rhythm`、`sound_melody`、`sound_chords`、`sound_structure`，显式配置 `demucsPython` 才提供 `listen_stems`。音频限房间与允许的音乐目录。分段使用本世界报告目录内的分轨。
- 回退时先关闭听歌，保留报告。回到干净的副本，先执行 `git apply --check -R` 加原补丁路径，检查通过再执行 `git apply -R` 加同一补丁路径。TS 入口还要重新构建。已有更改时应先处理冲突。
