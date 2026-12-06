# RapEngine 开发进度

| 阶段 | 负责人 | 状态 | 下一步 |
|---|---|---|---|
| F0–F2 | Flow Agent、Master | ACCEPTED | 已合入 main。单测、Chrome 交互、五分钟实时循环和 Windows 回环通过 |
| F3 | Master、Human Owner | PENDING_HUMAN_REVIEW | 完整场景自动化通过，等用户实际试听 |
| L0 | Lyrics Agent、Master | PARTIAL | 50 题框架通过。FoxCoding 已试跑 1 次，候选数组长度错误，修订提示后待再次授权验证 |
| L1 | Lyrics Agent、Master | PARTIAL | 20 首已导入并可增量索引，下一门禁 50 首 |
| L2 | Lyrics Agent、Master | PARTIAL | 真实本地索引与离线端到端流程通过。真实增强推理等待模型额度和传输许可 |
| L3 | Master、Lyrics Agent | BLOCKED | 对照工具通过，真实对照等待额度。远程增强依赖传输许可 |
| L4 | Human Owner | PENDING_HUMAN_REVIEW | 用户将亲自评分，真实对照与门槛校准待完成 |

阶段提交及复核证据见 [验收记录](ACCEPTANCE.md)。
