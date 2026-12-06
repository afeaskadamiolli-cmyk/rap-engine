import json
import random
from collections import Counter
from dataclasses import asdict
from datetime import datetime, timezone
from math import isfinite
from time import perf_counter

from .providers import ProviderFailure
from .tasks import RUBRIC, TASKS, Task, parse_candidates


SPLITS = ("development", "blind")


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run_task(task, provider, augmentation=None, *, baseline=False):
    messages = task.prompt(baseline=baseline)
    rag = None
    if augmentation is not None:
        rag = augmentation.build_context(task, provider)
        if rag["features"]:
            material = [item["material"] for item in rag["features"]]
            messages[-1]["content"] += (
                "\n以下相关索引特征可用来构思新候选。请根据创作语境自行重组，不复现参考表达。\n"
                + json.dumps(material, ensure_ascii=False)
            )
        rag["used_in_prompt"] = bool(rag["features"])
    started_at = utc_now()
    started = perf_counter()
    try:
        reply = provider.complete(messages, task)
    except ProviderFailure as exc:
        result = {"status": "provider_error", "error": str(exc), "raw_response": exc.raw}
    else:
        candidates, errors = parse_candidates(reply.text, task)
        if augmentation is not None and candidates:
            for candidate, assessment in zip(candidates, augmentation.assess(candidates, task), strict=True):
                candidate["assessment"] = assessment
        reported_cost = reply.usage.get("cost_usd") if isinstance(reply.usage, dict) else None
        cost = reported_cost if type(reported_cost) in (int, float) and isfinite(reported_cost) else None
        result = {
            "status": "invalid_output" if errors else "ok",
            "served_model": reply.model,
            "raw_response": reply.raw,
            "raw_text": reply.text,
            "finish_reason": reply.finish_reason,
            "usage": reply.usage,
            "candidates": candidates,
            "errors": errors,
            "cost_usd": 0 if provider.name == "mock" else cost,
        }
    return {
        "task": asdict(task),
        "provider": provider.name,
        "requested_model": provider.model,
        "params": provider.params,
        "prompt": messages,
        "started_at": started_at,
        "latency_ms": round((perf_counter() - started) * 1000, 3),
        "cost_usd": None,
        **({"augmentation": rag} if rag is not None else {}),
        **result,
    }


def load_benchmarks(directory):
    datasets = {}
    ids, contexts = set(), set()
    for split in SPLITS:
        source = directory / f"{split}.jsonl"
        cases = []
        for line_number, line in enumerate(source.read_text(encoding="utf-8").splitlines(), start=1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                task = Task.from_mapping(row["task"])
                key = " ".join(task.context.split()).casefold()
                case_id = row["id"]
                criteria = row["review_focus"]
                if (
                    not isinstance(case_id, str) or not case_id or case_id in ids
                    or key in contexts or not isinstance(criteria, str) or not criteria.strip()
                ):
                    raise ValueError("重复 ID 或语境，或缺少评审观察点")
            except (KeyError, ValueError, TypeError) as exc:
                raise ValueError(f"{source.name} 第 {line_number} 行无效") from exc
            ids.add(case_id)
            contexts.add(key)
            cases.append((case_id, task, criteria))
        if {task.kind for _, task, _ in cases} != set(TASKS):
            raise ValueError(f"{source.name} 需要覆盖全部任务类型")
        datasets[split] = cases
    counts = Counter(task.kind for cases in datasets.values() for _, task, _ in cases)
    if any(counts[kind] < 10 for kind in TASKS):
        raise ValueError("任务合计每类需要至少 10 条")
    return datasets


def indented(text):
    return "\n".join(f"    {line}" for line in text.splitlines())


def reviewer_form(cases, rng):
    form = [
        "# 歌词候选人工评审表",
        "",
        "每项按 1–5 评分。1 为明显失败，3 为可用但有缺陷，5 为优秀。",
        "纯创意任务的押韵项可填 N/A，百分制按其余项权重重新归一化。",
        "",
        "各项权重为 " + "、".join(
            f"{criterion['label']} {criterion['weight']}%" for criterion in RUBRIC.values()
        ) + "。",
        "",
        "标签可记录作文感、硬凑、空洞、陈词滥调、重复语义及表达不自然。",
    ]
    cases = list(cases)
    rng.shuffle(cases)
    for result in cases:
        task = result["task"]
        form.extend([
            "", f"## {result['case_id']} · {task['kind']}", "",
            "原始语境", "", indented(task["context"]), "",
            "本题观察点", "", indented(result["review_focus"]), "",
        ])
        for key, label in (
            ("theme", "主题"), ("attitude", "态度"), ("rhyme", "韵脚"),
            ("syllables", "每行音节数"), ("lines", "句数"), ("constraints", "要求"),
        ):
            if task[key]:
                form.extend([label, "", indented(str(task[key])), ""])
        candidates = list(result.get("candidates", []))
        rng.shuffle(candidates)
        if len(candidates) != task["candidates"] or result["status"] != "ok":
            form.extend([f"期望 {task['candidates']} 组，收到 {len(candidates)} 组，存在生成或结构异常。", ""])
        for number, candidate in enumerate(candidates, start=1):
            form.extend([
                f"### 候选 {number}", "",
                indented(candidate["text"]), "",
                indented(candidate["note"]) if candidate["note"] else "",
                "",
                "| 自然口语 | 态度与表达张力 | 创意 | 上下文 | 押韵听感 | 能用／改后可用／有灵感 | 标签与备注 |",
                "|---|---|---|---|---|---|---|",
                "|  |  |  |  |  |  |  |",
                "",
            ])
    return "\n".join(form) + "\n"


def evaluate(provider, directory, output, split, seed):
    datasets = load_benchmarks(directory)
    output.mkdir(parents=True, exist_ok=False)
    splits = SPLITS if split == "all" else (split,)
    summary = {"provider": provider.name, "model": provider.model, "seed": seed, "splits": {}}
    for name in splits:
        results = []
        with (output / f"{name}.results.jsonl").open("x", encoding="utf-8") as raw:
            for case_id, task, criteria in datasets[name]:
                result = {"case_id": case_id, "split": name, "review_focus": criteria, **run_task(task, provider)}
                raw.write(json.dumps(result, ensure_ascii=False) + "\n")
                raw.flush()
                results.append(result)
        review = reviewer_form(results, random.Random(f"{seed}:{name}"))
        (output / f"{name}.review.md").write_text(review, encoding="utf-8")
        summary["splits"][name] = {
            "cases": len(results),
            "tasks": dict(Counter(result["task"]["kind"] for result in results)),
            "status": dict(Counter(result["status"] for result in results)),
        }
    write_json(output / "summary.json", summary)
    return summary
