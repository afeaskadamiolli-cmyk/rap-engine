# Flow Editor

要求 Node.js 22 或更新版本，以及支持 ES modules 的浏览器。进入本目录运行以下命令。

```powershell
npm start
```

浏览器启动后显示四小节示例。[打开 Flow Editor](http://127.0.0.1:4174)

- 点击网格添加事件，拖动事件移动，拖动右缘调整时长。选择事件后可直接编辑起点、时长、力度、文字，或点击删除。
- 点击「吸附」可切换吸附。切换 1/8、1/16、1/32 和三连音网格会保留已有事件位置。工程支持 1–16 小节与 40–240 BPM。
- 每次编辑自动保存至当前浏览器。可撤销和重做最近 50 步。点击「导出 JSON」可保存工程文件，点击「导入 JSON」可打开文件。[编辑示例](examples/editing-demo.json)
- 点击「播放」试听 Kick 和 Hi-hat，设置起止拍并勾选「循环」可重复试听选区。暂停后点击「播放」可从暂停处继续，停止时指针回到选区起点。
- 在「试听音轨」单独调节音量、静音和音色。修改工程后，下一次播放使用更新后的事件与配置。Hi-hat 表达事件起点，事件时长用来记录 Flow。
- 在「人声转 Flow」选择本地录音。按当前工程 BPM 识别起点，必要时填写录音中第一拍所在的秒数。先查看逐拍的八分、三连音、十六分和休止，再点「替换 Flow 轨事件」。原有 Flow 可通过一次撤销恢复。取消「对齐识别的细分」可保留检测到的起点时序。
- 人声分析在浏览器内进行。录音支持浏览器可解码的音频，单个文件最长 3 分钟，最大 64 MiB。识别基于发声和重音的变化，适合节拍稳定、清晰的干声。实际说唱中的连读、弱音、噪声或伴奏可能导致漏检或误检，写入后可试听和手动修正。

```powershell
npm test
npm run test:browser -- ../reports/flow/f2-editor.png
npm run test:transport
npm run test:voice
npm run test:audio -- ../reports/flow
npm run test:audio -- ../reports/flow --long
```

浏览器测试使用 Chrome 或 Edge。若浏览器安装在自定义位置，用 `RAP_FLOW_BROWSER` 指定可执行文件路径。

音频测试分别输出 Chrome 实时音频图与离线渲染样本。五分钟测试记录实时起音数和音频图时序。实际设备测量另见项目独立验收记录。

工程以四分音符为一拍保存事件起点和长度，力度为 0–127。版本 1 的字段见 [JSON Schema](schema/project-v1.json)，跨事件的 ID、工程边界和音色由 [运行时校验器](src/project.mjs)检查。
