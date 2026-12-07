import hashlib
import json
import math
import re
import sqlite3
import time
import unicodedata
from collections import Counter
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit

from .evaluation import utc_now


USES = {"store", "local_retrieval", "external_excerpt", "external_features", "training"}
PLATFORM_LINES = (
    re.compile(r"^\[(ar|ti|al|by|offset|re|ve):.*\]$", re.I),
    re.compile(r"^本歌词由.+提供$"),
    re.compile(r"^歌词版权归.+所有[。.]?$"),
)
TIMESTAMP = re.compile(r"^(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+[ \t]*")
NETEASE_SONG_PREFIX = "https://music.163.com/song?id="
VERSION_SUFFIX = re.compile(
    r"\s*[（(\[]([^）)\]]*(?:remix|live|现场|混音|重制|remaster|acoustic|不插电|demo)[^）)\]]*)[）)\]]$",
    re.I,
)

SCHEMA = """
CREATE TABLE IF NOT EXISTS songs (
    song_id TEXT PRIMARY KEY,
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    release_year INTEGER,
    source_url TEXT NOT NULL UNIQUE,
    retrieved_at TEXT NOT NULL,
    rights_status TEXT NOT NULL,
    allowed_uses TEXT NOT NULL,
    rights_evidence TEXT NOT NULL,
    lyrics TEXT NOT NULL,
    content_hash TEXT NOT NULL UNIQUE,
    quality_status TEXT NOT NULL,
    material_kind TEXT NOT NULL,
    cleaning TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quarantine (
    source_url TEXT PRIMARY KEY,
    artist TEXT,
    title TEXT,
    release_year INTEGER,
    rights_status TEXT NOT NULL,
    reason TEXT NOT NULL,
    retrieved_at TEXT NOT NULL
);
"""


