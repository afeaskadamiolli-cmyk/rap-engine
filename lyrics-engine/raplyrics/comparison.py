import hashlib
import json
import random
from collections import Counter
from itertools import combinations
from statistics import mean
from uuid import uuid4

from .evaluation import indented, load_benchmarks, run_task, write_json
from .retrieval import Augmentation, read_index
from .tasks import RUBRIC


ARMS = ("E0", "E1", "E3", "E4")
FEATURE_KEYS = {"E3": ("rhyme", "imagery", "slang", "concepts"), "E4": ("techniques",)}
PLAN_VERSION = "raplyrics-e0-e1-e3-e4-v1"


def random_order(items, seed, case_id, purpose):
    items = list(items)
    random.Random(f"{seed}:{case_id}:{purpose}").shuffle(items)
    return items


def review_case(case_id, conditions, criteria, records, display_order):
    labels = dict(zip("ABCD", display_order, strict=True))
    eligible = all(records[arm]["status"] == "ok" for arm in labels.values())
    scores = {}
    pairs = []
    if eligible:
        for label in labels:
            scores[label] = {
                "ratings": {key: None for key in RUBRIC},
                "forced_rhyme": None,
                "obvious_ai": None,
                "usable_candidate": None,
                "rhyme_targets": None,
                "syllable_targets": None,
                "reproductions": None,
            }
        pairs = [{"groups": [left, right], "preferred": None} for left, right in combinations(labels, 2)]
    template = {"case_id": case_id, "eligible": eligible, "scores": scores, "pairs": pairs}

    lines = ["", f"## {case_id}", "", indented(conditions), "", "评审观察点", "", indented(criteria), ""]
    if not eligible:
        lines.extend(["本题至少一组生成异常，保留整题，跳过配对评分。", ""])
        return template, labels, lines
    for label, arm in labels.items():
        lines.extend([f"### 组 {label}", ""])
        for position, candidate in enumerate(records[arm]["candidates"], start=1):
            lines.extend([f"候选 {position}", "", indented(candidate["text"]), ""])
    lines.extend(["在评审记录填入组分数和两两胜负。", ""])
    return template, labels, lines


def summarize_calls(sets):
    summary = {}
    for arm, rows in sets.items():
        costs = [row["cost_usd"] for row in rows if row["cost_usd"] is not None]
        summary[arm] = {
            "calls": len(rows),
            "status": dict(Counter(row["status"] for row in rows)),
            "served_models": dict(Counter(row.get("served_model") or "unknown" for row in rows)),
            "retrieval_used": sum(row["augmentation"]["used_in_prompt"] for row in rows),
            "average_latency_ms": round(mean(row["latency_ms"] for row in rows), 3),
            "cost_usd_reported": round(sum(costs), 8) if costs else None,
            "calls_with_cost": len(costs),
        }
    return summary


def compare(provider, benchmark_directory, output, split, seed, db_path, include_synthetic=False):
    cases = load_benchmarks(benchmark_directory)[split]
    source_path = benchmark_directory / f"{split}.jsonl"
    source_digest = hashlib.sha256(source_path.read_bytes()).hexdigest()
    seed = random.SystemRandom().getrandbits(64) if seed is None else seed
    corpus = read_index(db_path, include_synthetic)
    corpus_counts = dict(Counter(row["material_kind"] for row in corpus))
    execution = "fixture" if provider.name == "mock" or include_synthetic else "model_run"
    run_id = str(uuid4())
    output.mkdir(parents=True, exist_ok=False)
    private = output / "internal"
    private.mkdir()
    public = output / "review"
    public.mkdir()
    raw_sets = {arm: [] for arm in ARMS}
    mapping, ratings = {}, []
    form = [
        "# 匿名歌词对照评审",
        "",
        f"评审编号 {run_id}",
        "",
        "每题用 A、B、C、D 标记候选组。各题组顺序独立随机化。",
        "请在 ratings.json 填入各组 1–5 分、指标判断和两两偏好。偏好可填获胜组字母或 tie。",
        "各项权重为 " + "、".join(f"{item['label']} {item['weight']}%" for item in RUBRIC.values()) + "。",
        "纯联想且没有押韵要求时，押韵听感填 N/A。缺少评分时保留 null。",
    ]
    augmentations = {
        arm: Augmentation(db_path, include_synthetic=include_synthetic, enabled=arm in FEATURE_KEYS,
                          material_keys=FEATURE_KEYS.get(arm))
        for arm in ARMS
    }
    with (private / "calls.jsonl").open("x", encoding="utf-8") as log:
        for case_id, task, criteria in cases:
            records = {}
            call_order = random_order(ARMS, seed, case_id, "call")
            for position, arm in enumerate(call_order, start=1):
                result = run_task(task, provider, augmentations[arm], baseline=arm == "E0")
                row = {"run_id": run_id, "case_id": case_id, "arm": arm, "call_position": position, **result}
                log.write(json.dumps(row, ensure_ascii=False) + "\n")
                log.flush()
                records[arm] = row
                raw_sets[arm].append(row)
            display_order = random_order(ARMS, seed, case_id, "display")
            constraints = task.prompt(baseline=True)[-1]["content"]
            template, labels, lines = review_case(case_id, constraints, criteria, records, display_order)
            ratings.append(template)
            form.extend(lines)
            mapping[case_id] = labels

    (public / "candidates.md").write_text("\n".join(form) + "\n", encoding="utf-8")
    write_json(public / "ratings.json", {"run_id": run_id, "cases": ratings})
    write_json(private / "arm-mapping.json", {"run_id": run_id, "cases": mapping})
    summary = {
        "run_id": run_id, "experiment": PLAN_VERSION, "execution": execution,
        "split": split, "benchmark_sha256": source_digest, "seed": seed,
        "provider": provider.name, "requested_model": provider.model, "params": provider.params,
        "indexed_material": corpus_counts,
        "calls_by_arm": summarize_calls(raw_sets),
        "cases": len(cases),
        "pairable_cases": sum(row["eligible"] for row in ratings),
        "human_review": "unscored",
    }
    write_json(private / "summary.json", summary)
    return summary
