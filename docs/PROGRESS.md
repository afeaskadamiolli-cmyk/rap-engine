# RapEngine 开发进度

| 阶段 | 负责人 | 状态 | 下一步 |
|---|---|---|---|
| F0–F2 | Flow Agent、Master | ACCEPTED | 已合入 main。单测、Chrome 交互、五分钟实时循环和 Windows 回环通过 |
| F3 | Master、Human Owner | PENDING_HUMAN_REVIEW | 完整场景自动化通过，等用户实际试听 |
| F4 | Flow Agent、Master | PENDING_HUMAN_REVIEW | 人声节奏预览和写入已合入 `main`。合成普通话及 Chrome 验证通过，待使用用户实录核验识别效果 |
| F5 | Flow Agent、Master | PENDING_HUMAN_REVIEW | 左键放置、右键删除、网格拖动和浏览器麦克风录音已合入 `main`。待用户用本机麦克风试录 |
| F6 | Flow Agent、Master | PENDING_HUMAN_REVIEW | 右键框选、批量编辑、拖动播放指针和空格测 BPM 已合入 `main`。RNNoise 降噪和 SCNet 整曲分离已在本机跑通，待核验用户实际歌曲与录音 |
| F7 | Flow Agent、Master | PENDING_HUMAN_REVIEW | `143ce46` 已实现原曲波形、裁剪删段、与 Kick／Flow 同时试听、步进循环续填。独立浏览器测试通过，实际歌曲待试听。[F7 验收](../reports/master/F7-REFERENCE-AUDIO.md) |
| F8 | Master | PENDING_HUMAN_REVIEW | `cb5f6ba` 已增加单源原曲分析提示、辅助找首拍和 Ctrl/Shift 滚轮时间轴缩放。自动化测试通过，等待实际歌曲试听。[F8 验收](../reports/master/F8-ALIGNMENT-ZOOM.md) |
| F9 | Flow Agent、Master | PENDING_HUMAN_REVIEW | `8ce5602` 已实现后台音频分析、密集人声起点检测、逐拍计数和原曲播放进度联动。[F9 验收](../reports/master/F9-FLOW-RESPONSIVENESS.md) |
| F10 | Flow Agent、Master | PENDING_HUMAN_REVIEW | 已用用户提供的混音复现并修正一句中的重复触发和弱起点漏检，实际听感待核验。[F10 验收](../reports/master/F10-REAL-SONG-ONSETS.md) |
| F11 | Flow Agent、Master | PENDING_HUMAN_REVIEW | 已接入 SCNet-large 并加入录音节拍器和 Kick 循环监听。目标歌曲各段残留有升有降，真实耳机与全曲识别待复核。[F11 验收](../reports/master/F11-VOCAL-QUALITY-RECORDING.md) |
| F12 | Master | PENDING_HUMAN_REVIEW | 录音自动显示在对照区，与 Kick 和 Flow 共用试听时钟。浏览器自动化通过，真实麦克风与耳机待试听。[F12 验收](../reports/master/F12-RECORDING-REFERENCE.md) |
| L0 | Lyrics Agent、Master | PARTIAL | 50 题框架通过。FoxCoding 已试跑 1 次，候选数组长度错误，修订提示后待再次授权验证 |
| L1 | Lyrics Agent、Master | PARTIAL | 八位指定艺人的网易云目录已完整遍历，1,611 个录音 ID 导出 1,402 首去重歌词文件，另有 20 首作品无正文。LRCLIB 20 首已导入并索引。见[语料记录](CORPUS.md) |
| L2 | Lyrics Agent、Master | PARTIAL | 1,402 首网易云歌词已构建本地 RAG 索引并合入 `main`。本地 Qwen3 已通过带真实检索的候选与八行生成试跑，审美效果待盲测 |
| L3 | Master、Lyrics Agent | BLOCKED | 对照工具通过，真实对照等待额度。远程增强依赖传输许可 |
| L4 | Human Owner | PENDING_HUMAN_REVIEW | 用户将亲自评分，真实对照与门槛校准待完成 |

阶段提交及复核证据见 [验收记录](ACCEPTANCE.md)。
