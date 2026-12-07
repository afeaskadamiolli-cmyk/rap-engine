import json
import math
import sqlite3
import time
from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.client import IncompleteRead
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener

from .corpus import SCHEMA, key, process_row, recheck_stored_rights, work_id
from .evaluation import utc_now
from .providers import RejectRedirects


ENDPOINT = "https://lrclib.net/api/get"
LOCAL_USES = frozenset({"store", "local_retrieval"})
RETRYABLE = {408, 429, 500, 502, 503, 504}


def retry_delay(value):
    if not value:
        return 0
    if value.isascii() and value.isdecimal():
        return int(value)
    try:
        retry_at = parsedate_to_datetime(value)
        if retry_at.tzinfo is None:
            retry_at = retry_at.replace(tzinfo=timezone.utc)
        return max(0, (retry_at - datetime.now(timezone.utc)).total_seconds())
    except (ValueError, TypeError, OverflowError):
        return 0


class LrclibClient:
    def __init__(self, interval=1.0, attempts=3, timeout=20.0, max_wait=60.0):
        if not math.isfinite(interval) or not 0.5 <= interval <= 60:
            raise ValueError("LRCLIB 最小请求间隔须为 0.5–60 秒")
        if type(attempts) is not int or not 1 <= attempts <= 10:
            raise ValueError("重试次数须为 1–10")
        if not math.isfinite(timeout) or not 1 <= timeout <= 120:
            raise ValueError("超时须为 1–120 秒")
        if not math.isfinite(max_wait) or not 0 <= max_wait <= 600:
            raise ValueError("最大退避等待须为 0–600 秒")
        self.interval = interval
        self.attempts = attempts
        self.timeout = timeout
        self.max_wait = max_wait
        self.next_call = 0
        self.deferred = False
        self.opener = build_opener(RejectRedirects())

    def fetch(self, url, report):
        if self.deferred:
            return None, "deferred_rate_limit"
        for attempt in range(1, self.attempts + 1):
            delay = self.next_call - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            request = Request(url, headers={"User-Agent": "RapEngine/0.1", "Accept": "application/json"})
            try:
                with self.opener.open(request, timeout=self.timeout) as reply:
                    value = json.load(reply)
            except HTTPError as exc:
                with exc:
                    code = exc.code
                    delay = retry_delay(exc.headers.get("Retry-After"))
                report({"status": "http_error", "http_status": code, "attempt": attempt, "retry_after": delay})
                if code in RETRYABLE and delay > self.max_wait:
                    self.deferred = True
                    return None, "deferred_rate_limit"
                self.next_call = time.monotonic() + max(self.interval, delay, min(2 ** (attempt - 1), 30))
                if code not in RETRYABLE:
                    return None, "not_found" if code == 404 else "request_rejected"
            except (URLError, OSError, IncompleteRead) as exc:
                report({"status": "connection_error", "attempt": attempt, "error": type(exc).__name__})
                self.next_call = time.monotonic() + max(self.interval, min(2 ** (attempt - 1), 30))
            except (ValueError, UnicodeError):
                self.next_call = time.monotonic() + self.interval
                return None, "invalid_response"
            else:
                self.next_call = time.monotonic() + self.interval
                return value, None
        return None, "retry_exhausted"


def parse_metadata(line):
    try:
        row = json.loads(line)
        identifier, artist, title, year = (row[name] for name in ("id", "artist", "title", "release_year"))
    except (ValueError, TypeError, KeyError):
        return None
    if (
        type(identifier) is not int or identifier <= 0 or type(year) is not int
        or not isinstance(artist, str) or not artist.strip()
        or not isinstance(title, str) or not title.strip()
    ):
        return None
    return identifier, artist.strip(), title.strip(), year


def matched_text(reply, identifier, artist, title):
    if (
        not isinstance(reply, dict) or type(reply.get("id")) is not int or reply["id"] != identifier
        or not isinstance(reply.get("artistName"), str) or key(reply["artistName"]) != key(artist)
        or not isinstance(reply.get("trackName"), str) or key(reply["trackName"]) != key(title)
    ):
        return None, "metadata_mismatch"
    if reply.get("instrumental") is True:
        return None, "instrumental"
    for field in ("plainLyrics", "syncedLyrics"):
        lyric = reply.get(field)
        if isinstance(lyric, str) and lyric.strip():
            return lyric, None
    return None, "missing_lyrics"


def collect_lrclib(manifest, policy, db_path, report_path, client):
    counts = Counter()
    seen_ids = set()
    report_path.parent.mkdir(parents=True, exist_ok=True)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with (manifest.open(encoding="utf-8-sig") as entries,
          report_path.open("x", encoding="utf-8") as report,
          closing(sqlite3.connect(db_path)) as db):
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA secure_delete = ON")
        db.executescript(SCHEMA)

        def record(result):
            counts[result["status"]] += 1
            report.write(json.dumps(result, ensure_ascii=False) + "\n")
            report.flush()

        observed_at = utc_now()
        with db:
            db.execute("BEGIN IMMEDIATE")
            recheck_stored_rights(db, policy, observed_at, record, source_prefix=f"{ENDPOINT}/")

        for number, line in enumerate(entries, start=1):
            if not line.strip():
                continue
            metadata = parse_metadata(line)
            if metadata is None:
                record({"line": number, "status": "invalid_manifest_row"})
                continue
            identifier, artist, title, year = metadata
            url = f"{ENDPOINT}/{identifier}"
            audit = {"line": number, "id": identifier, "artist": artist, "title": title,
                     "release_year": year, "source_url": url}
            grant = policy.authorization(artist, url)
            if grant is None or grant.material_kind != "real" or not LOCAL_USES <= grant.uses:
                record({**audit, "status": "authorization_missing"})
                continue
            if not 2010 <= year <= 2026:
                record({**audit, "status": "release_year_out_of_scope"})
                continue
            if identifier in seen_ids:
                record({**audit, "status": "duplicate_manifest_id"})
                continue
            seen_ids.add(identifier)
            existing = db.execute(
                """SELECT release_year, allowed_uses, material_kind, rights_status
                   FROM songs WHERE song_id = ?""", (work_id(artist, title),),
            ).fetchone()
            if (
                existing and existing["release_year"] == year and existing["material_kind"] == "real"
                and existing["rights_status"] == "authorized"
                and LOCAL_USES <= set(json.loads(existing["allowed_uses"]))
            ):
                record({**audit, "status": "already_imported"})
                continue
            reply, failure = client.fetch(url, lambda event: record({**audit, **event}))
            if failure is None:
                lyric, failure = matched_text(reply, identifier, artist, title)
            if failure is not None:
                record({**audit, "status": failure})
                continue
            row = {**audit, "lyrics": lyric, "rights_status": "authorized", "allowed_uses": sorted(LOCAL_USES)}
            with db:
                db.execute("BEGIN IMMEDIATE")
                decision = process_row(db, policy, row, utc_now())
            record({**audit, **decision})
        totals = dict(db.execute("SELECT material_kind, count(*) FROM songs GROUP BY material_kind"))
        summaries = {
            "source": "lrclib", "observed_at": observed_at, "outcomes": dict(counts),
            "real_works": totals.get("real", 0), "synthetic_records": totals.get("synthetic", 0),
            "quarantine_count": db.execute("SELECT count(*) FROM quarantine").fetchone()[0],
        }
        report.write(json.dumps({"summary": summaries}, ensure_ascii=False) + "\n")
        return summaries
