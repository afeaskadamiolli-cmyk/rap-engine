import json
import re
import sqlite3
from collections import Counter
from contextlib import contextmanager
from urllib.parse import urlsplit

from .language import Mandarin, concepts, features, normalized, rhyme_match, terms


INDEX_SCHEMA = """
CREATE TABLE IF NOT EXISTS lyric_index (
    song_id TEXT PRIMARY KEY REFERENCES songs(song_id),
    content_hash TEXT NOT NULL,
    analyzer TEXT NOT NULL,
    payload TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS lyric_index_delete AFTER DELETE ON songs BEGIN
    DELETE FROM lyric_index WHERE song_id=OLD.song_id;
END;
CREATE TRIGGER IF NOT EXISTS lyric_index_change
AFTER UPDATE OF content_hash, allowed_uses, material_kind, rights_status ON songs
WHEN OLD.content_hash <> NEW.content_hash OR OLD.allowed_uses <> NEW.allowed_uses
    OR OLD.material_kind <> NEW.material_kind OR OLD.rights_status <> NEW.rights_status
BEGIN
    DELETE FROM lyric_index WHERE song_id=OLD.song_id;
END;
"""

INDEXABLE = """
    s.rights_status = 'authorized'
    AND EXISTS (SELECT 1 FROM json_each(s.allowed_uses) WHERE value = 'local_retrieval')
    AND (s.material_kind = 'real' OR ?)
"""

METADATA = "s.song_id, s.artist, s.title, s.source_url, s.rights_evidence, s.allowed_uses, s.material_kind"
MATCH_WEIGHT = {"multi": 3, "single": 2, "near": 1, None: 0}
OVERLAP_LENGTH = 10
ANALYZER_VERSION = "raplyrics-features-v1"


@contextmanager
def open_corpus(path, writable=False):
    mode = "rw" if writable else "ro"
    db = sqlite3.connect(f"{path.resolve().as_uri()}?mode={mode}", uri=True)
    db.row_factory = sqlite3.Row
    try:
        yield db
    finally:
        db.close()


def refresh_index(path, include_synthetic=False, rebuild=False):
    mandarin = Mandarin()
    analyzer = f"{ANALYZER_VERSION}:{mandarin.backend}"
    counts = Counter()
    with open_corpus(path, writable=True) as db:
        db.execute("PRAGMA secure_delete = ON")
        db.executescript(INDEX_SCHEMA)
        with db:
            db.execute("BEGIN IMMEDIATE")
            if rebuild:
                counts["removed"] += db.execute("DELETE FROM lyric_index").rowcount
            counts["removed"] += db.execute(
                f"""DELETE FROM lyric_index
                    WHERE song_id NOT IN (SELECT s.song_id FROM songs s WHERE {INDEXABLE})""",
                (include_synthetic,),
            ).rowcount
            rows = db.execute(
                f"""SELECT s.song_id, s.lyrics, s.content_hash, i.content_hash as indexed_hash, i.analyzer
                    FROM songs s LEFT JOIN lyric_index i USING(song_id) WHERE {INDEXABLE}""",
                (include_synthetic,),
            ).fetchall()
            for row in rows:
                if row["content_hash"] == row["indexed_hash"] and row["analyzer"] == analyzer:
                    counts["unchanged"] += 1
                    continue
                payload = json.dumps(features(row["lyrics"], mandarin), ensure_ascii=False)
                db.execute(
                    """INSERT INTO lyric_index (song_id, content_hash, analyzer, payload) VALUES (?, ?, ?, ?)
                       ON CONFLICT(song_id) DO UPDATE SET content_hash=excluded.content_hash,
                       analyzer=excluded.analyzer, payload=excluded.payload""",
                    (row["song_id"], row["content_hash"], analyzer, payload),
                )
                counts["indexed"] += 1
    return {"analyzer": analyzer, "total": len(rows),
            **{name: counts[name] for name in ("indexed", "unchanged", "removed")}}


def read_index(path, include_synthetic=False, required_use=None):
    with open_corpus(path) as db:
        rows = db.execute(
            f"""SELECT {METADATA}, i.payload, i.analyzer
                FROM lyric_index i JOIN songs s ON s.song_id=i.song_id AND s.content_hash=i.content_hash
                WHERE {INDEXABLE}
                AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(s.allowed_uses) WHERE value = ?))
                ORDER BY s.song_id""",
            (include_synthetic, required_use, required_use),
        ).fetchall()
    return rows


def read_allowed_lyrics(path, include_synthetic=False):
    with open_corpus(path) as db:
        return db.execute(
            f"SELECT s.song_id, s.source_url, s.lyrics FROM songs s WHERE {INDEXABLE} ORDER BY s.song_id",
            (include_synthetic,),
        ).fetchall()


