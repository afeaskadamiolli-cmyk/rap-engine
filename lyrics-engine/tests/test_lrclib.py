import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from raplyrics.corpus import Policy
from raplyrics.lrclib import ENDPOINT, LOCAL_USES, LrclibClient, collect_lrclib, matched_text
from raplyrics.tasks import Task


def response(identifier, artist="样例艺人", title="小站", lyrics="本地演练歌词一行"):
    return {"id": identifier, "artistName": artist, "trackName": title, "plainLyrics": lyrics}


def limited(seconds):
    headers = Message()
    headers["Retry-After"] = str(seconds)
    return HTTPError(f"{ENDPOINT}/1", 429, "rate limit", headers, io.BytesIO())


class LrclibTests(unittest.TestCase):
    def test_manifest_prescreens_artist_and_accepts_only_verified_matches(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / "works.jsonl"
            database = root / "lyrics.sqlite"
            first_report = root / "first.jsonl"
            second_report = root / "second.jsonl"
            items = [
                {"id": 1, "artist": "样例艺人", "title": "小站", "release_year": 2021},
                {"id": 2, "artist": "范围外", "title": "测试", "release_year": 2021},
                {"id": 3, "artist": "样例艺人", "title": "城里", "release_year": 2022},
                {"id": 4, "artist": "样例艺人", "title": "街口", "release_year": 2023},
                {"id": 5, "artist": "样例艺人", "title": "小站", "release_year": 2021},
                {"id": 6, "artist": "样例艺人", "title": "雨天", "release_year": 2009},
            ]
            manifest.write_text("\n".join(json.dumps(item, ensure_ascii=False) for item in items), encoding="utf-8")
            policy = Policy({"artists": ["样例艺人"], "grants": [{
                "origin": "https://lrclib.net", "artist": "样例艺人", "material_kind": "real",
                "evidence": "测试模拟授权", "allowed_uses": ["store", "local_retrieval", "external_features"],
            }]})
            by_id = {
                1: response(1),
                3: response(3, title="不一致的标题", lyrics="异名测试正文不可保存"),
                4: {
                    "id": 4, "artistName": "样例艺人", "trackName": "街口",
                    "syncedLyrics": "[00:01.02]摘下大衣上的雨滴",
                },
            }
            client = Mock()
            client.fetch.side_effect = lambda url, report: (by_id[int(url.rsplit("/", 1)[1])], None)
            first = collect_lrclib(manifest, policy, database, first_report, client)
            self.assertEqual(first["real_works"], 2)
            self.assertEqual(first["outcomes"]["authorization_missing"], 1)
            self.assertEqual(first["outcomes"]["metadata_mismatch"], 1)
            self.assertEqual(first["outcomes"]["already_imported"], 1)
            self.assertEqual(first["outcomes"]["release_year_out_of_scope"], 1)
            self.assertEqual([call.args[0] for call in client.fetch.call_args_list],
                             [f"{ENDPOINT}/{identifier}" for identifier in (1, 3, 4)])
            self.assertNotIn("异名测试正文不可保存", first_report.read_text(encoding="utf-8"))
            with closing(sqlite3.connect(database)) as db:
                rows = db.execute("SELECT allowed_uses, lyrics FROM songs ORDER BY release_year").fetchall()
                self.assertEqual(rows[1][1], "摘下大衣上的雨滴")
                self.assertTrue(all(set(json.loads(uses)) == LOCAL_USES for uses, _ in rows))
            client.reset_mock()
            rerun = collect_lrclib(manifest, policy, database, second_report, client)
            self.assertEqual(rerun["outcomes"]["already_imported"], 3)
            client.fetch.assert_called_once()
            self.assertEqual(client.fetch.call_args.args[0], f"{ENDPOINT}/3")

    def test_retry_after_preserves_delay_and_request_identity(self):
        client = LrclibClient()
        event_log = Mock()
        payload = response(1)
        client.opener = Mock()
        client.opener.open.side_effect = [limited(4), io.BytesIO(json.dumps(payload).encode())]
        elapsed = 100.0

        def sleep(delay):
            nonlocal elapsed
            elapsed += delay

        with patch("raplyrics.lrclib.time.monotonic", side_effect=lambda: elapsed), \
             patch("raplyrics.lrclib.time.sleep", side_effect=sleep) as wait:
            self.assertEqual(client.fetch(f"{ENDPOINT}/1", event_log), (payload, None))
        wait.assert_called_once_with(4)
        expected = {"status": "http_error", "http_status": 429, "attempt": 1, "retry_after": 4}
        event_log.assert_called_once_with(expected)
        request = client.opener.open.call_args.args[0]
        self.assertEqual(request.get_header("User-agent"), "RapEngine/0.1")

    def test_long_retry_after_defers_remaining_requests(self):
        client = LrclibClient(max_wait=10)
        client.opener = Mock()
        client.opener.open.side_effect = limited(45)
        self.assertEqual(client.fetch(f"{ENDPOINT}/1", Mock()), (None, "deferred_rate_limit"))
        self.assertEqual(client.fetch(f"{ENDPOINT}/2", Mock()), (None, "deferred_rate_limit"))
        client.opener.open.assert_called_once()

    def test_identity_and_candidate_count_constraints(self):
        self.assertEqual(matched_text(response(2), 1, "样例艺人", "小站"), (None, "metadata_mismatch"))
        self.assertEqual(matched_text(response(1, artist="另一个人"), 1, "样例艺人", "小站"),
                         (None, "metadata_mismatch"))
        task = Task("ideas", "测试", candidates=1)
        self.assertIn("candidates 数组必须恰好包含 1 个对象", task.prompt()[-1]["content"])
        self.assertIn("candidates 数组必须恰好包含 1 个对象", task.prompt(baseline=True)[-1]["content"])


if __name__ == "__main__":
    unittest.main()
