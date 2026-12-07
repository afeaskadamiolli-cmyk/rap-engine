import hashlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from raplyrics.netease_batch import build_netease_corpus
from raplyrics.retrieval import open_corpus, search


class NetEaseBatchTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.manifest = self.root / "manifest.json"
        self.policy = self.root / "policy.json"
        self.db = self.root / "rag.sqlite"
        self.lrc = self.root / "lyrics" / "fixture.lrc"
        self.lrc.parent.mkdir()
        self.lrc.write_text(
            "[ar:马思唯]\n[00:00.0-5]词：署名\n[00:01]凌晨走回街头\n[00:02]我记得朋友\n",
            encoding="utf-8",
        )
        self.work = {
            "song_id": 20,
            "title": "测试作品（现场）",
            "source_url": "https://music.163.com/song?id=20",
            "artist_ids": [1132392],
            "credits": [{"id": 1132392, "name": "马思唯"}],
            "recording_ids": [10, 20],
            "release_year": None,
            "file": "lyrics/fixture.lrc",
            "content_hash": hashlib.sha256("凌晨走回街头我记得朋友".encode("utf-8")).hexdigest(),
        }
        self.write_manifest([self.work])
        self.policy.write_text(json.dumps({
            "artists": ["马思唯"],
            "grants": [{
                "artist": "马思唯", "origin": "https://music.163.com", "material_kind": "real",
                "allowed_uses": ["store", "local_retrieval", "external_features"], "evidence": "Test fixture",
            }],
        }), encoding="utf-8")

    def write_manifest(self, works):
        self.manifest.write_text(json.dumps({
            "summary": {"works_with_lyrics": len(works)}, "works": works,
        }), encoding="utf-8")

    def build(self):
        return build_netease_corpus(self.manifest, self.policy, self.db)

    def test_rebuild_keeps_one_local_track_and_indexes_it(self):
        for _ in range(2):
            result = self.build()
            self.assertEqual((result["works"], result["release_year_unknown"], result["index"]["total"]), (1, 1, 1))
        with open_corpus(self.db) as db:
            song = db.execute("SELECT * FROM songs").fetchone()
            self.assertEqual(song["lyrics"], "凌晨走回街头\n我记得朋友")
            self.assertIsNone(song["release_year"])
        matches = search(self.db, mode="keyword", query="朋友")
        self.assertEqual(matches[0]["source"]["source_url"], self.work["source_url"])
        self.assertEqual(matches[0]["source"]["allowed_uses"], ["local_retrieval", "store"])
        self.assertEqual(search(self.db, query="朋友", required_use="external_features"), [])
        self.assertEqual(search(self.db, mode="semantic", query="晚班")[0]["match"]["semantics"], ["夜班"])

    def test_missing_or_tampered_input_preserves_snapshot(self):
        self.build()
        previous = self.db.read_bytes()
        self.lrc.unlink()
        with self.assertRaisesRegex(ValueError, "ID 20"):
            self.build()
        self.assertEqual(self.db.read_bytes(), previous)
        self.lrc.write_text("被替换的正文", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "哈希"):
            self.build()
        self.assertEqual(self.db.read_bytes(), previous)

    def test_index_failure_preserves_snapshot(self):
        self.build()
        previous = self.db.read_bytes()
        with patch("raplyrics.netease_batch.refresh_index", side_effect=RuntimeError("index failed")):
            with self.assertRaisesRegex(RuntimeError, "index failed"):
                self.build()
        self.assertEqual(self.db.read_bytes(), previous)

    def test_shared_recording_group_is_rejected(self):
        self.write_manifest([self.work, {
            **self.work, "song_id": 21, "source_url": "https://music.163.com/song?id=21",
            "recording_ids": [10, 21],
        }])
        with self.assertRaisesRegex(ValueError, "重复"):
            self.build()
        self.assertFalse(self.db.exists())

    def test_unrelated_database_is_preserved(self):
        with sqlite3.connect(self.db) as database:
            database.execute("CREATE TABLE keep_me (id INTEGER)")
        database.close()
        previous = self.db.read_bytes()
        with self.assertRaisesRegex(ValueError, "目标已存在"):
            self.build()
        self.assertEqual(self.db.read_bytes(), previous)