def search(path, *, query="", rhyme="", limit=5, mode="all", include_synthetic=False,
           required_use=None):
    if not 1 <= limit <= 30:
        raise ValueError("limit 必须在 1–30 之间")
    if mode not in {"all", "keyword", "semantic", "rhyme"}:
        raise ValueError("未知检索模式")
    query = query.strip()
    query_terms = terms(query) if mode in {"keyword", "all"} else set()
    query_concepts = concepts(query) if mode in {"semantic", "all"} else set()
    target = Mandarin().endings(rhyme) if mode in {"rhyme", "all"} and rhyme.strip() else ()
    if rhyme.strip() and mode in {"rhyme", "all"} and not target:
        raise ValueError("无法识别韵脚，可尝试输入拼音声韵或安装 pypinyin 后重建索引")
    if not query_terms and not query_concepts and not target:
        return []
    output = []
    for row in read_index(path, include_synthetic, required_use):
        data = json.loads(row["payload"])
        keyword_hits = query_terms.intersection(data["terms"])
        concept_hits = query_concepts.intersection(
            feature["value"] for feature in data["features"] if feature["kind"] == "concept"
        )
        rhyme_hits = [
            (rhyme_match(target, ending), ending) for ending in data["rhyme_endings"]
        ] if target else []
        rhyme_type, ending = max(rhyme_hits, key=lambda hit: MATCH_WEIGHT[hit[0]], default=(None, None))
        if not rhyme_type:
            ending = None
        if mode == "rhyme" and not rhyme_type:
            continue
        if not (keyword_hits or concept_hits or rhyme_type):
            continue
        score = (len(keyword_hits) / max(len(query_terms), 1)) + len(concept_hits) + MATCH_WEIGHT[rhyme_type]
        source = {key: row[key] for key in ("song_id", "artist", "title", "source_url", "rights_evidence", "material_kind")}
        source["allowed_uses"] = json.loads(row["allowed_uses"])
        output.append({
            "source": source,
            "score": round(score, 6),
            "match": {"keywords": sorted(keyword_hits), "semantics": sorted(concept_hits),
                      "rhyme": rhyme_type, "ending": ending},
            "features": data["features"],
            "rhyme_coverage": data["rhyme_coverage"],
            "analyzer": row["analyzer"],
        })
    return sorted(output, key=lambda entry: -entry["score"])[:limit]


def normalized_line(line):
    return re.sub(r"[\W_]", "", normalized(line))


def substring_windows(text, width):
    return {text[i:i + width] for i in range(len(text) - width + 1)}


class Augmentation:
    def __init__(self, db_path, include_synthetic=False, enabled=True, limit=3, material_keys=None):
        self.db_path = db_path
        self.include_synthetic = include_synthetic
        self.enabled = enabled
        self.limit = limit
        self.material_keys = material_keys

    def build_context(self, task, provider):
        if not self.enabled:
            with open_corpus(self.db_path) as db:
                db.execute("SELECT 1 FROM songs LIMIT 1").fetchone()
            return {"enabled": False, "features": []}
        host = urlsplit(getattr(provider, "endpoint", "")).hostname
        local_provider = provider.name == "mock" or host in {"localhost", "127.0.0.1", "::1"}
        required_use = None if local_provider else "external_features"
        matches = search(
            self.db_path, query=" ".join([task.theme, task.attitude, task.context]),
            rhyme=task.rhyme, limit=self.limit, include_synthetic=self.include_synthetic,
            required_use=required_use,
        )
        selections = []
        for match in matches:
            source = match["source"]
            material = {
                "rhyme": match["match"]["ending"],
                "techniques": [item["value"] for item in match["features"] if item["kind"] == "technique"][:3],
                "imagery": [item["value"] for item in match["features"] if item["kind"] == "image"][:4],
                "slang": [item["value"] for item in match["features"] if item["kind"] == "slang"][:3],
                "concepts": [item["value"] for item in match["features"] if item["kind"] == "concept"][:4],
            }
            if self.material_keys is not None:
                material = {key: value for key, value in material.items() if key in self.material_keys}
            if any(material.values()):
                selections.append({"song_id": source["song_id"], "source_url": source["source_url"],
                                   "allowed_uses": source["allowed_uses"], "material": material})
        return {
            "enabled": True,
            "provider_host": host,
            "feature_permission": required_use or "local_retrieval",
            "features": selections,
        }

    def assess(self, candidates, task):
        mandarin = Mandarin()
        target = mandarin.endings(task.rhyme)
        case_texts = [normalized_line(candidate["text"]) for candidate in candidates]
        windows = [substring_windows(text, OVERLAP_LENGTH) for text in case_texts]
        reports = []
        for candidate in candidates:
            lines = [line for line in candidate["text"].splitlines() if line.strip()]
            finals = [mandarin.endings(line) for line in lines] if target else []
            reports.append({
                "rhyme": {"target": target, "matches": [rhyme_match(target, ending) for ending in finals]},
                "overlaps": [],
                "review_required": False,
            })
        for row in read_allowed_lyrics(self.db_path, self.include_synthetic):
            stored = normalized_line(row["lyrics"])
            stored_windows = substring_windows(stored, OVERLAP_LENGTH)
            complete_lines = {normalized_line(line) for line in row["lyrics"].splitlines()}
            complete_lines = {line for line in complete_lines if len(line) >= 6}
            for body, ngrams, info in zip(case_texts, windows, reports, strict=True):
                if ngrams.intersection(stored_windows) or any(line in body for line in complete_lines):
                    info["overlaps"].append({"song_id": row["song_id"], "source_url": row["source_url"]})
                    info["review_required"] = True
        return reports