def key(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def work_id(artist, title):
    return hashlib.sha256(f"{key(artist)}\0{key(title)}".encode("utf-8")).hexdigest()[:24]


def clean_lyrics(raw):
    raw = unicodedata.normalize("NFC", raw.replace("\ufeff", ""))
    lines = []
    changes = Counter()
    for original in raw.splitlines():
        line = original.strip()
        if any(rule.fullmatch(line) for rule in PLATFORM_LINES):
            changes["platform_metadata"] += 1
            continue
        line, timestamps = TIMESTAMP.subn("", line)
        if timestamps:
            changes["lyric_timestamps"] += 1
        if line or (lines and lines[-1]):
            lines.append(line)
        elif not line:
            changes["extra_blank_lines"] += 1
        if line != original and not timestamps:
            changes["line_edge_whitespace"] += 1
    return "\n".join(lines).strip(), dict(changes)


def valid_https(url):
    if not isinstance(url, str) or any(c.isspace() for c in url):
        return None
    try:
        parsed = urlsplit(url)
        if (
            parsed.scheme == "https"
            and parsed.hostname
            and parsed.netloc.casefold() == parsed.hostname
            and (not parsed.query or re.fullmatch(re.escape(NETEASE_SONG_PREFIX) + r"[1-9][0-9]*", url))
            and not parsed.fragment
        ):
            return parsed
    except ValueError:
        return None
    return None


def read_uses(value):
    if not isinstance(value, list) or any(not isinstance(use, str) or use not in USES for use in value):
        raise ValueError("allowed_uses 必须列出支持的使用范围")
    return frozenset(value)


@dataclass(frozen=True)
class Grant:
    origin: str
    artist: str
    uses: frozenset
    evidence: str
    material_kind: str


class Policy:
    def __init__(self, payload):
        self.artists = {key(name) for name in payload["artists"] if name.strip()}
        self.grants = {}
        for data in payload["grants"]:
            source = valid_https(data["origin"])
            artist = key(data["artist"])
            uses = read_uses(data["allowed_uses"])
            evidence = data["evidence"].strip()
            kind = data["material_kind"]
            if (
                source is None or source.path not in {"", "/"} or artist not in self.artists
                or not evidence or kind not in {"synthetic", "real"} or "store" not in uses
            ):
                raise ValueError("每项授权需要 HTTPS 来源域、名单内歌手、存储权限、权利证据及材料类型")
            grant = Grant(source.hostname, artist, uses, evidence, kind)
            pair = (grant.origin, grant.artist)
            if pair in self.grants:
                raise ValueError("歌手与来源域的授权重复")
            self.grants[pair] = grant

    @classmethod
    def load(cls, path):
        try:
            return cls(json.loads(path.read_text(encoding="utf-8-sig")))
        except (TypeError, KeyError, AttributeError) as exc:
            raise ValueError("授权文件格式无效") from exc

    def authorization(self, artist, url):
        source = valid_https(url)
        return self.grants.get((source.hostname, key(artist))) if source else None


class Source(Protocol):
    def read(self) -> list[str]: ...


@dataclass(frozen=True)
class JsonLinesSource:
    path: Path

    def read(self):
        return self.path.read_text(encoding="utf-8-sig").splitlines()


def pull(source, attempts, interval, failure):
    if not 1 <= attempts <= 10 or not math.isfinite(interval) or not 0 <= interval <= 60:
        raise ValueError("重试次数需为 1–10，间隔需为 0–60 秒")
    for attempt in range(1, attempts + 1):
        try:
            return source.read()
        except (OSError, UnicodeError) as exc:
            failure({"status": "source_read_error", "attempt": attempt, "error": type(exc).__name__})
            if attempt < attempts:
                time.sleep(interval)
    return None


def quarantine(db, row, observed_at, reason):
    db.execute(
        """INSERT INTO quarantine VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_url) DO UPDATE SET artist=excluded.artist,
           title=excluded.title, release_year=excluded.release_year,
           rights_status=excluded.rights_status, reason=excluded.reason, retrieved_at=excluded.retrieved_at""",
        (row["source_url"], row["artist"], row["title"], row["release_year"],
         row["rights_status"], reason, observed_at),
    )


def recheck_stored_rights(db, policy, observed_at, record, source_prefix=None, *, listed_artists_only=False):
    rows = db.execute("SELECT * FROM songs WHERE ? IS NULL OR substr(source_url, 1, length(?)) = ?",
                      (source_prefix, source_prefix, source_prefix)).fetchall()
    for row in rows:
        if listed_artists_only and key(row["artist"]) not in policy.artists:
            continue
        grant = policy.authorization(row["artist"], row["source_url"])
        if grant is None or grant.material_kind != row["material_kind"]:
            db.execute("DELETE FROM songs WHERE song_id = ?", (row["song_id"],))
            metadata = dict(row)
            metadata["rights_status"] = "unknown"
            quarantine(db, metadata, observed_at, "grant_removed")
            record({"status": "grant_removed", "source_url": row["source_url"]})
            continue
        uses = json.dumps(sorted(set(json.loads(row["allowed_uses"])) & grant.uses))
        if uses != row["allowed_uses"] or grant.evidence != row["rights_evidence"]:
            db.execute("UPDATE songs SET allowed_uses = ?, rights_evidence = ? WHERE song_id = ?",
                       (uses, grant.evidence, row["song_id"]))
            record({"status": "rights_reconciled", "source_url": row["source_url"], "allowed_uses": json.loads(uses)})


def process_row(db, policy, row, observed_at, *, work=None, allow_unknown_year=False):
    if not isinstance(row, dict):
        raise ValueError("记录须为对象")
    artist, title, url, year = (row.get(field) for field in ("artist", "title", "source_url", "release_year"))
    if not isinstance(artist, str) or not artist.strip() or not isinstance(title, str) or not title.strip():
        raise ValueError("缺少歌手或标题")
    if valid_https(url) is None or (type(year) is not int and not (allow_unknown_year and year is None)):
        raise ValueError("需要带 HTTPS 来源 URL 及整数发行年")
    if key(artist) not in policy.artists:
        return {"status": "artist_out_of_scope", "source_url": url}
    if year is not None and not 2010 <= year <= 2026:
        return {"status": "release_year_out_of_scope", "source_url": url}
    rights_status = row.get("rights_status", "unknown")
    if rights_status not in ("authorized", "unknown", "denied"):
        raise ValueError("rights_status 必须为 authorized、unknown 或 denied")
    grant = policy.authorization(artist, url)
    uses = read_uses(row.get("allowed_uses", []))
    allowed = uses & grant.uses if grant and rights_status == "authorized" else set()
    safe_row = {"artist": artist.strip(), "title": title.strip(), "source_url": url, "release_year": year,
                "rights_status": rights_status if rights_status == "denied" or allowed else "unknown"}
    if "store" not in allowed:
        db.execute("DELETE FROM songs WHERE source_url = ?", (url,))
        quarantine(db, safe_row, observed_at, "storage_rights_missing")
        return {"status": "quarantined", "source_url": url, "reason": "storage_rights_missing"}
    variant = VERSION_SUFFIX.search(title.strip())
    if variant is not None and work is None:
        quarantine(db, safe_row, observed_at, "alternate_version")
        return {"status": "alternate_version", "source_url": url, "variant": variant[1]}
    raw = row.get("lyrics")
    if not isinstance(raw, str):
        raise ValueError("已授权记录需要歌词文本")
    lyrics, changes = clean_lyrics(raw)
    if not lyrics:
        quarantine(db, safe_row, observed_at, "empty_after_cleaning")
        return {"status": "empty_after_cleaning", "source_url": url, "cleaning": changes}
    digest = hashlib.sha256(lyrics.encode("utf-8")).hexdigest()
    song_id = work_id(artist, title) if work is None else work
    existing = db.execute("SELECT song_id, source_url, content_hash FROM songs WHERE song_id = ? OR source_url = ?",
                          (song_id, url)).fetchone()
    if existing and (existing["source_url"] != url or existing["song_id"] != song_id):
        status = "duplicate_work" if existing["content_hash"] == digest else "version_conflict"
        quarantine(db, safe_row, observed_at, status)
        return {"status": status, "source_url": url, "existing_song_id": existing["song_id"]}
    matching = db.execute("SELECT song_id FROM songs WHERE content_hash = ? AND song_id <> ?",
                          (digest, song_id)).fetchone()
    if matching:
        quarantine(db, safe_row, observed_at, "duplicate_content")
        return {"status": "duplicate_content", "source_url": url, "existing_song_id": matching["song_id"]}
    db.execute(
        """INSERT INTO songs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(song_id) DO UPDATE SET
           artist=excluded.artist, title=excluded.title, release_year=excluded.release_year,
           retrieved_at=excluded.retrieved_at, rights_status=excluded.rights_status,
           allowed_uses=excluded.allowed_uses, rights_evidence=excluded.rights_evidence,
           lyrics=excluded.lyrics, content_hash=excluded.content_hash,
           quality_status=excluded.quality_status, material_kind=excluded.material_kind, cleaning=excluded.cleaning""",
        (song_id, safe_row["artist"], safe_row["title"], year, url, observed_at, "authorized",
         json.dumps(sorted(allowed)), grant.evidence, lyrics, digest, "needs_review", grant.material_kind,
         json.dumps(changes)),
    )
    db.execute("DELETE FROM quarantine WHERE source_url = ?", (url,))
    status = "inserted"
    if existing:
        status = "unchanged_content" if existing["content_hash"] == digest else "updated_content"
    return {"status": status, "source_url": url, "song_id": song_id, "cleaning": changes}


def collect(source, policy, db_path, report, attempts, interval):
    counts = Counter()
    observed_at = utc_now()
    report.parent.mkdir(parents=True, exist_ok=True)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with report.open("x", encoding="utf-8") as evidence:
        def record(result):
            counts[result["status"]] += 1
            evidence.write(json.dumps(result, ensure_ascii=False) + "\n")
            evidence.flush()

        lines = pull(source, attempts, interval, record)
        if lines is None and not db_path.exists():
            return None
        with closing(sqlite3.connect(db_path)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA secure_delete = ON")
            db.executescript(SCHEMA)
            with db:
                db.execute("BEGIN IMMEDIATE")
                recheck_stored_rights(db, policy, observed_at, record)
                for number, line in enumerate(lines or (), start=1):
                    if not line.strip():
                        continue
                    try:
                        row = json.loads(line)
                    except ValueError:
                        record({"line": number, "status": "invalid_row", "reason": "JSON 格式无效"})
                        continue
                    try:
                        result = process_row(db, policy, row, observed_at)
                    except ValueError as exc:
                        record({"line": number, "status": "invalid_row", "reason": str(exc)})
                    else:
                        record({"line": number, **result})
            totals = dict(db.execute("SELECT material_kind, count(*) FROM songs GROUP BY material_kind"))
            summary = {
                "observed_at": observed_at,
                "outcomes": dict(counts),
                "real_works": totals.get("real", 0),
                "synthetic_records": totals.get("synthetic", 0),
                "quarantine_count": db.execute("SELECT count(*) FROM quarantine").fetchone()[0],
            }
            evidence.write(json.dumps({"summary": summary}, ensure_ascii=False) + "\n")
            return summary if lines is not None else None
