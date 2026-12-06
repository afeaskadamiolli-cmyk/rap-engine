# Lyrics Engine

使用 Python 3.12 与标准库。在 RapEngine 根目录运行。

~~~powershell
python -B lyrics-engine/lyrics.py --help
python -B lyrics-engine/lyrics.py generate fill --context '最后一趟车到了，我〔空〕。' --theme '夜班' --attitude '嘴硬'
python -B lyrics-engine/lyrics.py generate verse --context '收起扳手时街口终于安静了' --lines 8 --candidates 2
python -B lyrics-engine/lyrics.py evaluate --split all --output private/lyrics-eval-smoke
~~~

`generate` 支持 `rhyme` 韵脚词组、`ideas` 创意联想、`fill` 局部填词、`continue` 续写、`verse` 8–16 行歌词实验。多行输入用 `--context-file` 指向 UTF-8 文本。韵脚、态度、音节、句数和补充要求见 `generate --help`。默认 Provider 返回可识别的接口占位文本，适合离线自测。

真实模型接入选用 `--provider chat-completions`，传入 `--endpoint` 的完整请求地址、`--model` 和可选的 `--key-env` 凭据环境变量名。生成参数通过 `--temperature`、`--max-tokens` 和 `--timeout` 配置。约定为 Chat Completions 非流式 JSON 协议，返回的 `choices[0].message.content` 承载候选 JSON。接入远程端点会传送 Prompt，在确认推理服务可用范围后选择该 Provider。

## 评估

`evaluate` 默认运行开发集，`--split blind` 用于最终盲测。两份用例分别存放于 `benchmarks/development.jsonl` 和 `benchmarks/blind.jsonl`。将输出写到新的目录。每题原始 Prompt、响应、实际模型名、参数、耗时、用量、费用（服务返回时）和结构验证结果保存在 `*.results.jsonl`。异常响应也会记录。人工表 `*.review.md` 隐藏 Provider 和模型字段，并用 `--seed` 确定顺序。真实数据和真实模型输出使用 Git 忽略的 `private/`。

## 语料导入演练

~~~powershell
python -B lyrics-engine/lyrics.py collect --input lyrics-engine/examples/corpus-input.jsonl --policy lyrics-engine/examples/corpus-policy.json --db private/lyrics-fixture.sqlite --report private/lyrics-collect-1.jsonl
python -B lyrics-engine/lyrics.py collect --input lyrics-engine/examples/corpus-input.jsonl --policy lyrics-engine/examples/corpus-policy.json --db private/lyrics-fixture.sqlite --report private/lyrics-collect-2.jsonl
~~~

授权文件列出批准歌手、HTTPS 来源域、证据、数据类型及具体用途。每行授权与授权文件取交集。支持的用途值为 `store`、`local_retrieval`、`external_excerpt`、`training`，其中 `store` 是写入正文的前置。数据类型 `synthetic` 单独计数。当前适配器读取本地 JSONL。示例覆盖重复作品、版本冲突、现场版、授权隔离、范围过滤和数据错误。每次运行选择独立报告路径，数据库可复用。实际来源进展见 [来源调查](../reports/lyrics/SOURCES.md)。

## 自动测试

~~~powershell
Push-Location lyrics-engine
python -B -X utf8 -m unittest discover -s tests -v
Pop-Location
~~~
