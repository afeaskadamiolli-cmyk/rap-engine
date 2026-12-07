# F12 录音波形与 Flow 对照

基线提交为 `95faece`。使用本机 Node.js 22.20.0 和 Chromium 模拟麦克风复核，外部费用为 0。

| ID | 状态 | 实测 |
|---|---|---|
| F12-01 | PASS | 停止录音后自动选中「本次录音」，Canvas 波形出现有效像素。写入 12 个 Flow 事件后，录音、首个 Kick 和首个 Hi-hat 使用同一 Web Audio 启动时刻。录音从识别所得的 0.6975 秒处进入。 |
| F12-02 | PASS | 模拟录音在 120 BPM 下，进度标从录音首拍向后移动 0.5 秒时，时间轴定位到相对第 1 拍。上下首拍修改双向同步。开启录音监听时，上方对照与下方预览均使用估算的 0.08 秒首拍。 |
| F12-03 | PASS | 切回原曲保留了 2 秒的裁剪结果、0.25 秒的原曲首拍和音频编辑撤销。移除录音会恢复可用的原曲对照。新建空白工程会清除对照。 |

录音声源使用未经降噪的解码数据。识别继续使用本机降噪后的音频。对照音频、Kick 和 Flow 共用现有试听调度器。录音和原曲保留在当前页面。

```powershell
npm.cmd --prefix flow-editor test
node flow-editor/test/browser-recording.mjs
node flow-editor/test/browser-reference.mjs
node flow-editor/test/browser-voice.mjs
```

29 项单测及 3 项 Chromium 回归通过。原曲与鼓点的四次相对起音差为 0.04–0.10 ms，测量点为 Chromium 音频图。真实麦克风和耳机的延迟与听感待人工复核。

初次回归暴露了旧移除文案的断言和测试选择器语法错误。其后发现录音自动扩展工程时，测试需要先调整 BPM，再把工程缩回单小节来验证 Kick 循环。修正后完整复跑通过。
