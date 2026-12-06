# Flow Editor

要求 Node.js 22 或更新版本，以及支持 ES modules 的浏览器。进入本目录运行以下命令。

```powershell
npm start
```

浏览器启动后显示四小节示例。[打开 Flow Editor](http://127.0.0.1:4174)

- 点击网格添加事件，拖动事件移动，拖动右缘调整时长。选择事件后可直接编辑起点、时长、力度、文字，或点击删除。
- 点击「吸附」可切换吸附。切换 1/8、1/16、1/32 和三连音网格会保留已有事件位置。工程支持 1–16 小节与 40–240 BPM。
- 每次编辑自动保存至当前浏览器。可撤销和重做最近 50 步。点击「导出 JSON」可保存工程文件，点击「导入 JSON」可打开文件。[编辑示例](examples/editing-demo.json)

```powershell
npm test
npm run test:browser -- ../reports/flow/f1-editor.png
```

浏览器测试使用 Chrome 或 Edge。若浏览器安装在自定义位置，用 `RAP_FLOW_BROWSER` 指定可执行文件路径。

工程以四分音符为一拍保存事件起点和长度，力度为 0–127。版本 1 的字段见 [JSON Schema](schema/project-v1.json)，跨事件的 ID、工程边界和音色由 [运行时校验器](src/project.mjs)检查。
