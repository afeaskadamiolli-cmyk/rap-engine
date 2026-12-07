import argparse
import json
import sqlite3
import sys
from pathlib import Path

from raplyrics.comparison import compare
from raplyrics.corpus import JsonLinesSource, Policy, collect
from raplyrics.evaluation import evaluate, run_task
from raplyrics.lrclib import LrclibClient, collect_lrclib
from raplyrics.netease import collect_netease
from raplyrics.netease_batch import build_netease_corpus
from raplyrics.providers import provider_from_args
from raplyrics.retrieval import Augmentation, refresh_index, search
from raplyrics.scoring import score
from raplyrics.tasks import TASKS, Task


BENCHMARKS = Path(__file__).resolve().parent.parent / "benchmarks"


def add_provider_options(command):
    command.add_argument("--provider", choices=("mock", "chat-completions", "responses"), default="mock")
    command.add_argument("--model")
    address = command.add_mutually_exclusive_group()
    address.add_argument("--endpoint", help="模型请求的完整 URL")
    address.add_argument("--base-url", help="API 基础 URL，程序追加 Provider 路径")
    command.add_argument("--key-env", help="凭据环境变量名")
    command.add_argument("--temperature", type=float)
    command.add_argument("--max-tokens", type=int)
    command.add_argument("--reasoning-effort", choices=("none", "minimal", "low", "medium", "high", "xhigh"))
    command.add_argument("--json-output", action="store_true", help="为支持的 Chat Completions 端点启用 JSON 输出")
    command.add_argument("--responses-stream", action="store_true", help="请求 Responses 的 SSE 流")
    command.add_argument("--timeout", type=float, default=60)


