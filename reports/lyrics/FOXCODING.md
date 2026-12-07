# FoxCoding Responses 接入记录

- Agent / Iteration — Lyrics · 01
- Status — SUBMITTED（本地 HTTP 协议复核）。外部端点的实测由 Master 执行。
- Worktree — 独立暂存目录 `.agent-stage/lyrics-fox`。Master 同步工作树后记录提交。
- 入口 — [Lyrics Engine 运行说明](../../lyrics-engine/README.md)。

使用 Python 3.12 标准库，支持 Responses JSON 和 SSE。为 FoxCoding 选择 `gpt-6.2-sol`、`https://api.foxcoding.ai/v1`、`high` 和 `FOXCODING_API_KEY`。Chat Completions 保持默认的 temperature 0.7 和 max_tokens 2400。Responses 仅在命令行传入时发送采样温度、最大输出 token 数。凭据来自环境变量，HTTP 错误的原始诊断记录会屏蔽服务回显的凭据。

| 检查 | 实测 | 证据 |
|---|---|---|
| 非流式请求 | 本地服务收到 /v1/responses、模型、推理强度、instructions、input、Bearer 及 store false | [HTTP 测试](../../lyrics-engine/tests/test_http_provider.py) |
| 流式请求 | 收到 stream true，SSE 终态保留原始响应和 usage，兼容末帧仅带计量时的 delta 拼接 | [原始测试](foxcoding-http-tests.txt) |
| 异常保留 | 429 回显凭据被屏蔽，响应诊断可复核，缺终止事件记为 provider_error | [原始测试](foxcoding-http-tests.txt) |
| 聊天协议兼容 | 本地 /v1/chat/completions 仍收到相同消息和默认参数 | [原始测试](foxcoding-http-tests.txt) |
| 外部实测 | 当前记录的真实 API 调用为 0 次，外部推理费用为 0 | 待 Master 复核 |

从项目根目录复现。

~~~powershell
Push-Location lyrics-engine
python -B -X utf8 -m unittest discover -s tests -v
Pop-Location
~~~
