from __future__ import annotations

import html
import re
import sqlite3

_TOKEN = re.compile(r'"([^"]*)"|(\S+)')
_HAS_WORD_CHAR = re.compile(r"\w", re.UNICODE)

MARK_OPEN, MARK_CLOSE = "\x02", "\x03"


def _terms(query: str) -> list[tuple[str, bool]]:
    """Split a query into (text, is_phrase). Drops tokens with no letters or digits."""
    out: list[tuple[str, bool]] = []
    for m in _TOKEN.finditer(query):
        phrase, word = m.group(1), m.group(2)
        text = (phrase if phrase is not None else word).replace('"', " ").strip()
        if text and _HAS_WORD_CHAR.search(text):
            out.append((text, phrase is not None))
    return out


def build_match(query: str) -> str | None:
    """Turn what a person typed into a safe FTS5 expression.

    Every term is quoted so characters like - : ( ) can never be read as FTS5 operators.
    Terms are ANDed together, "double quotes" keep a phrase together, and the last word
    is a prefix match so results appear while typing.
    """
    terms = _terms(query)
    if not terms:
        return None
    parts = [f'"{text}"' for text, _ in terms]
    if not terms[-1][1]:
        parts[-1] += "*"
    return " ".join(parts)


def _like_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _format_snippet(raw: str) -> str:
    flat = " ".join(raw.split())
    return html.escape(flat).replace(MARK_OPEN, "<mark>").replace(MARK_CLOSE, "</mark>")


def _folder_filter(folder: str) -> tuple[str, list[str]]:
    if not folder:
        return "", []
    return " AND (d.folder = ? OR d.folder LIKE ? ESCAPE '\\')", [folder, _like_escape(folder) + "/%"]


def search_documents(
    conn: sqlite3.Connection, query: str, folder: str = "", max_pages: int = 3000
) -> list[dict]:
    """Return one entry per matching document, best match first.

    Each entry has the document row plus the best-matching page and a highlighted snippet.
    Documents whose path matches every search word are listed first.
    """
    match = build_match(query)
    if match is None:
        return []
    scope_sql, scope_args = _folder_filter(folder)

    try:
        rows = conn.execute(
            f"""
            SELECT p.doc_id AS doc_id, p.page AS page,
                   snippet(pages_fts, 0, char(2), char(3), '…', 24) AS snip
            FROM pages_fts
            JOIN pages p ON p.id = pages_fts.rowid
            JOIN documents d ON d.id = p.doc_id
            WHERE pages_fts MATCH ?{scope_sql}
            ORDER BY bm25(pages_fts)
            LIMIT ?
            """,
            [match, *scope_args, max_pages],
        ).fetchall()
    except sqlite3.OperationalError:
        rows = []

    hits: dict[int, dict] = {}
    for r in rows:
        hit = hits.get(r["doc_id"])
        if hit is None:
            hits[r["doc_id"]] = {
                "page": r["page"],
                "snippet": _format_snippet(r["snip"]),
                "matches": 1,
                "name_match": False,
            }
        else:
            hit["matches"] += 1

    words = [text.lower() for text, _ in _terms(query)]
    name_ids: list[int] = []
    if words:
        cond = " AND ".join(["d.path LIKE ? ESCAPE '\\'"] * len(words))
        name_rows = conn.execute(
            f"SELECT d.id FROM documents d WHERE {cond}{scope_sql} ORDER BY d.path LIMIT 300",
            [f"%{_like_escape(w)}%" for w in words] + scope_args,
        ).fetchall()
        name_ids = [r["id"] for r in name_rows]

    for doc_id in name_ids:
        if doc_id in hits:
            hits[doc_id]["name_match"] = True
        else:
            hits[doc_id] = {"page": None, "snippet": None, "matches": 0, "name_match": True}

    name_first = [i for i in hits if hits[i]["name_match"] and hits[i]["matches"]]
    name_only = [i for i in name_ids if hits[i]["matches"] == 0]
    content_only = [i for i in hits if not hits[i]["name_match"]]
    ordered = name_first + name_only + content_only

    docs: dict[int, sqlite3.Row] = {}
    for start in range(0, len(ordered), 500):
        chunk = ordered[start : start + 500]
        marks = ",".join("?" * len(chunk))
        for row in conn.execute(f"SELECT * FROM documents WHERE id IN ({marks})", chunk):
            docs[row["id"]] = row

    return [{"row": docs[i], **hits[i]} for i in ordered if i in docs]


def matching_pages(conn: sqlite3.Connection, doc_id: int, query: str, limit: int = 60) -> list[dict]:
    match = build_match(query)
    if match is None:
        return []
    try:
        rows = conn.execute(
            """
            SELECT p.page AS page,
                   snippet(pages_fts, 0, char(2), char(3), '…', 24) AS snip
            FROM pages_fts
            JOIN pages p ON p.id = pages_fts.rowid
            WHERE pages_fts MATCH ? AND p.doc_id = ?
            ORDER BY p.page
            LIMIT ?
            """,
            (match, doc_id, limit),
        ).fetchall()
    except sqlite3.OperationalError:
        return []
    return [{"page": r["page"], "snippet": _format_snippet(r["snip"])} for r in rows]
