import json
import tempfile
import unittest
from pathlib import Path

from raplyrics.comparison import ARMS, compare, random_order
from raplyrics.corpus import JsonLinesSource, Policy, collect
from raplyrics.evaluation import write_json
from raplyrics.providers import MockProvider, ProviderFailure
from raplyrics.retrieval import refresh_index
from raplyrics.scoring import score, weighted_score


ENGINE = Path(__file__).resolve().parents[1]
BENCHMARKS = ENGINE.parent / "benchmarks"
EXAMPLES = ENGINE / "examples"


class OneFailureProvider(MockProvider):
    def __init__(self):
        self.remaining = 1

    def complete(self, messages, task):
        if self.remaining:
            self.remaining -= 1
            raise ProviderFailure("演练 HTTP 503", "诊断正文")
        return super().complete(messages, task)


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / "db.sqlite"
        collect(JsonLinesSource(EXAMPLES / "l2-index-input.jsonl"),
                Policy.load(EXAMPLES / "corpus-policy.json"), self.db, self.root / "intake.jsonl", 1, 0)
        refresh_index(self.db, include_synthetic=True)
        self.output = self.root / "experiment"

    def read(self, name):
        return json.loads((self.output / name).read_text(encoding="utf-8"))

    def rows(self):
        return [
            json.loads(line) for line in
            (self.output / "internal/calls.jsonl").read_text(encoding="utf-8").splitlines()
        ]

    def test_four_arms_share_conditions_and_blind_mapping_varies_by_case(self):
        summary = compare(MockProvider(), BENCHMARKS, self.output, "development", 41, self.db, True)
        self.assertEqual(summary["pairable_cases"], 30)
        self.assertEqual(summary["human_review"], "unscored")
        self.assertEqual(summary["execution"], "fixture")
        self.assertEqual(summary["indexed_material"], {"synthetic": 3})
        for arm in ARMS:
            self.assertEqual(summary["calls_by_arm"][arm]["calls"], 30)
            self.assertEqual(summary["calls_by_arm"][arm]["calls_with_cost"], 30)
        self.assertGreater(summary["calls_by_arm"]["E3"]["retrieval_used"], 0)
        self.assertGreater(summary["calls_by_arm"]["E4"]["retrieval_used"], 0)
        self.assertEqual(summary["calls_by_arm"]["E1"]["retrieval_used"], 0)
        rows = self.rows()
        case_id = "r01"
        per_arm = {row["arm"]: row for row in rows if row["case_id"] == case_id}
        self.assertEqual(len(rows), 120)
        self.assertTrue(all(row["task"] == per_arm["E0"]["task"] for row in per_arm.values()))
        self.assertTrue(all(row["served_model"] == per_arm["E0"]["served_model"] for row in per_arm.values()))
        self.assertTrue(all(row["params"] == per_arm["E0"]["params"] for row in per_arm.values()))
        self.assertTrue(all(len(row["candidates"]) == 5 for row in per_arm.values()))
        self.assertNotEqual(per_arm["E0"]["prompt"], per_arm["E1"]["prompt"])
        for row in rows:
            features = row["augmentation"]["features"]
            if row["arm"] == "E3":
                self.assertTrue(all("techniques" not in item["material"] for item in features))
            if row["arm"] == "E4":
                self.assertTrue(all(set(item["material"]) == {"techniques"} for item in features))
        mapping = self.read("internal/arm-mapping.json")["cases"]
        self.assertEqual(list(mapping[case_id].values()), random_order(ARMS, 41, case_id, "display"))
        self.assertGreater(len({tuple(labels.values()) for labels in mapping.values()}), 1)
        review = (self.output / "review/candidates.md").read_text(encoding="utf-8")
        self.assertNotIn("offline-fixture-v1", review)
        self.assertNotIn("E3", review)
        self.assertNotIn("https://lyrics-fixture.invalid", review)

    def test_failed_call_preserved_and_excluded_from_pairing(self):
        summary = compare(OneFailureProvider(), BENCHMARKS, self.output, "development", 41, self.db, True)
        self.assertEqual(len(self.rows()), 120)
        self.assertEqual(summary["pairable_cases"], 29)
        failure = next(row for row in self.rows() if row["status"] == "provider_error")
        self.assertEqual(failure["raw_response"], "诊断正文")
        reviews = self.read("review/ratings.json")["cases"]
        case = next(row for row in reviews if row["case_id"] == failure["case_id"])
        self.assertEqual(case["scores"], {})
        self.assertEqual(case["pairs"], [])

    def test_rescore_keeps_missing_data_ties_and_denominators(self):
        compare(MockProvider(), BENCHMARKS, self.output, "development", 41, self.db, True)
        path = self.output / "review/ratings.json"
        blank = score(self.output, path)
        self.assertEqual(blank["metrics"]["E3"]["structure"]["denominator"], 30)
        self.assertEqual(blank["metrics"]["E3"]["line"]["denominator"], 60)
        self.assertIsNone(blank["metrics"]["E3"]["aesthetic_score"]["mean_100pt"])
        data = self.read("review/ratings.json")
        mapping = self.read("internal/arm-mapping.json")["cases"]
        for index, case in enumerate(data["cases"][:2]):
            original = {arm: label for label, arm in mapping[case["case_id"]].items()}
            labels = {original["E3"], original["E1"]}
            pair = next(pair for pair in case["pairs"] if set(pair["groups"]) == labels)
            pair["preferred"] = original["E3"] if index == 0 else "tie"
            group = case["scores"][original["E3"]]
            group["ratings"] = dict.fromkeys(group["ratings"], 4)
            group["rhyme_targets"] = {"numerator": 4, "denominator": 5}
            group["usable_candidate"] = True
        filled = self.root / "ratings-filled.json"
        write_json(filled, data)
        result = score(self.output, filled)["metrics"]["E3"]
        self.assertEqual(result["wins_against_E1"]["wins"], 1)
        self.assertEqual(result["wins_against_E1"]["ties"], 1)
        self.assertEqual(result["wins_against_E1"]["denominator"], 2)
        self.assertEqual(result["wins_against_E1"]["unrated"], 28)
        self.assertEqual(result["aesthetic_score"]["mean_100pt"], 80.0)
        self.assertEqual(result["usable_candidate"]["numerator"], 2)
        self.assertEqual(result["rhyme_targets"]["numerator"], 8)
        self.assertEqual(result["rhyme_targets"]["denominator"], 10)
        data["run_id"] = "other run"
        write_json(filled, data)
        with self.assertRaises(ValueError):
            score(self.output, filled)

    def test_pure_creativity_can_omit_rhyme_weight(self):
        ratings = {
            "speech": 5, "attitude": 5, "creativity": 5, "context": 5, "rhyme": "N/A",
        }
        self.assertEqual(weighted_score(ratings, {"kind": "ideas", "rhyme": ""}), 100)
        with self.assertRaises(ValueError):
            weighted_score(ratings, {"kind": "ideas", "rhyme": "an"})


if __name__ == "__main__":
    unittest.main()
