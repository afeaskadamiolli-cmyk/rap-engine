import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock

from raplyrics.corpus import JsonLinesSource, Policy, collect
from raplyrics.evaluation import run_task
from raplyrics.language import Mandarin, pinyin_final, rhyme_match
from raplyrics.providers import Completion, MockProvider
from raplyrics.retrieval import Augmentation, refresh_index, search
from raplyrics.tasks import Task


EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


class EndingTests(unittest.TestCase):
    def test_pinyin_normalization(self):
        for written, expected in {
            "liú": "iou", "hui4": "uei", "guo": "uo", "lü4": "ü", "jǖ": "ü", "yue": "üe",
            "shi": "舌尖元音", "yun": "ün", "cong": "ong", "ang": "ang", "ou": "ou",
        }.items():
            with self.subTest(written=written):
                self.assertEqual(pinyin_final(written), expected)

    def test_single_multi_and_near_rhyme(self):
        mandarin = Mandarin()
        target = mandarin.endings("che-tou")
        self.assertEqual(rhyme_match(target, mandarin.endings("车头！")), "multi")
        self.assertEqual(rhyme_match(target, mandarin.endings("兜")), "single")
        self.assertEqual(rhyme_match(target, mandarin.endings("流")), "near")
        self.assertIsNone(rhyme_match(target, mandarin.endings("回")))


class RetrievalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = self.root / "index.sqlite"
        self.source = JsonLinesSource(EXAMPLES / "l2-index-input.jsonl")
        self.policy = Policy.load(EXAMPLES / "corpus-policy.json")
        collect(self.source, self.policy, self.db, self.root / "first.jsonl", 1, 0)

    def lookup(self, **kwargs):
        return search(self.db, include_synthetic=True, **kwargs)

    def test_build_incremental_rebuild_and_permission_scope(self):
        self.assertEqual(refresh_index(self.db)["total"], 0)
        self.assertEqual(refresh_index(self.db, include_synthetic=True)["indexed"], 3)
        self.assertEqual(refresh_index(self.db, include_synthetic=True)["unchanged"], 3)
        rebuilt = refresh_index(self.db, include_synthetic=True, rebuild=True)
        self.assertEqual((rebuilt["removed"], rebuilt["indexed"]), (3, 3))
        matches = self.lookup(query="钥匙", mode="keyword")
        self.assertEqual([match["source"]["title"] for match in matches], ["楼上的水盆"])
        self.assertEqual(search(self.db, query="钥匙"), [])
        self.assertEqual(self.lookup(query="禁止出现在索引里的独有文本", mode="keyword"), [])

    def test_semantic_keyword_rhyme_and_features(self):
        refresh_index(self.db, include_synthetic=True)
        self.assertEqual(self.lookup(query="水滴", mode="keyword"), [])
        concept_hit = self.lookup(query="水滴", mode="semantic")[0]
        self.assertEqual(concept_hit["source"]["title"], "楼上的水盆")
        self.assertEqual(concept_hit["match"]["semantics"], ["雨水"])
        results = self.lookup(rhyme="che-tou", mode="rhyme")
        self.assertEqual([item["match"]["rhyme"] for item in results], ["multi", "single"])
        multi = results[0]
        self.assertEqual(multi["source"]["source_url"], "https://lyrics-fixture.invalid/l2-wetshift")
        by_kind = {item["kind"] for item in multi["features"]}
        self.assertTrue({"vocabulary", "slang", "image", "technique"} <= by_kind)
        self.assertTrue(all(0 < item["confidence"] <= 1 for item in multi["features"]))
        near = {
            match["source"]["title"]: match["match"]["rhyme"]
            for match in self.lookup(rhyme="qiu", mode="rhyme")
        }
        self.assertEqual(near["雨里接单"], "near")
        self.assertEqual(near["楼上的水盆"], "single")

    def test_rights_removal_deletes_index_inside_intake_transaction(self):
        refresh_index(self.db, include_synthetic=True)
        original = json.loads((EXAMPLES / "corpus-policy.json").read_text(encoding="utf-8"))
        original["grants"][0]["allowed_uses"] = ["store"]
        no_index = Policy(original)
        missing_source = JsonLinesSource(self.root / "unavailable.jsonl")
        self.assertIsNone(collect(missing_source, no_index, self.db, self.root / "less-rights.jsonl", 1, 0))
        self.assertEqual(self.lookup(query="夜班", mode="semantic"), [])
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM lyric_index").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM songs").fetchone()[0], 4)

    def test_prompt_audit_overlap_disable_and_external_gate(self):
        refresh_index(self.db, include_synthetic=True)
        task = Task("ideas", "凌晨下夜和老板说什么", rhyme="ou", candidates=1)
        reply = json.dumps({
            "candidates": [{"text": "下夜之后把手套塞回车头！", "note": "演练重合"}],
        }, ensure_ascii=False)
        provider = MockProvider()
        provider.complete = Mock(return_value=Completion(reply, reply, provider.model))
        enabled = Augmentation(self.db, include_synthetic=True)
        result = run_task(task, provider, enabled)
        sent_messages = provider.complete.call_args.args[0]
        self.assertEqual(result["prompt"], sent_messages)
        self.assertTrue(result["augmentation"]["used_in_prompt"])
        self.assertIn("重复句", sent_messages[-1]["content"])
        self.assertNotIn("下夜之后把手套塞回车头", sent_messages[-1]["content"])
        audit = result["candidates"][0]["assessment"]
        self.assertTrue(audit["review_required"])
        self.assertEqual(audit["rhyme"]["matches"], ["single"])
        self.assertEqual(audit["overlaps"][0]["source_url"], "https://lyrics-fixture.invalid/l2-wetshift")

        disabled = Augmentation(self.db, include_synthetic=True, enabled=False)
        result = run_task(task, provider, disabled)
        self.assertEqual(result["prompt"], task.prompt())
        self.assertFalse(result["augmentation"]["used_in_prompt"])
        self.assertTrue(result["candidates"][0]["assessment"]["review_required"])

        provider.name = "chat-completions"
        provider.endpoint = "https://example.invalid/v1/chat/completions"
        result = run_task(task, provider, enabled)
        self.assertFalse(result["augmentation"]["used_in_prompt"])
        self.assertEqual(result["augmentation"]["feature_permission"], "external_features")


if __name__ == "__main__":
    unittest.main()
