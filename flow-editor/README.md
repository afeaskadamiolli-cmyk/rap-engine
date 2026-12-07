# Flow Editor

要求 Node.js 22 或更新版本，以及支持 ES modules 的浏览器。进入本目录运行以下命令。

```powershell
npm ci
npm run setup:voice-model
npm start
```

浏览器启动后显示四小节示例。[打开 Flow Editor](http://127.0.0.1:4174)

- 左键点击空网格添加事件。右键单击删除，右键拖动框选。左键拖动选中的一组事件可一起移动，按 Delete 或点击「删除选中」批量删除。单个事件可拖右缘改变时长。
- 点击「吸附」可切换吸附。切换 1/8、1/16、1/32 和三连音网格会保留已有事件位置。工程支持 1–600 小节与 40–240 BPM。在「敲击测 BPM」面板按空格，确认后应用测得的速度。
- 每次编辑自动保存至当前浏览器。可撤销和重做最近 50 步。点击「导出 JSON」可保存工程文件，点击「导入 JSON」可打开文件。[编辑示例](examples/editing-demo.json)
- 点击或拖动时间标尺定位，播放中松开鼠标即从新位置继续。设置起止拍并勾选「循环」可重复试听选区。
- 原曲波形上方的进度条和波形内的白色播放线都可拖动。它们和轨道标尺同步，定位时会计入原曲首拍偏移。
- 在「试听音轨」单独调节音量、静音和音色。修改工程后，下一次播放使用更新后的事件与配置。Hi-hat 表达事件起点，事件时长用来记录 Flow。
- 在「人声转 Flow」选择本地录音。按当前工程 BPM 识别起点，必要时填写录音中第一拍所在的秒数。先查看逐拍的八分、三连音、十六分和休止，再点「替换 Flow 轨事件」。原有 Flow 可通过一次撤销恢复。取消「对齐识别的细分」可保留检测到的起点时序。
- 佩戴耳机后点击「开始录音」。默认按工程 BPM 播放鼓点节拍器，可切换为「循环 Kick 轨」或关闭监听。Kick 轨静音或没有可播放事件时改用节拍器。可以在录音时调整监听音量。点击「停止并识别」会立即结束监听，录音只从麦克风收音。开启监听时按监听首拍估算对齐，关闭时按录音第一声对齐。首拍位置可手动调整。可先试听原录音，确认后再生成轨道事件。
- 麦克风录音先用 RNNoise 降噪，再按局部噪声水平筛选起音。录音和干声文件最长 3 分钟，文件最大 64 MiB。
- 在「原曲对照」导入带伴奏的歌曲，先设好 BPM 和「原曲中的第一拍」。可以点「辅助找首拍」得到重复节奏的建议位置，再试听和手动微调。点时间轴的「播放」即可同时听原曲、Kick 和 Flow。播放、暂停、停止、标尺定位和选区循环使用同一时钟。原曲可单独调音量和静音，保持原速播放。工程按音频长度扩展，最多 600 小节。歌曲最长 10 分钟，文件最大 64 MiB。
- 拖动原曲波形或输入秒数选区。「保留选区」裁掉选区以外的音频，「删除选区」会把两侧音频合拢。修改可用「撤销音频编辑」复原，源文件保留。原曲和裁剪后的片段只保留在当前页面，刷新或重新打开工程后须重新导入。
- 在「原曲对照」选择分离模型。默认使用「高质量 · SCNet-large」，整曲在 CPU 上可能需要数分钟。「快速 · SCNet」使用已有的小模型。点击「从当前原曲分析 Flow」，在「人声转 Flow」单独试听分轨、预览并应用结果。不同歌曲和段落的伴奏残留会不同。
- 整曲转 Flow 根据人声能量和频谱变化检测连读、弱辅音和密集音节。预览显示每拍检测到的发声数，可跳到指定小节查看。默认保留检测时间，每个写入的起点触发一次 Hi-hat。勾选「对齐识别的细分」可将符合网格的起点吸附。
- 从当前原曲分析 Flow 会继续使用同一段已导入和已编辑的音频，不需要再次导入或手动裁切。检测到的人声起点保留它在原曲中的秒位，原曲第一拍和 Flow 的事件使用同一时间基准。状态信息会显示第一声在当前原曲中的位置。
- 时间轴默认显示 100%。在时间轴上按住 Shift 或 Ctrl 滚动鼠标滚轮可以围绕鼠标位置放大或缩小，范围为 50%–400%，点「重置视图」恢复 100%。
- 在「步进循环」选择 Kick、Flow 或 Snare，点「每拍」、「每半拍」，也可直接切换单小节的 16 个格子。点「应用循环」后，新增小节只在新小节续填。手调事件和已有小节的留白会保留。「停止续填」会保留已有事件。循环配置随 JSON 保存，分离后手动替换 Flow 事件时会停用 Flow 轨上的循环。

录音和歌曲的 PCM 仅在浏览器与本机回环服务之间传输，处理过程使用内存。模型安装下载并校验 SHA-256，默认保存在项目的 `private/flow-models`。安装快速模型可运行 `npm run setup:voice-model -- scnet`。已有离线权重时可执行 `npm run setup:voice-model -- scnet-large <权重路径>`。SCNet 原作者确认源码和权重使用 MIT 许可。RNNoise 使用 BSD-3-Clause。[SCNet 权重说明](https://github.com/starrytong/SCNet/issues/35) · [SCNet-large ONNX 模型](https://huggingface.co/audiojs/scnet-large) · [RNNoise 源码](https://github.com/xiph/rnnoise)

```powershell
npm test
npm run test:browser -- ../reports/flow/f2-editor.png
npm run test:transport
node test/browser-reference.mjs
node test/browser-pattern.mjs
node test/browser-zoom.mjs
npm run test:voice
node test/browser-recording.mjs
npm run test:voice-models -- ../private/flow-voice-check/f6-mix.wav
npm run test:audio -- ../reports/flow
npm run test:audio -- ../reports/flow --long
```

浏览器测试使用 Chrome 或 Edge。若浏览器安装在自定义位置，用 `RAP_FLOW_BROWSER` 指定可执行文件路径。

音频测试分别输出 Chrome 实时音频图与离线渲染样本。五分钟测试记录实时起音数和音频图时序。实际设备测量另见项目独立验收记录。

工程以四分音符为一拍保存事件起点和长度，力度为 0–127。版本 1 的字段见 [JSON Schema](schema/project-v1.json)，跨事件的 ID、工程边界和音色由 [运行时校验器](src/project.mjs)检查。
