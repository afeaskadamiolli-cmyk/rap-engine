import json
from collections import Counter

from .comparison import ARMS
from .tasks import RUBRIC


def counts(numerator, denominator):
    return {
        "numerator": numerator, "denominator": denominator,
        "ratio": round(numerator / denominator, 6) if denominator else None,
    }


def optional_total(source, field):
    data = source.get(field)
    if data is None:
        return None
    numerator, denominator = data["numerator"], data["denominator"]
    if type(numerator) is not int or type(denominator) is not int or not 0 <= numerator <= denominator:
        raise ValueError(f"{field} 的分子分母需要为非负整数且分子不超过分母")
    return numerator, denominator


def weighted_score(ratings, task):
    numerator, denominator = 0, 0
    for name, rule in RUBRIC.items():
        score = ratings.get(name)
        if score is None:
            return None
        if score == "N/A" and name == "rhyme" and task["kind"] == "ideas" and not task["rhyme"]:
            continue
        if type(score) is not int or not 1 <= score <= 5:
            raise ValueError(f"{name} 评分需要为 1–5，纯联想题的押韵听感可填 N/A")
        numerator += score * rule["weight"]
        denominator += 5 * rule["weight"]
    return 100 * numerator / denominator


def add_manual_rows(tally, group, task):
    aesthetic = weighted_score(group["ratings"], task)
    if aesthetic is not None:
        tally["aesthetic_total"] += aesthetic
        tally["aesthetic_scored"] += 1
    for field in ("obvious_ai", "usable_candidate"):
        value = group.get(field)
        if value is not None:
            if type(value) is not bool:
                raise ValueError(f"{field} 需要 true、false 或 null")
            tally[f"{field}_num"] += int(value)
            tally[f"{field}_den"] += 1
    for field in ("forced_rhyme", "rhyme_targets", "syllable_targets", "reproductions"):
        value = optional_total(group, field)
        if value is not None:
            if field == "rhyme_targets" and not task["rhyme"]:
                raise ValueError("未指定韵脚的题不计入韵脚命中率")
            if field == "syllable_targets" and task["syllables"] is None:
                raise ValueError("未指定音节数的题不计入音节命中率")
            tally[f"{field}_num"] += value[0]
            tally[f"{field}_den"] += value[1]


def add_pair_votes(tallies, review, labels):
    seen = set()
    for item in review["pairs"]:
        left, right = item["groups"]
        pair = frozenset({left, right})
        if len(pair) != 2 or pair in seen or not pair <= labels.keys():
            raise ValueError("配对记录组标无效或重复")
        seen.add(pair)
        preferred = item["preferred"]
        if preferred is None:
            continue
        if preferred not in (left, right, "tie"):
            raise ValueError("配对偏好需要填写该对组标或 tie")
        left_arm, right_arm = labels[left], labels[right]
        if left_arm != "E1" and right_arm != "E1":
            continue
        treatment_label = right if left_arm == "E1" else left
        treatment_arm = labels[treatment_label]
        outcome = "tie" if preferred == "tie" else "win" if preferred == treatment_label else "loss"
        tallies[treatment_arm][outcome] += 1


def score(experiment, ratings_path):
    private = experiment / "internal"
    summary = json.loads((private / "summary.json").read_text(encoding="utf-8"))
    mapping = json.loads((private / "arm-mapping.json").read_text(encoding="utf-8"))
    ratings = json.loads(ratings_path.read_text(encoding="utf-8-sig"))
    run_id = summary["run_id"]
    if run_id != mapping["run_id"] or run_id != ratings["run_id"]:
        raise ValueError("评分、实验记录及映射需要有相同的 run_id")
    maps = mapping["cases"]
    calls = {}
    totals = {arm: Counter() for arm in ARMS}
    votes = {arm: Counter() for arm in ARMS if arm != "E1"}
    for line in (private / "calls.jsonl").read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        arm = row["arm"]
        key = row["case_id"], arm
        if row["run_id"] != run_id or key in calls or row["case_id"] not in maps or arm not in totals:
            raise ValueError("原始调用的实验编号、题号、实验组或唯一性校验失败")
        calls[key] = row
        stats = totals[arm]
        stats["structure_num"] += row["status"] == "ok"
        stats["structure_den"] += 1
        expected = row["task"]["lines"]
        if expected is not None:
            stats["line_den"] += row["task"]["candidates"]
            stats["line_num"] += sum(
                sum(bool(line.strip()) for line in candidate["text"].splitlines()) == expected
                for candidate in row.get("candidates", [])[:row["task"]["candidates"]]
            )
        stats["suspected"] += sum(
            bool(candidate.get("assessment", {}).get("review_required"))
            for candidate in row.get("candidates", [])
        )

    rating_ids = set()
    for review in ratings["cases"]:
        case_id = review["case_id"]
        if case_id not in maps or case_id in rating_ids:
            raise ValueError("评分中有未知或重复题号")
        rating_ids.add(case_id)
        labels = maps[case_id]
        available = all(calls[(case_id, arm)]["status"] == "ok" for arm in labels.values())
        if not available:
            if review["scores"] or review["pairs"]:
                raise ValueError(f"{case_id} 有生成异常，无法进行配对及等量候选评分")
            continue
        for label, group in review["scores"].items():
            if label not in labels:
                raise ValueError(f"{case_id} 包含未知候选组")
            arm = labels[label]
            add_manual_rows(totals[arm], group, calls[(case_id, arm)]["task"])
        add_pair_votes(votes, review, labels)

    metrics = {}
    for arm, tally in totals.items():
        pair = votes.get(arm)
        group = {
            field: counts(tally[f"{field}_num"], tally[f"{field}_den"])
            for field in ("forced_rhyme", "obvious_ai", "usable_candidate", "rhyme_targets",
                          "structure", "line", "syllable_targets", "reproductions")
        }
        group["reproductions"]["suspected_by_overlap_check"] = tally["suspected"]
        group["aesthetic_score"] = {
            "sum_100pt": round(tally["aesthetic_total"], 4),
            "denominator": tally["aesthetic_scored"],
            "mean_100pt": (round(tally["aesthetic_total"] / tally["aesthetic_scored"], 4)
                           if tally["aesthetic_scored"] else None),
        }
        if pair is not None:
            decisions = sum(pair.values())
            group["wins_against_E1"] = {
                **counts(pair["win"], decisions),
                "wins": pair["win"], "losses": pair["loss"], "ties": pair["tie"],
                "unrated": summary["pairable_cases"] - decisions,
            }
        metrics[arm] = group
    return {
        "run_id": run_id, "execution": summary["execution"], "split": summary["split"],
        "cases": summary["cases"], "pairable_cases": summary["pairable_cases"],
        "unpairable_cases": summary["cases"] - summary["pairable_cases"], "metrics": metrics,
    }
