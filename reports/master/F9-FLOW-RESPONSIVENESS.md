# F9 时间轴响应与逐发声试听验收

实现提交 `8ce560299037cb34fbe8720fb930d31ac5dd6e69`，位于 `main`。在 Windows、Node.js 22.20.0 和 Chromium 158 执行 [F9 契约](../../tasks/F9-FLOW-RESPONSIVENESS.md) 的独立复核。

| ID | 结果 | 实测 |
|---|---|---|
| F9-01 | PASS | 从提交解出的独立副本通过 28 项单测。128 小节工程以 Shift＋滚轮从 26,744 px 放大到 29,939 px，再用 Ctrl＋滚轮恢复。两次缩放都复用原有网格和标尺节点。原曲波形、首拍搜索和人声起点计算使用浏览器 Worker。编辑、播放、录音和干声导入回归通过。 |
| F9-02 | PASS | 三组带起点标注的合成连读音频分别检出 9/9、8/8、12/12，旧版分别为 3/9、2/8、5/12。新版无额外触发，持续元音触发一次，低残余噪声零触发。用本机 SCNet 分离 10 秒混音，逐拍预览、写入和播放调度分别得到 8、8 和 8 个起点，最大起点误差 5.96 ms。 |
| F9-03 | PASS | 独立副本中，设原曲首拍为 0.25 秒，拖波形白线到 0.75 秒，两条进度标分别显示原曲约 0.75 秒和相对首拍的 1 拍（120 BPM）。播放中从上方进度条跳至原曲 1 秒，音频从对应偏移继续。选区循环、删段、裁剪和撤销通过。 |
| 用户歌曲 | PENDING_HUMAN_REVIEW | 真人连读、叠唱、起音很弱或被分离模型削弱的片段需要人工逐音节复核。间隔接近 30 ms 的起点可能合并。用户设备上的流畅度和试听效果待复核。 |

在 `flow-editor/` 中执行。

```powershell
npm test
node test/browser-zoom.mjs
node test/browser-reference.mjs
npm run test:browser
npm run test:transport
npm run test:voice
node test/browser-recording.mjs
npm run test:voice-models -- ../private/flow-voice-check/f6-mix.wav
```

```json
{"bars":128,"before":26744,"enlarged":29939,"zoomWithShift":"112%","zoomWithCtrl":"100%","reset":true,"reusedGridNodes":true}
{"expectedHits":8,"matchedHits":8,"previewHits":8,"scheduledHiHats":8,"maxOnsetErrorMs":5.963718820861441}
```

测试最初以 75 ms 音色长度查找 Hi-hat，预置工程使用的是 44 ms 的短促音色。修正测试的识别条件后复跑通过。Flow Agent 编写检测器与合成对照，Master 集成并从提交解出的副本独立复核。外部费用为 0。
