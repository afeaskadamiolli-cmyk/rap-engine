# F11 人声分离与录音监听独立验收

基线为 `837b9a9`。本轮音频均在本机处理，外部费用为 0。原始音频、分离音频与模型权重存放在 Git 忽略目录。

| ID | 状态 | 实测 |
|---|---|---|
| F11-01 | PASS | 核对商用软件的音乐分轨方式，接入可在本机运行的 SCNet-large ONNX。两种模型权重均校验通过，Chromium 分别调用模型、预览、写入并调度 8/8 个 Hi-hat。 |
| F11-02 | PENDING_HUMAN_REVIEW | 实际歌曲的两个停唱段分别减少 8.61 dB 和增加 3.10 dB 残留。目标唱段的两个版本均有 10 个起点。全曲逐音节误检率尚无人工标注。 |
| F11-03 | PENDING_HUMAN_REVIEW | Chromium 模拟麦克风验证录音监听、停止清理和输入隔离。实体耳机的试听及录放设备延迟待复核。 |

## 模型选型

FL Studio 的 Extract Stems 在本机使用机器学习拆出人声、鼓、贝斯和乐器。iZotope RX 的 Music Rebalance 以独立分轨调整人声与伴奏成分。项目沿用本地音乐源分离方式，使用 SCNet 的公开模型与 MIT 权重，已有快速 SCNet 仍可用。默认使用 SCNet-large。权重固定到 ONNX 发布版本，安装与推理均校验 SHA-256。[FL Studio](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/playlist_stemseparation.htm) · [iZotope RX](https://www.izotope.com/en/products/rx/features/music-rebalance.html) · [SCNet 权重许可](https://github.com/starrytong/SCNet/issues/35) · [SCNet-large ONNX](https://huggingface.co/audiojs/scnet-large)

## 同曲对照

用户新发的分离 WAV 与上一版对《柏拉图杀手》约 21 秒片段的输出相关系数约 0.9998。使用同一约 147.75 秒的原混音比较两种模型。SCNet-large 本机 CPU 处理约 538 秒。残留为指定窗口内未归一化的单声道 PCM RMS，以 dBFS 表示。停唱窗口按先前对样本的观察选择。

| 原曲区间 | SCNet | SCNet-large |
|---|---:|---:|
| 12.6–14.7 秒 | −56.14 dBFS，0 个触发 | −53.04 dBFS，0 个触发 |
| 18.5–20.5 秒 | −67.08 dBFS，0 个触发 | −75.69 dBFS，0 个触发 |
| 21.08–23.60 秒目标唱段 | 10 个起点 | 10 个起点 |
| 全曲起点候选 | 694 | 721 |

目标段有 7 个起点在毫秒取整后相同，其余相差约 5、35 和 41 毫秒。另一段可控普通话混音的静音残留约减少 6.7 dB，人声保留指标变差。浏览器的 8 起点回归样本上两者均检出 8/8，最长偏差为 5.96 ms。两种测试分别反映残留与已知音节的时序。

样本数据在 `.agent-stage/f11/real-song-ab.json`。同音量的 12.5–24.5 秒对照在 `.agent-stage/f11/scnet-compare.wav` 和 `.agent-stage/f11/scnet-large-compare.wav`。原始模型输出和复核脚本在 `.agent-stage/f11/` 与 `.agent-stage/f10-real-song/`。

## 录音监听

模拟麦克风场景验证 120 BPM 每拍间隔 0.500 秒，240 BPM 的 Kick 循环交替间隔 0.375 和 0.625 秒。测试覆盖 Kick 静音时回退到节拍器、停止与离页清理、拒绝麦克风权限、只使用麦克风流录音。录音首拍按 Web Audio 时钟估算，可在界面中手动调整。

## 复核命令

在项目根目录运行。使用 Node.js 22.20.0、本机 Chromium 与已安装的两个 ONNX 权重。

```powershell
npm.cmd --prefix flow-editor test
node flow-editor/test/browser-recording.mjs
node flow-editor/test/browser-transport.mjs
node flow-editor/test/browser-reference.mjs
npm.cmd --prefix flow-editor run test:voice-models -- ../private/flow-voice-check/f6-mix.wav
npm.cmd --prefix flow-editor run test:voice-models -- ../private/flow-voice-check/f6-mix.wav scnet
node .agent-stage/f11/bench.mjs '<柏拉图杀手.wav 的本机路径>' scnet 0 148
node .agent-stage/f11/bench.mjs '<柏拉图杀手.wav 的本机路径>' scnet-large 0 148
```

单测 29/29。受限进程中的 Chromium 调试连接在 `Page.enable` 超时。在可启动 Chromium 子进程的环境中顺序复跑录音监听、播放调度和原曲联动，三项均以退出码 0 完成。模拟麦克风保留 12 个起点。原曲和鼓点的四次起音在 Chromium 音频图内相差 0.04–0.10 ms。

重启用户使用的 4174 端口后，编辑器入口返回 HTTP 200。服务对未知模型请求返回 HTTP 400，确认已加载新版模型选择协议。
