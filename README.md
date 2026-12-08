# RapEngine

Flow Editor 与 Lyrics Engine 可以各自启动。本地开发和自动验证使用 Windows、Node.js 22.20 和 Python 3.12。

## Flow Editor

在项目根目录运行 `npm --prefix flow-editor start`，然后打开浏览器。可导入 `flow-editor/examples/editing-demo.json` 体验切分、三连音、停顿和重音。[浏览器入口](http://127.0.0.1:4174)

设置录音对应的 BPM。在「人声转 Flow」选择音频并填写录音中第一拍所在的秒数，预览逐拍细分后写入 Flow 轨。可试听、编辑或撤销这次写入。

在 `flow-editor` 下执行 `npm test`。浏览器交互和音频复现命令见 [Flow 说明](flow-editor/README.md)。

## Lyrics Engine

在项目根目录执行以下命令，使用八位艺人共 1,402 首歌词构建的本地 SQLite 索引。

```powershell
$env:PYTHONPATH = (Join-Path (Get-Location) 'private/lyrics-runtime/deps')
python -B lyrics-engine/lyrics.py search --db private/netease-eight/rag.sqlite --mode keyword --query '兄弟' --limit 3
```

本机 Ollama 的项目模型保存在 `private/lyrics-runtime/models`。如需重启服务，在一个 PowerShell 窗口运行：

```powershell
$env:OLLAMA_MODELS = (Join-Path (Get-Location) 'private/lyrics-runtime/models')
$env:OLLAMA_HOST = '127.0.0.1:11439'
$env:OLLAMA_NO_CLOUD = '1'
ollama serve
```

在另一个 PowerShell 窗口生成创意候选。只向本机模型提供检索到的语言特征。

```powershell
$env:PYTHONPATH = (Join-Path (Get-Location) 'private/lyrics-runtime/deps')
python -B lyrics-engine/lyrics.py generate ideas --context '凌晨下班，末班车刚开走' --theme '夜班通勤' --candidates 2 --corpus-db private/netease-eight/rag.sqlite --provider chat-completions --base-url http://127.0.0.1:11439/v1 --model qwen3:4b --reasoning-effort none --json-output --max-tokens 700 --timeout 120
```

[语料重建与检索用法](lyrics-engine/README.md#八位指定艺人的网易云语料库) · [独立验收记录](docs/ACCEPTANCE.md)
