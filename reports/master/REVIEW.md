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

M-01–M-09 的组织、任务契约、复核、失败返工、隔离、提交、成本记录和双入口均已建立。M-06 的真实质量证据仍待真实对照。M-10 记录 Flow 试听和 Lyrics 盲测待用户核验。详细门禁和当前状态见 [验收表](../../docs/ACCEPTANCE.md)。
