import json
import re
import sqlite3
from collections import Counter
from contextlib import closing
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from .corpus import (
    NETEASE_SONG_PREFIX, SCHEMA, TIMESTAMP, key, process_row, recheck_stored_rights, work_id,
)
from .evaluation import utc_now


MIN_FOLLOWERS = 300_000
LOCAL_USES = frozenset({"local_retrieval", "store"})
RECORDING_LABEL = (
    r"(?:live|remix|demo|remaster(?:ed)?|acoustic|现场|公演|伴奏|重制|混音|不插电|纯享|录音室|正式)"
)
VERSION_TAIL = re.compile(
    rf"\s*(?:[\[(]\s*{RECORDING_LABEL}(?:版|(?=[\s:：\])]))[^\])]*[\])]|"
    rf"[-–—·/]\s*{RECORDING_LABEL}(?:版)?)\s*$",
)


def artist_evidence(path):
    today = date.fromisoformat(utc_now()[:10])
    try:
        rows = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(rows, list):
            raise ValueError
        artists = {}
        for row in rows:
            identifier = row["artist_id"]
            name = row["artist"]
            followers = row["followers"]
            observed = date.fromisoformat(row["observed_on"])
            source = urlsplit(row["evidence"])
            if (
                type(identifier) is not int or identifier <= 0 or identifier in artists
                or not isinstance(name, str) or not name.strip()
                or type(followers) is not int or followers < 0
                or observed.isoformat() != row["observed_on"]
                or observed > today
                or source.scheme != "https" or not source.hostname
                or source.netloc.casefold() != source.hostname
            ):
                raise ValueError
            artists[identifier] = row
    except (ValueError, TypeError, KeyError, AttributeError) as exc:
        raise ValueError("艺人清单需包含唯一网易云艺人 ID、艺人名、粉丝数、核验日期及 HTTPS 证据") from exc
    return artists


def track_details(row):
    song = row["song_id"]
    artist = row["artist_id"]
    title = row["title"]
    year = row["release_year"]
    canonical = row.get("canonical_song_id")
    version = row.get("version")
    if (
        type(song) is not int or song <= 0 or type(artist) is not int or artist <= 0
        or type(year) is not int or not isinstance(title, str) or not title.strip()
        or canonical is not None and (type(canonical) is not int or canonical <= 0)
        or version not in (None, "original", "alternate")
    ):
        raise ValueError
    title = key(title)
    base = title
    while match := VERSION_TAIL.search(base):
        base = base[:match.start()].rstrip()
    if not base:
        raise ValueError
    identity = work_id("netease:canonical", str(canonical)) if canonical else work_id(f"netease:{artist}", base)
    if version == "original":
        priority = 0
    elif version == "alternate" or base != title:
        priority = 2
    else:
        priority = 1
    return priority, year, song, identity


def read_lrc(directory, filename, reserved):
    path = Path(filename)
    if path.is_absolute() or path.drive or path.suffix.casefold() not in {".lrc", ".txt"}:
        raise ValueError("歌词路径需为清单目录下的相对 LRC/TXT 路径")
    path = (directory / path).resolve()
    if not path.is_relative_to(directory) or path in reserved:
        raise ValueError("歌词路径指向清单目录外或其他导入文件")
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    return "\n".join(line for line in lines if not TIMESTAMP.sub("", line).lstrip().startswith("♪ "))


def collect_netease(manifest, artists_path, policy, db_path, report_path):
    artists = artist_evidence(artists_path)
    directory = manifest.resolve().parent
    counts = Counter()
    seen = set()
    tracks = []
    reserved = {path.resolve() for path in (manifest, artists_path, db_path, report_path)}
    observed_at = utc_now()
    report_path.parent.mkdir(parents=True, exist_ok=True)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with (manifest.open(encoding="utf-8-sig") as entries,
          report_path.open("x", encoding="utf-8") as report,
          closing(sqlite3.connect(db_path)) as db):
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA secure_delete = ON")
        db.executescript(SCHEMA)

        def record(status, **details):
            counts[status] += 1
            report.write(json.dumps({"status": status, **details}, ensure_ascii=False) + "\n")

        for number, line in enumerate(entries, start=1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                priority, year, song, work = track_details(row)
            except (ValueError, TypeError, KeyError, AttributeError):
                record("invalid_manifest_row", line=number)
                continue
            tracks.append((priority, year, song, number, work, row))

        with db:
            db.execute("BEGIN IMMEDIATE")
            recheck_stored_rights(
                db, policy, observed_at, lambda event: record(**event), source_prefix=NETEASE_SONG_PREFIX,
                listed_artists_only=True,
            )
            for _, year, song, number, work, row in sorted(tracks):
                url = NETEASE_SONG_PREFIX + str(song)
                artist = artists.get(row["artist_id"])
                audit = {"line": number, "source_url": url, "artist_id": row["artist_id"],
                         "title": row["title"], "work_id": work, "version": row.get("version")}
                if artist is None or artist["followers"] <= MIN_FOLLOWERS:
                    record("fan_threshold_unverified" if artist is None else "fan_threshold_not_met", **audit)
                    continue
                audit.update(followers=artist["followers"], followers_observed_on=artist["observed_on"],
                             followers_evidence=artist["evidence"])
                if row.get("is_chinese_rap") is not True or not 2010 <= year <= 2026:
                    record("track_out_of_scope", **audit)
                    continue
                name = artist["artist"]
                grant = policy.authorization(name, url)
                if (row.get("rights_status") != "authorized" or grant is None or grant.material_kind != "real"
                        or not LOCAL_USES <= grant.uses):
                    record("authorization_missing", **audit)
                    continue
                if song in seen:
                    record("duplicate_song_id", **audit)
                    continue
                if db.execute("SELECT 1 FROM songs WHERE song_id = ? AND source_url <> ?", (work, url)).fetchone():
                    record("alternate_recording", **audit)
                    continue
                try:
                    lyrics = read_lrc(directory, row["lyric_file"], reserved)
                    decision = process_row(
                        db, policy, {"artist": name, "title": row["title"], "source_url": url, "release_year": year,
                                     "lyrics": lyrics, "rights_status": "authorized", "allowed_uses": sorted(LOCAL_USES)},
                        observed_at, work=work,
                    )
                except (OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
                    record("invalid_lyric_file", **audit, error=type(exc).__name__)
                    continue
                if decision["status"] != "empty_after_cleaning":
                    seen.add(song)
                record(**{**audit, **decision})

        stored = db.execute(
            "SELECT count(*) FROM songs WHERE substr(source_url, 1, ?) = ? AND material_kind = 'real'",
            (len(NETEASE_SONG_PREFIX), NETEASE_SONG_PREFIX),
        ).fetchone()[0]
        summary = {"observed_at": observed_at, "netease_works": stored, "outcomes": dict(counts)}
        report.write(json.dumps({"summary": summary}, ensure_ascii=False) + "\n")
    return summary
