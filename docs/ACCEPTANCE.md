# 独立验收记录

硬性验收项采用 [项目总纲](../AGENTS.md) §4–6 的 ID 和条件。L4 门槛待真实基线及用户确认。

| 阶段 | 契约 | 状态 | 提交与证据 |
|---|---|---|---|
| F0 | [F0](../tasks/F0.md) | ACCEPTED | `2f36c18`。6 项单测及 Chrome 四小节、增删、BPM 验证。 |
| F1 | [F1](../tasks/F1.md) | ACCEPTED | `3276715`。8 项单测及 16 小节、自由拖动、50 步历史、坏文件隔离和无损回读。 |
| F2 | [F2](../tasks/F2.md) | ACCEPTED | `6ab28a1`。10 项单测、5 分钟 Chrome 实时图 600/600 起音、Windows 回环 96/96。 |
| F3 | [F3](../tasks/F3.md) | PENDING_HUMAN_REVIEW | 同一实现通过从空白工程到重新导入试听的浏览器自动化，用户试听待完成。 |
| F4 | [人声 Flow](../tasks/F4-VOICE-FLOW.md) | PENDING_HUMAN_REVIEW | `6ed2f10`，合并 `9a8ef45`。14 项单测、Chrome 文件导入及编辑往返通过。120 BPM 普通话合成语音检测 24/24 个起点。真人实录待核验。 |
| F5 | [网格与录音](../tasks/F5-RECORD-FLOW.md) | PENDING_HUMAN_REVIEW | `5bacb14`、`7554e07`，合并 `c0baf2e`。15 项单测和三项 Chromium 场景通过。模拟麦克风 12/12 个起点，合成「啪」在 120、180、210 BPM 共 30/30 个。真人麦克风待核验。 |
| F6 | [编曲交互与音频模型](../tasks/F6-STUDIO-FLOW.md) | PENDING_HUMAN_REVIEW | `91cff13`、`d8522a3`，合并 `cbc2294`。Chromium 验证框选、批量移动删除、播放定位、循环、敲击测 BPM 及整曲导入。降噪样本保留 12/12 起点，纯底噪 0 个误触发。SCNet 普通话混音 8/8 起点。实际歌曲与设备拾音待测试。 |
| F6 步进与波形 | [编曲交互与音频模型](../tasks/F6-STUDIO-FLOW.md) | PENDING_HUMAN_REVIEW | `734838c`，合并 `c6953a6`。增加每拍／每半拍 Kick 和 Flow 模板、原曲整曲分离预览、工程扩展和本机模型安装命令。 |
| F7 | [原曲对照与步进循环](../tasks/F7-REFERENCE-AUDIO.md) | PENDING_HUMAN_REVIEW | `143ce46`。F7-01 至 F7-05 自动化通过，实际歌曲与设备试听待复核。[独立验收](../reports/master/F7-REFERENCE-AUDIO.md) |
| F8 | [原曲时间基准与时间轴缩放](../tasks/F8-ALIGNMENT-ZOOM.md) | PENDING_HUMAN_REVIEW | `cb5f6ba`。F8-01 至 F8-05 自动化通过，实际歌曲首拍和设备试听待复核。[独立验收](../reports/master/F8-ALIGNMENT-ZOOM.md) |
| F9 | [时间轴响应与逐发声试听](../tasks/F9-FLOW-RESPONSIVENESS.md) | PENDING_HUMAN_REVIEW | `8ce5602`。F9-01 至 F9-03 自动化通过，真实歌曲与设备试听待复核。[独立验收](../reports/master/F9-FLOW-RESPONSIVENESS.md) |
| F10 | [真人唱段起点复核](../tasks/F10-REAL-SONG-ONSETS.md) | PENDING_HUMAN_REVIEW | 真人目标段从 18 个候选降到 10 个。原始 WAV 浏览器写入通过，按手排图校验相对时序和听感。[独立验收](../reports/master/F10-REAL-SONG-ONSETS.md) |
| F11 | [人声分离与录音监听](../tasks/F11-VOCAL-QUALITY-RECORDING.md) | PENDING_HUMAN_REVIEW | 双模型推理与模拟麦克风监听通过。实曲结果及设备待复核项见[独立验收](../reports/master/F11-VOCAL-QUALITY-RECORDING.md)。 |
| F12 | [录音波形与 Flow 对照](../tasks/F12-RECORDING-REFERENCE.md) | PENDING_HUMAN_REVIEW | 模拟麦克风的波形、首拍、试听与原曲切换通过，实体设备待复核。[独立验收](../reports/master/F12-RECORDING-REFERENCE.md) |
| L0 | [L0](../tasks/L0.md) | PARTIAL | `e3ff784`、`4f3fec7`。50 道离线结构测试通过，唯一真实试跑返回 3 组、要求 1 组。L0-03 未完成。 |
| L1 | [L1](../tasks/L1.md) | PARTIAL | `49f5b0a`。LRCLIB 试采 20 首，20/20 有来源和本地许可。网易云首批 0/50。2026-12-06 的 500 首批次为 BLOCKED（0/500），待授权接口或导出，以及粉丝数核验。详见[语料记录](CORPUS.md)。 |
| L1 网易云导入 | [阶段契约](../tasks/L1-NETEASE-IMPORT.md) | PARTIAL | `af60b5c`。28 项测试通过。独立演练中 1,002 条自编记录去重后保留 501 首，重跑新增 0 首。L1-N01 至 N03 的本地流程通过，L1-N04 实际网易云正文为 0 首。 |
| L2 | [L2](../tasks/L2.md) | PARTIAL | `679018f`、`49f5b0a`。原 LRCLIB 索引 20 首。真实本地推理已在网易云库上验证。 |
| L2 网易云 RAG | [本地语料](../tasks/L2-NETEASE-RAG.md) | ACCEPTED | `c138586`、`3a105e8`，合并 `7936035`。34 项测试、1,402 首真实索引、三种检索、原子重建和本机真实模型生成均通过。 |
| L3、L4 | [L3–L4](../tasks/L3-L4.md) | BLOCKED / PENDING_HUMAN_REVIEW | `dc86164`。独立复跑 120 次开发集 Mock，完整匿名工作表。真实质量待人工评分。 |

详细命令、原始证据、失败记录及分支状态见 [Master 独立验收](../reports/master/REVIEW.md)。
