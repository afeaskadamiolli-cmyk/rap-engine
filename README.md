# RapEngine

Flow Editor 与 Lyrics Engine 可以各自启动。本地开发和自动验证使用 Windows、Node.js 22.20 和 Python 3.12。

## Flow Editor

在项目根目录运行 `npm --prefix flow-editor start`，然后打开浏览器。可导入 `flow-editor/examples/editing-demo.json` 体验切分、三连音、停顿和重音。[浏览器入口](http://127.0.0.1:4174)

在 `flow-editor` 下执行 `npm test`。浏览器交互和音频复现命令见 [Flow 说明](flow-editor/README.md)。

## Lyrics Engine

离线开发版在已附加的 `lyrics-engine` 分支工作树。先切换到该工作树，再查看命令与评估流程。

```powershell
Set-Location 'C:/Users/Administrator/.codex/worktrees/rap-lyrics/rap'
python -B lyrics-engine/lyrics.py --help
python -B lyrics-engine/lyrics.py evaluate --split all --output private/lyrics-eval-smoke
```

默认 Provider 是离线占位模式。以下命令从本地首批 20 首检索语言特征。

```powershell
python -B lyrics-engine/lyrics.py search --db 'F:/Work/coding/demo/rap/private/corpus.sqlite' --mode keyword --query '兄弟'
```

真实推理、授权语料和人工盲测见 [验收记录](docs/ACCEPTANCE.md) 与 [语料范围](docs/CORPUS.md)。
