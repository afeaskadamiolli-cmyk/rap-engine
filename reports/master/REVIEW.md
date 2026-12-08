# RapEngine 独立验收

复核环境为 Windows、Node.js 22.20.0、Chrome 158 和 Python 3.12.3。两个实际子 Agent 各自负责一个模块，在独立暂存目录交付。Master 将产物写入各自 Git 工作树，再复查指定提交。两个工作树均已附加到当前聊天。

## Flow Editor

| 阶段 | 提交 | 复核证据 |
|---|---|---|
| F0 | `2f36c1841e52d584f1e3f51debb25c43734306c3` | 6 项单测通过。Chrome 四小节、16 拍、Kick/Flow。增删 25→26→25 个事件，140→80 BPM 将总时长由 6.86 秒变为 12 秒。 [阶段和截图](../flow/F0.md) |
| F1 | `3276715696ad21a23b1cd1eb63d9367c690e892a` | 8 项单测通过。Chrome 支持 16 小节、40–240 BPM、8/16/32 分和三连音网格、自由拖动与缩放、50 步撤销重做、坏文件保护、刷新和 JSON 往返。 [阶段和截图](../flow/F1.md) |
| F2 | `6ab28a18e47d73d36a4346bfafb091c91c8be4a7` | 10 项单测通过。传输控制和分轨配置通过，五分钟 Chrome 实时音频图检测 600/600，无漏触发及重复。Windows 输出回环见下文。 [阶段和音频](../flow/F2.md) |
| F3 | 同 F2 | 独立浏览器脚本完成四小节、144→120 BPM、两次选区循环、重音修改、刷新及导入后重播。完整场景首次及重播各触发 17 次，循环触发 10 次。用户实际试听待完成。 [运行记录](f3/scenario.json) · [四小节工程](f3/four-bar-session.json) · [截图](f3/four-bar-session.png) |

F2-07 的耳机输出前音频信号通过 Windows 默认输出端点的 WASAPI 回环测量。先用 4 个间隔 550 毫秒的 Web Audio 脉冲核验端点可捕捉浏览器输出。随后使用 120 BPM 的互不重叠 Kick 和 Hi-hat，Windows 48 kHz，32 位立体声。起点误差以第一击为原点。第一次检测 98 次，两个额外峰值偏离节奏模板，测量未通过。复测 96/96，P95 相对误差 6.359 毫秒，60 秒累计漂移 +6.359 毫秒。结论适用于测试端点。两次所测调度器与最终提交的文件 SHA256 一致。[初测](flow-device-attempt-1.json) · [复测](flow-device.json) · [设备复现](flow-device.mjs)

五分钟测量使用 Chrome 实时渲染图。P95 相对起点误差 0.104 毫秒，Kick 与 Hi-hat 的强弱音峰值比均为 2。调度器首次长测受到 CDP 单请求超时，改为在页面后台执行并周期读取进度，Agent 与 Master 随后各通过一次完整五分钟测量。[浏览器五分钟结果](flow-loop-5min.json) · [实时 WAV](../flow/f2-preview-realtime.wav) · [离线 WAV](../flow/f2-preview-offline.wav)

```powershell
npm --prefix flow-editor test
npm --prefix flow-editor run test:browser
npm --prefix flow-editor run test:transport
npm --prefix flow-editor run test:audio -- test-results --long
node reports/master/flow-device.mjs flow-editor test-results/output-loopback.json
node reports/master/flow-scenario.mjs flow-editor test-results/flow-scenario
```

F0–F2 已合并至 main。整个项目的实际可听体验仍由用户试听确认。

## Lyrics Engine

