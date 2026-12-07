# F7 原曲对照与步进循环验收

实现提交 `143ce46ad3400b8741484b893ee3f29255ce5c66`，位于 `main`。按 [F7 契约](../../tasks/F7-REFERENCE-AUDIO.md) 从该提交单独解出 Flow Editor，在 Windows、Node.js 22.20.0、Chromium 158 复跑单测和两条 F7 浏览器测试。真实 SCNet 和 RNNoise 回归使用工作目录中的既有模型和合成样本。

| 验收 ID | 结果 | 复核证据 |
|---|---|---|
| F7-01 | PASS | 浏览器导入 3 秒双声道 WAV 后检查波形上的采样像素，确认分离请求尚未发出。 |
| F7-02 | PASS | 原曲、Kick 和 Flow 在 1 秒选区内循环。分别从浏览器混音缓冲区识别四次原曲和鼓点起音，鼓点相对时差为 0.104、0.042、0.104、0.042 ms。验证暂停、继续、标尺跳转、停止、静音和实时恢复音量。 |
| F7-03 | PASS | 浏览器删段后从 3 秒降至 2.5 秒，撤销恢复为 3 秒。鼠标拖选后裁剪为 79,380 帧。核对分离接口收到的双声道 PCM 长度和两处保留的起音。单测还核对了跨删段接缝的采样、首拍映射和原始缓冲区。 |
| F7-04 | PASS | 每拍和每半拍单测通过。浏览器应用自定义九格循环，4、6、7 小节分别有 36、54、63 个事件，保留原事件和手调力度 59。撤销、重做、重载和停止续填通过。 |
| F7-05 | PASS | 独立副本单测 23/23。浏览器编辑、播放定位、干声导入和模拟麦克风通过。实时鼓点测试 8/8，无重复或漏触发。实际 SCNet 分离在 10 秒合成混音上识别 8/8 个起音。 |
| 用户设备与实际歌曲 | PENDING_HUMAN_REVIEW | F7 混音测量取自 Chromium 实时音频图。实际扬声器、耳机及用户歌曲尚待试听。 |

## 复现

在 `flow-editor` 中运行以下命令。分离回归使用项目本机的已有模型与测试 WAV。

```powershell
npm test
node test/browser-reference.mjs
node test/browser-pattern.mjs
npm run test:browser
npm run test:transport
npm run test:voice
npm run test:audio
node test/browser-recording.mjs
npm run test:voice-models -- ../private/flow-voice-check/f6-mix.wav
```

独立复核的 F7 浏览器输出

```json
{"graphChannelOnsets":4,"drumMinusReferenceMilliseconds":[0.10416666666666667,0.041666666666666664,0.10416666666666667,0.041666666666666664],"loop":true,"pauseResumeStop":true,"seek":true,"muteDuringPlayback":true,"waveDrag":true,"crop":true,"deleteUndo":true,"conversionFrames":79380}
{"custom":[0,2,3,4,6,8,10,12,14],"eventsAtFourBars":36,"eventsAtSixBars":54,"eventsAtSevenBars":63,"preservedEarlierEvents":true,"adjustedVelocity":59,"undo":true,"reloaded":true,"stoppedExtension":true}
```

## 返工与限制

- Windows 沙箱中的 Chromium GPU 子进程无法启动。浏览器测试在本机授权环境运行。首次波形拖选回归的浏览器视口位置不稳定，测试改为显式滚动至控件，并验证鼠标命中波形后复跑通过。
- Flow Agent 在当前工作区的隔离目录提交步进变更，原 Flow 工作树受写入限制。Master 核对文件后集成，另从提交解出干净副本验收。
- 原曲波形、首拍和音频编辑随当前页面保留，重新打开工程需要重新导入原曲。步进循环随工程 JSON 保存。原曲按原速播放，BPM 与首拍由用户设置。
- 本轮外部费用为 0。