def build_parser():
    parser = argparse.ArgumentParser(description="RapEngine 中文说唱写作候选与评估")
    commands = parser.add_subparsers(dest="command", required=True)

    generate = commands.add_parser("generate", help="生成一题的候选")
    generate.add_argument("kind", choices=TASKS)
    source = generate.add_mutually_exclusive_group(required=True)
    source.add_argument("--context")
    source.add_argument("--context-file", type=Path)
    for field in ("theme", "attitude", "rhyme", "constraints"):
        generate.add_argument(f"--{field}", default="")
    generate.add_argument("--syllables", type=int)
    generate.add_argument("--lines", type=int)
    generate.add_argument("--candidates", type=int, default=5)
    generate.add_argument("--corpus-db", type=Path, help="用于检索和重合检查的本地语料库")
    generate.add_argument("--no-augment", action="store_true", help="关闭 Prompt 语料增强")
    generate.add_argument("--include-synthetic", action="store_true", help="允许自编演练材料参与本地测试")
    add_provider_options(generate)

    benchmark = commands.add_parser("evaluate", help="运行固定基准并导出原始记录和评审表")
    benchmark.add_argument("--split", choices=("development", "blind", "all"), default="development")
    benchmark.add_argument("--benchmarks", type=Path, default=BENCHMARKS)
    benchmark.add_argument("--output", type=Path, required=True, help="新建的结果目录")
    benchmark.add_argument("--seed", type=int, default=41)
    add_provider_options(benchmark)

    comparison = commands.add_parser("compare", help="按 E0、E1、E3、E4 生成匿名对照评审")
    comparison.add_argument("--split", choices=("development", "blind"), default="development")
    comparison.add_argument("--benchmarks", type=Path, default=BENCHMARKS)
    comparison.add_argument("--output", type=Path, required=True, help="新建的实验目录")
    comparison.add_argument("--corpus-db", type=Path, required=True)
    comparison.add_argument("--include-synthetic", action="store_true", help="允许自编演练材料参与")
    comparison.add_argument("--seed", type=int, help="复现调度和匿名顺序用种子，默认随机")
    add_provider_options(comparison)

    scoring = commands.add_parser("score", help="对已填写的匿名评审复算指标")
    scoring.add_argument("--experiment", type=Path, required=True)
    scoring.add_argument("--ratings", type=Path, required=True)

    intake = commands.add_parser("collect", help="向本地 SQLite 增量导入经过授权检查的 JSONL")
    intake.add_argument("--input", type=Path, required=True)
    intake.add_argument("--policy", type=Path, required=True)
    intake.add_argument("--db", type=Path, required=True)
    intake.add_argument("--report", type=Path, required=True, help="新建的 JSONL 审核报告")
    intake.add_argument("--attempts", type=int, default=3)
    intake.add_argument("--min-request-interval", type=float, default=0.25)

    lrclib = commands.add_parser("collect-lrclib", help="依据已核验的逐首清单从 LRCLIB 导入")
    lrclib.add_argument("--manifest", type=Path, required=True)
    lrclib.add_argument("--policy", type=Path, required=True)
    lrclib.add_argument("--db", type=Path, required=True)
    lrclib.add_argument("--report", type=Path, required=True)
    lrclib.add_argument("--attempts", type=int, default=3)
    lrclib.add_argument("--min-request-interval", type=float, default=1.0)
    lrclib.add_argument("--timeout", type=float, default=20.0)
    lrclib.add_argument("--max-retry-wait", type=float, default=60.0)

    netease = commands.add_parser("import-netease", help="导入已有授权的网易云本地歌词文件")
    netease.add_argument("--manifest", type=Path, required=True)
    netease.add_argument("--artists", type=Path, required=True)
    netease.add_argument("--policy", type=Path, required=True)
    netease.add_argument("--db", type=Path, required=True)
    netease.add_argument("--report", type=Path, required=True)

    netease_corpus = commands.add_parser("build-netease-corpus", help="校验本地网易云歌词清单并重建独立检索库")
    netease_corpus.add_argument("--manifest", type=Path, required=True)
    netease_corpus.add_argument("--policy", type=Path, required=True)
    netease_corpus.add_argument("--db", type=Path, required=True)

    index = commands.add_parser("index", help="构建或增量更新本地特征索引")
    index.add_argument("--db", type=Path, required=True)
    index.add_argument("--rebuild", action="store_true", help="先移除旧索引后重建")
    index.add_argument("--include-synthetic", action="store_true", help="允许索引自编演练材料")

    lookup = commands.add_parser("search", help="在本地按关键词、场景语义或韵脚检索")
    lookup.add_argument("--db", type=Path, required=True)
    lookup.add_argument("--query", default="")
    lookup.add_argument("--rhyme", default="")
    lookup.add_argument("--mode", choices=("all", "keyword", "semantic", "rhyme"), default="all")
    lookup.add_argument("--limit", type=int, default=5)
    lookup.add_argument("--include-synthetic", action="store_true", help="允许查询自编演练材料")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    try:
        if args.command == "generate":
            params = vars(args).copy()
            if args.context_file is not None:
                params["context"] = args.context_file.read_text(encoding="utf-8-sig")
            augmentation = None
            if args.corpus_db is not None:
                augmentation = Augmentation(args.corpus_db, args.include_synthetic, not args.no_augment)
            result = run_task(Task.from_mapping(params), provider_from_args(args), augmentation)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0 if result["status"] == "ok" else 1
        if args.command == "evaluate":
            result = evaluate(provider_from_args(args), args.benchmarks, args.output, args.split, args.seed)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return int(any(set(split["status"]) != {"ok"} for split in result["splits"].values()))
        if args.command == "compare":
            result = compare(provider_from_args(args), args.benchmarks, args.output, args.split,
                             args.seed, args.corpus_db, args.include_synthetic)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return int(result["pairable_cases"] != result["cases"])
        if args.command == "score":
            try:
                result = score(args.experiment, args.ratings)
            except (KeyError, TypeError) as exc:
                raise ValueError(f"实验或评分记录格式无效（{exc}）") from exc
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.command == "index":
            result = refresh_index(args.db, args.include_synthetic, args.rebuild)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.command == "search":
            result = search(args.db, query=args.query, rhyme=args.rhyme, mode=args.mode,
                            limit=args.limit, include_synthetic=args.include_synthetic)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.command == "collect-lrclib":
            paths = {path.resolve() for path in (args.manifest, args.policy, args.db, args.report)}
            if len(paths) != 4:
                raise ValueError("数据库、清单、授权规则与报告需要使用独立路径")
            service = LrclibClient(args.min_request_interval, args.attempts, args.timeout, args.max_retry_wait)
            result = collect_lrclib(args.manifest, Policy.load(args.policy), args.db, args.report, service)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.command == "import-netease":
            paths = {path.resolve() for path in (args.manifest, args.artists, args.policy, args.db, args.report)}
            if len(paths) != 5:
                raise ValueError("数据库、作品清单、艺人清单、授权规则与报告需要使用独立路径")
            result = collect_netease(args.manifest, args.artists, Policy.load(args.policy), args.db, args.report)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.command == "build-netease-corpus":
            result = build_netease_corpus(args.manifest, args.policy, args.db)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.db.resolve() in {args.input.resolve(), args.policy.resolve(), args.report.resolve()}:
            raise ValueError("数据库、输入、授权规则与报告需要使用独立路径")
        result = collect(JsonLinesSource(args.input), Policy.load(args.policy), args.db, args.report,
                         args.attempts, args.min_request_interval)
        if result is None:
            print("来源读取重试用尽，具体错误见报告。", file=sys.stderr)
            return 1
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (ValueError, OSError, sqlite3.Error) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())