| 提交 | 独立复核 |
|---|---|
| `e3ff7846a36654e807bb23cf22fc78842b0cd827` | 8 项自动测试，50 题离线结构检查。开发 30、盲测 20，每类 10。自编导入重跑新增 0。 |
| `679018f7aed09d5c1f7f95fd58eb524d1f1e11b3` | 14 项测试，检索、增强关闭、权限撤销、重合警示和审计。 |
| `dc86164c44b4006d61c8a741f0c5ffa6cf28d71a` | 18 项测试及同参数开发集 30 题 × 4 组，共 120 次 Mock 调用。E3 实际加入特征 24/30，E4 为 20/30。空评审表的人工分母为 0。 |
| `4f3fec7639e8600a5503d0fdfd5f3f0dbeaadb98` | Responses 通过 FoxCoding 模型目录及一次真实 Responses SSE 调用。 |
| `49f5b0a59169f10dd9c93dbfc45015d1d3b6b3d7` | 27 项测试。LRCLIB 首次导入 20 首，重复运行确认全部已收录。首次重建索引 20 首，增量运行新增 0 首、复用 20 首。关键词「兄弟」在真实本地索引命中 3 首。 |

真实 FoxCoding 额度为 1 次，服务返回 gpt-6.2-sol、高推理强度、输入 151 token、输出 502 token、9.19 秒，响应中的费用字段缺失。它给了 3 组创意联想，目标为 1 组，因此保留失败结果。代码已把候选数组精确数量写入共享提示，修订后经过本地测试。再次真实验证需要新增额度。原始 Prompt、输出及用量存放在项目的 `private/foxcoding-smoke.json`。

真实作品的来源、许可、导入及重复运行日志保存在 `private/`。仅启用非商用本地存储和检索，模型试跑使用自编题。完整真实基线、50 首首批验收、1,000/5,000 规模对照、远程语料增强和人工盲测仍待完成。因阶段门禁未全通过，Lyrics 分支保留在独立工作树。

```powershell
Set-Location 'C:/Users/Administrator/.codex/worktrees/rap-lyrics/rap'
Push-Location lyrics-engine
python -B -X utf8 -m unittest discover -s tests -v
Pop-Location
python -B -X utf8 lyrics-engine/lyrics.py evaluate --split all --output private/lyrics-review
python -B -X utf8 lyrics-engine/lyrics.py search --db 'F:/Work/coding/demo/rap/private/corpus.sqlite' --mode keyword --query '兄弟'
```

## Master 验收状态

### 2026-12-07 F6 编曲交互与本机音频模型

