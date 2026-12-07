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

## FoxCoding Responses

在当前终端可读取 `FOXCODING_API_KEY` 后，从仓库根目录发起生成。模型、基础 URL、推理强度及 Responses 流通过独立参数指定。

~~~powershell
python -B lyrics-engine/lyrics.py generate ideas --context '夜班结束前门口还亮着一盏灯' --theme '交班' --candidates 1 --provider responses --base-url https://api.foxcoding.ai/v1 --model gpt-6.2-sol --reasoning-effort high --key-env FOXCODING_API_KEY --responses-stream --timeout 120
~~~

`--base-url` 追加 `/responses`。完整 URL 可使用 `--endpoint`。`--responses-stream` 请求 SSE，省略它请求非流式 JSON。Responses 的 `--max-tokens` 映射到 `max_output_tokens`，省略时由服务决定。`evaluate` 和 `compare` 接受同样的 Provider 参数。

本地素材获准用于本地检索时，可通过 `search` 查看特征。调用 FoxCoding 传输特征需在语料记录及授权规则均具备 `external_features` 使用许可。

## 评估

`evaluate` 默认运行开发集，`--split blind` 用于最终盲测。两份用例分别存放于 `benchmarks/development.jsonl` 和 `benchmarks/blind.jsonl`。将输出写到新的目录。每题原始 Prompt、响应、实际模型名、参数、耗时、用量、费用（服务返回时）和结构验证结果保存在 `*.results.jsonl`。异常响应也会记录。人工表 `*.review.md` 隐藏 Provider 和模型字段，并用 `--seed` 确定顺序。真实数据和真实模型输出使用 Git 忽略的 `private/`。

## 语料导入演练

~~~powershell
python -B lyrics-engine/lyrics.py collect --input lyrics-engine/examples/corpus-input.jsonl --policy lyrics-engine/examples/corpus-policy.json --db private/lyrics-fixture.sqlite --report private/lyrics-collect-1.jsonl
python -B lyrics-engine/lyrics.py collect --input lyrics-engine/examples/corpus-input.jsonl --policy lyrics-engine/examples/corpus-policy.json --db private/lyrics-fixture.sqlite --report private/lyrics-collect-2.jsonl
~~~

授权文件列出批准歌手、HTTPS 来源域、证据、数据类型及具体用途。每行授权与授权文件取交集。支持的用途值为 `store`、`local_retrieval`、`external_features`、`external_excerpt`、`training`，其中 `store` 是写入正文的前置。数据类型 `synthetic` 单独计数。当前适配器读取本地 JSONL。示例覆盖重复作品、版本冲突、现场版、授权隔离、范围过滤和数据错误。每次运行选择独立报告路径，数据库可复用。实际来源进展见 [来源调查](../reports/lyrics/SOURCES.md)。

## 从 LRCLIB 导入

准备一份已核验的 UTF-8 JSONL 清单，每行包含整数 `id`、`artist`、`title` 和整数 `release_year`。条目标题与歌手使用该 LRCLIB 记录中的写法。授权文件对实际获准的歌手配置来源域 `https://lrclib.net`、权利证据、类型 `real` 及用途 `["store","local_retrieval"]`。

~~~powershell
python -B lyrics-engine/lyrics.py collect-lrclib --manifest private/lrclib-manifest.jsonl --policy private/lrclib-policy.json --db private/corpus.sqlite --report private/lrclib-collect-1.jsonl
python -B lyrics-engine/lyrics.py index --db private/corpus.sqlite
~~~

