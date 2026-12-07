import hashlib
import json
import os
import re
import sqlite3
import unicodedata
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from .corpus import NETEASE_SONG_PREFIX, SCHEMA, Policy, process_row, work_id
from .evaluation import utc_now
from .netease import LOCAL_USES
from .retrieval import open_corpus, refresh_index


ARTISTS = {
    1132392: "马思唯",
    14925064: "MULA SAKEE",
    12198387: "Asen",
    12371041: "Vinz-T",
    1203045: "艾热 AIR",
    12127362: "GALI",
    49141872: "Top Barry",
    12563131: "Rapeter",
}
APPLICATION_ID = int.from_bytes(b"RANE", "big")

# The export manifest hashes the normalized original text after removing LRC metadata.
EXPORT_TIMESTAMP = re.compile(r"^(?:\[\d+:\d+(?:[.:]\d+)?(?:-\d+)?\])+\s*")
EXPORT_HEADER = re.compile(r"^\[(?:ar|ti|al|by|offset|re|ve|au|length):.*\]$", re.I)
EXPORT_NO_LYRIC = re.compile(
    r"(?:(?:此歌曲为(?:没有填词的)?|本歌曲为(?:没有填词的)?)?纯音乐(?:[，, ]*(?:敬请|请您|请)?欣赏)?|"
    r"暂无歌词|无歌词|纯音乐，请欣赏！|instrumental|no lyrics(?: available)?)[。.!！ ]*",
    re.I,
)
EXPORT_CREDIT = re.compile(
    r"^(?:作[词曲]|词曲|词|曲|编曲|制作(?:人)?|混音(?:师)?|监制|采样|录音(?:师)?|"
    r"母带(?:处理|工程师)?|出品(?:方|人|公司)?|发行(?:方|人|公司)?|企划|统筹|演唱|和声|吉他|贝斯|"
    r"词曲创作|声乐制作|制作公司|联合制作|艺人|"
    r"lyrics by|written by|composed by|produced by|prod\.?|mixed by|mastered by|recorded by)\s*[:：/]", re.I
)


def verified_lyrics(path, expected_hash):
    lines = []
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = unicodedata.normalize("NFKC", EXPORT_TIMESTAMP.sub("", raw.strip())).strip()
        if line and not (EXPORT_HEADER.fullmatch(line) or EXPORT_CREDIT.match(line)
                         or EXPORT_NO_LYRIC.fullmatch(line)):
            lines.append(line)
    compact = "".join(char for char in "".join(lines).casefold() if char.isalnum())
    actual_hash = hashlib.sha256(compact.encode("utf-8")).hexdigest()
    if not compact or actual_hash != expected_hash:
        raise ValueError("歌词的内容哈希与导出清单不符")
    return "\n".join(lines)


def positive_ids(values):
    if not isinstance(values, list) or any(type(value) is not int or value <= 0 for value in values):
        raise ValueError("ID 需为正整数列表")
    unique = set(values)
    if not unique or len(values) != len(unique):
        raise ValueError("ID 列表为空或含重复")
    return unique


def import_works(db, works, manifest_directory, lyrics_directory, policy):
    input_paths, source_hashes, recording_ids = set(), set(), set()
    unknown_years = 0
    observed_at = utc_now()
    for position, entry in enumerate(works, start=1):
        try:
            song_id = entry["song_id"]
            source_url = NETEASE_SONG_PREFIX + str(song_id)
            recordings = positive_ids(entry["recording_ids"])
            performers = positive_ids(entry["artist_ids"])
            if type(song_id) is not int or song_id not in recordings or source_url != entry["source_url"]:
                raise ValueError("网易云来源与保留的录音 ID 不符")
            if not performers <= ARTISTS.keys():
                raise ValueError("艺人超出已确认范围")
            relative_path = Path(entry["file"])
            path = (manifest_directory / relative_path).resolve()
            if (relative_path.is_absolute() or relative_path.drive
                    or not path.is_relative_to(lyrics_directory) or path.suffix.casefold() != ".lrc"):
                raise ValueError("歌词文件须位于清单目录的 lyrics 子目录中")
            content_hash = entry["content_hash"]
            if path in input_paths or content_hash in source_hashes or recordings & recording_ids:
                raise ValueError("清单中有重复文件、歌词哈希或录音 ID")
            artist = next((
                ARTISTS[credit["id"]] for credit in entry["credits"]
                if type(credit["id"]) is int and credit["id"] in performers
            ), None)
            grant = policy.authorization(artist, source_url) if artist else None
            if grant is None or grant.material_kind != "real" or not LOCAL_USES <= grant.uses:
                raise ValueError("保留录音的名单内署名缺少本地存储和检索依据")

            lyrics = verified_lyrics(path, content_hash)
            decision = process_row(
                db,
                policy,
                {
                    "artist": artist,
                    "title": entry["title"],
                    "source_url": source_url,
                    "release_year": entry["release_year"],
                    "lyrics": lyrics,
                    "rights_status": "authorized",
                    "allowed_uses": sorted(LOCAL_USES),
                },
                observed_at,
                work=work_id("netease:export", str(min(recordings))),
                allow_unknown_year=True,
            )
            if decision["status"] != "inserted":
                raise ValueError(f"作品未入库（{decision['status']}）")
        except (KeyError, TypeError, OSError, ValueError) as exc:
            identifier = entry.get("song_id", "未知") if isinstance(entry, dict) else "未知"
            raise ValueError(f"导出清单第 {position} 首（ID {identifier}）：{exc}") from exc
        input_paths.add(path)
        source_hashes.add(content_hash)
        recording_ids.update(recordings)
        unknown_years += entry["release_year"] is None
    return unknown_years


def build_netease_corpus(manifest_path, policy_path, db_path):
    manifest_path, policy_path, db_path = (path.resolve() for path in (manifest_path, policy_path, db_path))
    export_directory = (manifest_path.parent / "lyrics").resolve()
    if (len({manifest_path, policy_path, db_path}) != 3
            or export_directory == manifest_path.parent or not export_directory.is_relative_to(manifest_path.parent)
            or db_path.is_relative_to(export_directory)):
        raise ValueError("清单、授权依据、原始文件和数据库需使用独立路径")
    payload = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    try:
        works = payload["works"]
        count = payload["summary"]["works_with_lyrics"]
        if not isinstance(works, list) or type(count) is not int or not works or count != len(works):
            raise ValueError
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError("导出清单作品数无效") from exc
    policy = Policy.load(policy_path)

    db_path.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".netease-", dir=db_path.parent) as directory:
        snapshot = Path(directory) / "corpus.sqlite"
        with closing(sqlite3.connect(snapshot)) as db:
            db.row_factory = sqlite3.Row
            db.execute(f"PRAGMA application_id = {APPLICATION_ID}")
            db.executescript(SCHEMA)
            with db:
                unknown_years = import_works(db, works, manifest_path.parent, export_directory, policy)
        index = refresh_index(snapshot)
        with open_corpus(snapshot) as db:
            if db.execute("PRAGMA quick_check").fetchone()[0] != "ok" or index["total"] != count:
                raise ValueError("检索库完整性校验失败")
        if db_path.exists():
            with open_corpus(db_path) as db:
                if db.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID:
                    raise ValueError("目标已存在且并非由本命令创建的独立网易云语料库")
        os.replace(snapshot, db_path)
    return {"works": count, "release_year_unknown": unknown_years, "index": index, "db": str(db_path)}
