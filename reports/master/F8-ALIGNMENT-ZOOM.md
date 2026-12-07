# F8 原曲时间基准与时间轴缩放验收

实现提交 cb5f6ba4c4f879a7bf671f3c4d4796e13088d6ef，分析状态作用域修复为 e0c49d9，使用 Node.js 22.20.0 和 Chromium 158 从这两个提交解出的 Flow Editor 验收。

| 验收 ID | 结果 | 证据 |
|---|---|---|
| F8-01 | PASS | 单次导入 3 秒双声道 WAV。点击「从当前原曲分析 Flow」后，浏览器请求使用同一编辑后波形，状态显示当前原曲中的第一声位置。无需第二次文件导入。 |
| F8-02 | PASS | `reference-audio.test.mjs` 用 120 BPM 重复起音核对首拍建议为 0.25 秒。没有稳定起音时界面要求手动填写，BPM 范围无效时给出错误。 |
| F8-03 | PASS | `browser-reference.mjs` 核对原曲与 Kick／Flow 的四次起音差为 0.104、0.042、0.104、0.042 ms，并验证暂停、继续、标尺定位、静音和恢复。 |
| F8-04 | PASS | `browser-zoom.mjs` 在 32 小节工程中用 Shift 滚轮把宽度从 6,776 增至 7,575 像素，显示 112%，再用 Ctrl 滚轮恢复 100%，重置按钮通过。 |
| F8-05 | PASS | 独立副本单测 24/24，F7 原曲和步进浏览器测试通过，既有编辑、实时播放和人声导入测试通过。 |

## 复现命令

```powershell
npm test
node test/browser-reference.mjs
node test/browser-zoom.mjs
node test/browser-pattern.mjs
npm run test:browser
npm run test:transport
npm run test:voice
```

## 限制

- 首拍建议依赖用户设置的 BPM 和可检测的重复起音。变速、复杂拍号、弱鼓点和长前奏可能需要用户手动微调。
- 原曲 PCM 仍只保存在当前页面内。刷新页面或重新打开工程后需要重新导入原曲。
- 浏览器内部音频图证明了调度和相对时间。用户的真实歌曲、耳机或扬声器听感待人工复核。
