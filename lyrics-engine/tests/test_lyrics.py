import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock
from uuid import uuid4

from raplyrics.corpus import JsonLinesSource, Policy, clean_lyrics, collect, pull
from raplyrics.evaluation import evaluate, load_benchmarks, run_task
from raplyrics.providers import Completion, MockProvider, ProviderFailure
from raplyrics.tasks import TASKS, Task


ENGINE = Path(__file__).resolve().parents[1]
BENCHMARKS = ENGINE.parent / "benchmarks"
EXAMPLES = ENGINE / "examples"


class GenerationTests(unittest.TestCase):
    def test_all_five_task_types(self):
        for kind in TASKS:
            with self.subTest(kind=kind):
                result = run_task(Task(kind, "试着把〔空〕接到下一句"), MockProvider())
                self.assertEqual(result["status"], "ok")
                self.assertEqual(len(result["candidates"]), 5)
                self.assertEqual(result["cost_usd"], 0)
                if kind == "verse":
                    self.assertEqual(len(result["candidates"][0]["text"].splitlines()), 8)

    def test_task_constraints_reject_incomplete_input(self):
        with self.assertRaises(ValueError):
            Task("fill", "没有占位符")
        with self.assertRaises(ValueError):
            Task("verse", "测试", lines=7)
        with self.assertRaises(ValueError):
            Task("rhyme", "测试", candidates=0)

    def test_invalid_completion_is_retained_with_trace(self):
        provider = MockProvider()
        provider.complete = Mock(return_value=Completion("oops", "unmodified raw trace", "test"))
        task = Task("verse", "保留这条请求", lines=8)
        result = run_task(task, provider)
        self.assertEqual(result["status"], "invalid_output")
        self.assertEqual(result["raw_response"], "unmodified raw trace")
        self.assertEqual(result["served_model"], "test")
        self.assertIn("保留这条请求", result["prompt"][1]["content"])

    def test_provider_failure_keeps_response(self):
        provider = MockProvider()
        provider.complete = Mock(side_effect=ProviderFailure("HTTP 503", "error details"))
        result = run_task(Task("ideas", "背景"), provider)
        self.assertEqual(result["status"], "provider_error")
        self.assertEqual(result["raw_response"], "error details")

    def test_benchmark_split_isolated_and_deterministic_review(self):
        datasets = load_benchmarks(BENCHMARKS)
        self.assertEqual({key: len(value) for key, value in datasets.items()}, {"development": 30, "blind": 20})
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            output = base / "run"
            result = evaluate(MockProvider(), BENCHMARKS, output, "development", 41)
            self.assertEqual(result["splits"]["development"]["status"], {"ok": 30})
            self.assertFalse((output / "blind.results.jsonl").exists())
            review = (output / "development.review.md").read_text(encoding="utf-8")
            self.assertNotIn("offline-fixture-v1", review)
            count = len((output / "development.results.jsonl").read_text(encoding="utf-8").splitlines())
            self.assertEqual(count, 30)
            evaluate(MockProvider(), BENCHMARKS, base / "rerun", "development", 41)
            self.assertEqual(review, (base / "rerun" / "development.review.md").read_text(encoding="utf-8"))


class CorpusTests(unittest.TestCase):
    def test_cleaning_preserves_mixed_text_and_refrain(self):
        lyric = "[ar:测试]\r\n[00:12.13] bridge 安排 \r\n\r\n\r\n安排\r\n安排\r\n"
        cleaned, changes = clean_lyrics(lyric)
        self.assertEqual(cleaned, "bridge 安排\n\n安排\n安排")
        self.assertEqual(changes["platform_metadata"], 1)
        self.assertEqual(changes["lyric_timestamps"], 1)

    def test_collection_gap_rights_duplicates_and_idempotence(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            db_path = base / "corpus.sqlite"
            input_source = JsonLinesSource(EXAMPLES / "corpus-input.jsonl")
            policy = Policy.load(EXAMPLES / "corpus-policy.json")
            initial = collect(input_source, policy, db_path, base / "first.jsonl", 1, 0)
            second = collect(input_source, policy, db_path, base / "second.jsonl", 1, 0)
            self.assertEqual(initial["outcomes"]["inserted"], 2)
            self.assertEqual(second["outcomes"]["unchanged_content"], 2)
            self.assertEqual(initial["outcomes"]["duplicate_work"], 1)
            self.assertEqual(initial["outcomes"]["version_conflict"], 1)
            self.assertEqual(initial["outcomes"]["alternate_version"], 1)
            self.assertEqual(initial["outcomes"]["artist_out_of_scope"], 1)
            self.assertEqual(initial["outcomes"]["invalid_row"], 1)
            self.assertEqual(second["real_works"], 0)
            self.assertEqual(second["synthetic_records"], 2)
            with closing(sqlite3.connect(db_path)) as db:
                stored = db.execute("SELECT allowed_uses, lyrics FROM songs ORDER BY release_year").fetchall()
                self.assertEqual(json.loads(stored[0][0]), ["local_retrieval", "store"])
                self.assertEqual(json.loads(stored[1][0]), ["store"])
                self.assertEqual(stored[0][1].count("手套搁在车头"), 2)
                quarantine_columns = {row[1] for row in db.execute("PRAGMA table_info(quarantine)")}
                self.assertNotIn("lyrics", quarantine_columns)
                self.assertNotIn("隔离演练正文标记".encode(), db_path.read_bytes())
            revoked_policy = Policy({"artists": ["午夜试笔"], "grants": []})
            result = collect(input_source, revoked_policy, db_path, base / "revoked.jsonl", 1, 0)
            self.assertEqual(result["outcomes"]["grant_removed"], 2)
            self.assertEqual(result["synthetic_records"], 0)

    def test_read_attempts_and_failure_metadata(self):
        path = Path(tempfile.gettempdir()) / f"missing-{uuid4()}.jsonl"
        result = []
        self.assertIsNone(pull(JsonLinesSource(path), 3, 0, result.append))
        self.assertEqual([row["attempt"] for row in result], [1, 2, 3])


if __name__ == "__main__":
    unittest.main()
