# RapEngine

Flow Editor 与 Lyrics Engine 可以各自启动。本地开发和自动验证使用 Windows、Node.js 22.20 和 Python 3.12。

## Flow Editor

在项目根目录运行 `npm --prefix flow-editor ci` 安装依赖，再运行 `npm --prefix flow-editor start`。可导入 `flow-editor/examples/editing-demo.json` 体验切分、三连音、停顿和重音。[浏览器入口](http://127.0.0.1:4174)

设置录音对应的 BPM。在「人声转 Flow」选择音频并填写录音中第一拍所在的秒数，预览逐拍细分后写入 Flow 轨。可试听、编辑或撤销这次写入。

在 `flow-editor` 下执行 `npm test`。浏览器交互和音频复现命令见 [Flow 说明](flow-editor/README.md)。

## Lyrics Engine

在项目根目录运行 `python -B lyrics-engine/lyrics.py --help` 查看命令。以下检索和生成示例需要先用有权处理的本地语料建立 SQLite 索引，再将示例中的数据库路径换成本机路径。[索引构建说明](lyrics-engine/README.md#本地检索和语料增强)

```powershell
$env:PYTHONPATH = (Join-Path (Get-Location) 'private/lyrics-runtime/deps')
python -B lyrics-engine/lyrics.py search --db private/netease-eight/rag.sqlite --mode keyword --query '兄弟' --limit 3
```

使用以下生成示例前，先在本机安装 Ollama 并准备 `qwen3:4b`。如果模型已安装到项目的 `private/lyrics-runtime/models`，可以在一个 PowerShell 窗口用以下命令运行服务。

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

## 许可证

项目源码采用 MIT 许可证。第三方依赖及另行获取的模型、音频和语料适用各自的许可。[MIT 许可证](LICENSE)
