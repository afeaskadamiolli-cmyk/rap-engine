import json
import sqlite3
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from io import StringIO
from pathlib import Path

from lyrics import main


class NeteaseImportTests(unittest.TestCase):
    def test_work_versions_follower_boundary_and_repeat_import(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artists = root / "artists.json"
            policy = root / "policy.json"
            manifest = root / "tracks.jsonl"
            db_path = root / "corpus.sqlite"

            artists.write_text(json.dumps([
                {"artist_id": 11, "artist": "甲", "followers": 300_001,
                 "observed_on": "2026-01-01", "evidence": "https://music.163.com/artist?id=11"},
                {"artist_id": 12, "artist": "乙", "followers": 300_000,
                 "observed_on": "2026-01-01", "evidence": "https://music.163.com/artist?id=12"},
            ]), encoding="utf-8")
            policy.write_text(json.dumps({"artists": ["甲", "乙"], "grants": [
                {"artist": name, "origin": "https://music.163.com", "material_kind": "real",
                 "allowed_uses": ["store", "local_retrieval"], "evidence": "导入测试用占位证据"}
                for name in ("甲", "乙")
            ]}), encoding="utf-8")
            (root / "original.lrc").write_text(
                "[ti:站台]\n[00:02.99]雨落站台，step back\n[00:02.99]♪ translated\n", encoding="utf-8",
            )
            (root / "alternate.lrc").write_text("[00:01.00]天桥消失在雾里\n", encoding="utf-8")
            track = {"artist_id": 11, "release_year": 2020, "is_chinese_rap": True, "rights_status": "authorized"}
            manifest.write_text("\n".join(json.dumps({**track, **row}) for row in [
                {"song_id": 1, "title": "站台（现场） - Remastered", "lyric_file": "alternate.lrc"},
                {"song_id": 2, "title": "站台", "lyric_file": "original.lrc"},
                {"song_id": 3, "title": "天桥（公演版）", "lyric_file": "alternate.lrc"},
                {"song_id": 4, "artist_id": 12, "title": "粉丝临界", "lyric_file": "missing.lrc"},
                {"song_id": 5, "title": "缺少授权", "rights_status": "unknown", "lyric_file": "missing.lrc"},
                {"song_id": 6, "artist_id": 99, "title": "缺少粉丝证据", "lyric_file": "missing.lrc"},
            ]), encoding="utf-8")

            for batch, expected in (("first", "inserted"), ("second", "unchanged_content")):
                result = StringIO()
                report = root / f"{batch}.jsonl"
                with redirect_stdout(result):
                    status = main([
                        "import-netease", "--manifest", str(manifest), "--artists", str(artists),
                        "--policy", str(policy), "--db", str(db_path), "--report", str(report),
                    ])
                self.assertEqual(status, 0)
                summary = json.loads(result.getvalue())
                self.assertEqual(summary["netease_works"], 2)
                self.assertEqual(summary["outcomes"], {
                    expected: 2, "fan_threshold_not_met": 1, "authorization_missing": 1,
                    "fan_threshold_unverified": 1, "alternate_recording": 1,
                })
                self.assertNotIn("雨落站台", report.read_text(encoding="utf-8"))

            with closing(sqlite3.connect(db_path)) as db:
                self.assertEqual(db.execute("SELECT title, lyrics FROM songs ORDER BY source_url").fetchall(), [
                    ("站台", "雨落站台，step back"), ("天桥（公演版）", "天桥消失在雾里"),
                ])
