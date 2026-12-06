# 独立验收记录

硬性验收项采用 [项目总纲](../AGENTS.md) §4–6 的 ID 和条件。L4 门槛待真实基线及用户确认。

| 阶段 | 契约 | 状态 | 提交与证据 |
|---|---|---|---|
| F0 | [F0](../tasks/F0.md) | ACCEPTED | `2f36c18`。6 项单测及 Chrome 四小节、增删、BPM 验证。 |
| F1 | [F1](../tasks/F1.md) | ACCEPTED | `3276715`。8 项单测及 16 小节、自由拖动、50 步历史、坏文件隔离和无损回读。 |
| F2 | [F2](../tasks/F2.md) | ACCEPTED | `6ab28a1`。10 项单测、5 分钟 Chrome 实时图 600/600 起音、Windows 回环 96/96。 |
| F3 | [F3](../tasks/F3.md) | PENDING_HUMAN_REVIEW | 同一实现通过从空白工程到重新导入试听的浏览器自动化，用户试听待完成。 |
| L0 | [L0](../tasks/L0.md) | PARTIAL | `e3ff784`、`4f3fec7`。50 道离线结构测试通过，唯一真实试跑返回 3 组、要求 1 组。L0-03 未完成。 |
| L1 | [L1](../tasks/L1.md) | PARTIAL | `49f5b0a`。可重复导入 20 首，20/20 有来源和许可，目标 50、1,000、5,000 待完成。 |
| L2 | [L2](../tasks/L2.md) | PARTIAL | `679018f`、`49f5b0a`。真实本地索引 20 首。L2-04 真实增强推理待传输许可和额度。 |
| L3、L4 | [L3–L4](../tasks/L3-L4.md) | BLOCKED / PENDING_HUMAN_REVIEW | `dc86164`。独立复跑 120 次开发集 Mock，完整匿名工作表。真实质量待人工评分。 |

详细命令、原始证据、失败记录及分支状态见 [Master 独立验收](../reports/master/REVIEW.md)。
