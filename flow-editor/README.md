# Flow Editor

要求 Node.js 22 或更新版本，以及支持 ES modules 的浏览器。进入本目录运行以下命令。

```powershell
npm start
```

四小节示例会自动打开，点按时间轴可添加或删除 Kick 与 Flow 事件。修改 BPM 后按 Enter 或移出输入框，时间轴下方的总时长会随之更新。[打开 Flow Editor](http://127.0.0.1:4174)

```powershell
npm test
npm run test:browser -- ../reports/flow/f0-timeline.png
```

浏览器测试使用 Chrome 或 Edge。若浏览器安装在自定义位置，用 `RAP_FLOW_BROWSER` 指定可执行文件路径。

工程以四分音符为一拍保存事件起点和长度，力度为 0–127。版本 1 的字段见 [JSON Schema](schema/project-v1.json)，跨事件的 ID、工程边界和音色由 [运行时校验器](src/project.mjs)检查。
