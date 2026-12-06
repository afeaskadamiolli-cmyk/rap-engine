# LRCLIB 采集适配器记录

- Agent / Iteration — Lyrics · 01
- Status — SUBMITTED（适配器和仿真）。真实首批作品通过 Master 核验的逐首清单采集。
- Worktree — `.agent-stage/lyrics-source`。Master 同步工作树后记录提交。
- 入口 — `collect-lrclib`。清单字段为 `id`、`artist`、`title` 和 `release_year`。

官方 API 提供按 ID 获取歌词的路径，官方客户端支持本地离线歌词库。本实现依据使用者确认的授权用途检查歌手范围。每首先检查清单和授权，再验证返回的 ID、歌手与歌名。歌词采用普通文本，缺少普通文本时清洗同步歌词的时间戳。 [LRCLIB API 文档](https://lrclib.net/docs.txt) · [官方客户端 LRCGET](https://github.com/tranxuanthang/lrcget)

| 检查 | 实测 | 证据 |
|---|---|---|
| 清单、歌手白名单和逐首身份 | 模拟无授权、标题冲突和范围外年份，逐项记录，最终两条模拟作品入库 | [原始测试](lrclib-tests.txt) |
| 限速和错误处理 | 模拟收到 429 后等 4 秒再重试，等待超出上限时推迟本轮其余请求 | [HTTP 仿真测试](../../lyrics-engine/tests/test_lrclib.py) |
| 增量与权限 | 第二次跳过 3 条已导入或重复记录，仅重新核查 1 条失败身份。SQLite 逐条提交。写入用途仅本地存储和检索 | [入库仿真测试](../../lyrics-engine/tests/test_lrclib.py) |
| 候选数契约 | 所有生成和对照共用的 Prompt 明确要求 candidates 数组恰含指定数量。响应验证逻辑继续检查项数 | [约束测试](../../lyrics-engine/tests/test_lrclib.py) |
| 真实数据 | 仿真数据作为单元测试证据。真实收录和覆盖率由 Master 独立核验 | [运行说明](../../lyrics-engine/README.md) |

从项目根目录复现。

~~~powershell
Push-Location lyrics-engine
python -B -X utf8 -m unittest discover -s tests -v
Pop-Location
~~~

27 项测试通过。该适配器的自测没有调用模型或请求真实歌词。