程序在发请求前查授权、发行年份和本地去重结果。每次运行使用新的报告路径，可复用同一数据库已有作品。请求默认间隔 1 秒，最多尝试 3 次。收到 `Retry-After` 时按其退避。超出等待上限的条目标为延期，下次运行可继续。API 正文只保存在已授权的本地数据库内。 [LRCLIB API 文档](https://lrclib.net/docs.txt)

## 导入已获授权的网易云歌词文件

把授权导出的原文 `.lrc` 或 UTF-8 `.txt`、作品清单、艺人清单和已有格式的授权文件放在本地 `private/` 下。

- 艺人清单是 JSON 数组。每项包含整数 `artist_id`、`artist`、整数 `followers`、实际核验日期 `observed_on`（YYYY-MM-DD）和 HTTPS `evidence`。粉丝数须严格大于 300,000，由清单制作者核验。
- 作品清单是 JSONL。每行包含 `song_id`、`artist_id`、`title`、整数 `release_year`、`is_chinese_rap`、`rights_status`、相对清单目录的 `lyric_file`。使用 `version: "original"` 标记正式版，使用 `version: "alternate"` 标记已知另版。合作曲被多个艺人收录、异名或无明显版本标记时，给同一作品的每一行填写相同的 `canonical_song_id`，后续批次继续用同一个值。
- 授权文件使用 `https://music.163.com` 来源域、已有权利证据、`real` 类型与 `store`、`local_retrieval` 权限。作品行的 `rights_status` 须为 `authorized`。

~~~powershell
python -B lyrics-engine/lyrics.py import-netease --manifest private/netease/tracks.jsonl --artists private/netease/artists.json --policy private/netease/policy.json --db private/corpus.sqlite --report private/netease/import-1.jsonl
python -B lyrics-engine/lyrics.py index --db private/corpus.sqlite
~~~

同批优先清单标明的正式版，再按标准化曲名、发行年与单曲 ID 选择。只有另版有可用正文时可收录该版。后续批次保留已收录的版本。导入日志记录跳过的版本、缺文件、粉丝证据和授权检查结果。每次运行使用新的报告文件名。

## 八位指定艺人的网易云语料库

直接使用本地 `private/netease-eight/manifest.json` 与对应原文 LRC 文件。构建时按保留版核对录音分组、艺人 ID、来源和内容哈希，再建立检索索引。清单中缺失的发行年保留为空。本批语料的授权文件为 `private/netease-eight/rag-policy.json`，用途限非商用本地存储和检索。构建或校验中断时，上次构建的库仍可查询。

~~~powershell
python -B lyrics-engine/lyrics.py build-netease-corpus --manifest private/netease-eight/manifest.json --policy private/netease-eight/rag-policy.json --db private/netease-eight/rag.sqlite
python -B lyrics-engine/lyrics.py search --db private/netease-eight/rag.sqlite --mode keyword --query '兄弟'
python -B lyrics-engine/lyrics.py search --db private/netease-eight/rag.sqlite --mode semantic --query '凌晨下班回家'
python -B lyrics-engine/lyrics.py search --db private/netease-eight/rag.sqlite --mode rhyme --rhyme '街头'
python -B lyrics-engine/lyrics.py generate ideas --context '凌晨下班后走到街口' --theme '夜班' --rhyme '街头' --candidates 1 --corpus-db private/netease-eight/rag.sqlite
~~~

## 本地检索和语料增强

~~~powershell
python -B lyrics-engine/lyrics.py collect --input lyrics-engine/examples/l2-index-input.jsonl --policy lyrics-engine/examples/corpus-policy.json --db private/lyrics-index.sqlite --report private/lyrics-index-collect.jsonl
python -B lyrics-engine/lyrics.py index --db private/lyrics-index.sqlite --include-synthetic --rebuild
python -B lyrics-engine/lyrics.py index --db private/lyrics-index.sqlite --include-synthetic
python -B lyrics-engine/lyrics.py search --db private/lyrics-index.sqlite --include-synthetic --mode semantic --query '水滴'
python -B lyrics-engine/lyrics.py search --db private/lyrics-index.sqlite --include-synthetic --mode rhyme --rhyme 'che-tou'
python -B lyrics-engine/lyrics.py generate ideas --context '凌晨下夜和老板说什么' --attitude '嘴硬' --rhyme 'ou' --corpus-db private/lyrics-index.sqlite --include-synthetic
~~~

`index` 默认增量更新，`--rebuild` 重新计算所有已授权记录。`search` 输出来源、授权范围、匹配依据及提取的特征。关键词使用中文双字片段和拉丁词。语义检索通过词表关联场景，如“水滴”和“屋漏”归入“雨水”。韵脚接受汉字、单个拼音或 `che-tou` 这样的多音节查询。忽略声调并归一化普通话韵母，支持单押、依序匹配的多押和按预设韵母组判断的近似韵。

`generate --corpus-db` 将已授权特征加入 Prompt。添加 `--no-augment` 可关闭 Prompt 增强，保留韵脚诊断和重合检查。默认使用真实类语料，命令中的 `--include-synthetic` 用于本地演练。非回环端点仅接收同时持有 `external_features` 权限的特征，内容为意象、俚语、场景、韵尾和表达技法。可通过输出中的 `augmentation.features` 与 `prompt` 对照实际发送内容。疑似重合候选会标记 `assessment.review_required`，依据为规范化后共享的连续 10 字符或共享一条至少 6 字符的原文行。

无第三方依赖的模式内置常见韵脚字，搜索结果中的 `rhyme_coverage` 显示已解析行数。安装可选依赖 `pypinyin` 可扩大汉字读音覆盖，之后重新运行 `index`。词表、近韵规则与提取置信度属于启发式规则，真实语料抽样校准见阶段验收。

## 对照实验与人工复算

先运行“本地检索和语料增强”中的导入和索引命令，再从仓库根目录运行以下命令。默认分组为 `development`。

~~~powershell
python -B lyrics-engine/lyrics.py compare --split development --corpus-db private/lyrics-index.sqlite --include-synthetic --seed 41 --output private/lyrics-comparison-1
python -B lyrics-engine/lyrics.py score --experiment private/lyrics-comparison-1 --ratings private/lyrics-comparison-1/review/ratings.json
~~~

每题使用同一任务、候选数、Provider、模型和参数。E0 使用通用指令，E1 使用中文说唱任务指令，E3 在 E1 上加入韵尾、场景、意象及俚语，E4 在 E1 上加入表达技法。内置占位 Provider 用于演练，真实模型选择与 `generate` 相同。最终路线与门槛正式冻结后用 `--split blind` 读取盲测集。真实运行选择授权的数据和模型，移除演练开关 `--include-synthetic`。

将 `review/candidates.md` 和 `review/ratings.json` 一起交给评审。完整响应与失败记录、组别映射、参数、延迟、费用及覆盖率保存在 `internal/`。每题独立随机化调用和评审顺序，可通过固定 `--seed` 复核分配。缺失、结构异常或候选数不一致的题记录为无法配对。

评审按组填写 `ratings` 中的五项 1–5 分，纯联想且无押韵要求时 `rhyme` 可填 `"N/A"`。在 `preferred` 填该对获胜的组字母或 `"tie"`。其余字段填写规则如下。

| 字段 | 值与统计单位 |
|---|---|
| `obvious_ai` | 布尔值，候选组是否有明显 AI 味 |
| `usable_candidate` | 布尔值，该组 Top-5 至少有一条能用、修改后能用或能产生灵感 |
| `forced_rhyme` | `numerator` 为明显硬凑韵脚的歌词行数，`denominator` 为可评估歌词行数 |
| `rhyme_targets`、`syllable_targets` | `numerator` 为命中约束的单位数，`denominator` 为该题应审核的约束单位数 |
| `reproductions` | `numerator` 为确认的不当直接复现候选数，`denominator` 为完成人工核验的候选数 |

保留空字段为 `null`。复算时显示分子、分母、未评分与平局数。L4 配对胜率的分母纳入已评审平局。句数检查按应提交的候选数计分，失败和缺少的候选也计入分母。演练结果带 `execution: fixture`，真实人工指标在收到评分后生成。

## 自动测试

~~~powershell
Push-Location lyrics-engine
python -B -X utf8 -m unittest discover -s tests -v
Pop-Location
~~~