- `91cff13` 和 `d8522a3` 合并为 `cbc2294`。Chrome 验证右键拖动框选、批量操作及撤销，并保留单击删除。标尺可定位到第 2 拍，播放中拖至第 4 拍后从该位置继续。循环内跳转保留选区及正确回绕。空格测 BPM 测得约 131 BPM，按键连发被忽略，点击应用后才写入工程。[FL Studio Playlist](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/playlist.htm) · [Tempo Tapper](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/toolbar_panels.htm)
- `npm test` 15/15。`node test/browser-recording.mjs` 通过 RNNoise 和局部噪声门槛保留 12/12 个发声起点，弱重音力度 85、强重音 124。独立纯底噪样本旧检测设置产生 1 个事件，新流程产生 0 个。[RNNoise](https://github.com/xiph/rnnoise)
- `npm run test:voice-models -- ../private/flow-voice-check/f6-mix.wav` 运行实际 SCNet 权重。10 秒普通话合成音节与伴奏的混音，分离后写入 8/8 个起点，工程从 4 小节扩展到 5 小节，最后一个事件在第 18 拍，撤销可恢复工程。权重通过固定 SHA-256 校验。真人密集连读、叠唱与实际混音的召回率仍待测。[SCNet 权重许可](https://github.com/starrytong/SCNet/issues/35#issuecomment-4999873539) · [实测混音](../../private/flow-voice-check/f6-mix.wav)
- 增加基础步进模板，每拍和每半拍可填充 Kick 或 Flow，按当前小节数生成事件并支持撤销。原曲分离入口已保留本机人声预览。波形裁剪、删除和同步原曲播放仍是下一轮。

### 2026-12-07 F5 网格与麦克风录音

- `5bacb14` 和 `7554e07` 合并为 `c0baf2e`。执行 `npm test`，15/15 通过。`npm run test:browser` 使用 Chromium 鼠标输入验证左键放置、选中、右键删除和菜单抑制、拖动与吸附，以及键盘、历史和保存。原有文件导入场景 `npm run test:voice` 通过。
- `node test/browser-recording.mjs` 将已知 120 BPM 音频送进 Chromium 的模拟麦克风。0.7 秒首拍被识别为 0.7075 秒，输出 12/12 个预期起点，细分为八分、八分、十六分、十六分。两个对比事件的力度为 86 与 126。通过权限拒绝反馈和写入撤销验证。
- 另用 Windows 普通话合成「啪」拼接包含弱起音、停顿和十六分密集段的三组样本，120、180、210 BPM 各 10/10，吸附位置全部匹配。按单帧精简算法参考 aubio、Essentia 的起点检测思路，录音采用 MDN Web Dictaphone 同类浏览器 API。真人及设备拾音未测。

### 2026-12-07 人声 Flow 与本地歌词 RAG

- F4 提交 `6ed2f10`，合并 `9a8ef45`。从提交解出干净副本，运行 `npm --prefix flow-editor test`（14/14）及 `npm --prefix flow-editor run test:voice`。Chrome 验证三连音 6 个事件、混合细分 12 个事件，以及应用、修改力度、Web Audio 调度、撤销、JSON 导出回读、静音与坏文件。合并后单测复跑通过。
- 另将普通话合成音节按 120 BPM 拼接为 [rhythmic-tts.wav](../../private/flow-voice-check/rhythmic-tts.wav)。首拍偏移 0.24 秒，第一小节为三连音，第二小节为八分／八分／十六分／十六分。合并版本在 PCM 核验中检测到 24/24 个预期起点，最大绝对误差 4.06 毫秒，吸附后位置全部匹配。连续真人说唱、弱音和伴奏下的准确率仍待验证。
- Lyrics 提交 `c138586`、`3a105e8`，合并 `7936035`。合并后执行 `python -B -X utf8 -m unittest discover -s lyrics-engine/tests`，34/34 通过。干净副本从清单与原文文件独立重建 1,402 首，全部建立索引，两首年份为空。实测关键词「凌晨」、场景「凌晨在城市里走」、韵脚「光」均返回带来源的结果。
- 使用本机 Ollama 0.40.21 与 Qwen3 4B。默认推理耗尽输出预算，关闭推理后仍有自由文本，启用结构化 JSON 后创意任务 2/2 组通过，合并后八行任务 1/1 组通过。两次成功运行各有 3 组语料特征进入 Prompt。普通八行试跑的指定韵脚命中 0/8，明确给出句末同韵约束的复跑命中 7/8。两个样本的相似性检查均未触发复核。真人语言质量和相对基线收益待盲测。原始运行记录位于 `private/lyrics-runtime/`。

### 2026-12-06 网易云导入复核

在独立目录解出 Lyrics 提交 `af60b5c5f725897fdc13a9079e9da0ccd66bf0d1`，以 Python 3.12 执行 `python -B -m unittest discover -s lyrics-engine/tests`（`PYTHONPATH=lyrics-engine`），28/28 通过。导入测试覆盖粉丝等于 300,000、缺核验证据、缺权限、常见后缀叠加、仅另版有正文、翻译行清理和重复运行。

用生产数据库的临时副本及 501 首自编作品的两套录音清单执行两轮导入。第一轮新增 501 首、跳过另版 501 条。第二轮命中相同正文 501 首、跳过另版 501 条、新增 0 首。副本保留既有 LRCLIB 20 条，SQLite 完整性检查通过。真实数据库只读检查通过，网易云 0 首、LRCLIB 20 首。新提交留在 Lyrics 分支，L1 真实语料门禁待验收。

Flow 单测复跑通过 10/10。本轮 Chrome 和 Edge 在浏览器调试连接阶段超时，已有实时播放和设备回环记录见上文。F3 仍待用户实际试听。

M-01–M-09 的组织、任务契约、复核、失败返工、隔离、提交、成本记录和双入口均已建立。M-06 的真实质量证据仍待真实对照。M-10 记录 Flow 试听和 Lyrics 盲测待用户核验。详细门禁和当前状态见 [验收表](../../docs/ACCEPTANCE.md)。
