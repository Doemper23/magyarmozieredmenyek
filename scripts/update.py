#!/usr/bin/env python3
"""MME adatfrissítő.

1. Lekéri a filmforgalmazok.hu WordPress médiatárának listáját (REST API).
2. Letölti a még fel nem dolgozott heti / hétvégi Excel-táblákat,
   és periódusonként JSON-ba menti őket (data/parsed/...).
3. Letölti a legfrissebb bemutatónaptárat (Megjelenes) és minden idők
   toplistáját (AllTimeTop).
4. Összeállítja a frontend által használt adatfájlokat (site/data/*.json).

Futtatás:  python scripts/update.py            (inkrementális)
           python scripts/update.py --rebuild  (csak a site/data újraépítése)
"""
from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl
import xlrd

ROOT = Path(__file__).resolve().parent.parent
PARSED = ROOT / "data" / "parsed"
SITE_DATA = ROOT / "site" / "data"
BASE = "https://filmforgalmazok.hu"
UA = "MME-data-updater/1.0 (+https://github.com/)"

KIND_RE = {
    "heti": re.compile(r"^heti-eredmenyek-(\d{8})-(\d{8})", re.I),
    "hetvegi": re.compile(r"^hetvegi-eredmenyek-(\d{8})-(\d{8})", re.I),
}
# Plakátok: a Dömetéka Supabase-projektjének mme-poster függvénye (a TMDb-kulcs ott van, titkos változóként).
POSTER_URL = "https://yykrimvaagjqqovkdjfo.supabase.co/functions/v1/mme-poster"
# nyilvános, böngészőbe való kulcs (ugyanaz, mint a domapp kapuban); a függvény maga nem igényel belépést
POSTER_APIKEY = "sb_publishable_K60mdX2e28vrwhjC7bgtDA_Dfn7NrY2"
POSTER_RETRY_DAYS = 30
MEGJ_RE = re.compile(r"^megjelenes-(\d{8})\.xlsx?$", re.I)
ALLTIME_RE = re.compile(r"^alltimetop-(\d{8})\.xlsx?$", re.I)


# --------------------------------------------------------------------------- utils
def ascii_fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c))


def http_get(url: str, retries: int = 4) -> bytes:
    last = None
    parts = urllib.parse.urlsplit(url)
    url = urllib.parse.urlunsplit(parts._replace(path=urllib.parse.quote(urllib.parse.unquote(parts.path))))
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1 + 2 * i)
    raise RuntimeError(f"Letöltés sikertelen: {url}: {last}")


def clean(v):
    if isinstance(v, str):
        v = v.replace("\xa0", " ").strip()
        v = re.sub(r"\s+", " ", v)
        return v or None
    return v


def num(v):
    v = clean(v)
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        return v
    try:
        return float(str(v).replace(" ", "").replace(",", "."))
    except ValueError:
        return None


def to_date(v, datemode=0):
    """Excel sorszám / datetime / 'YYYY.MM.DD.' -> 'YYYY-MM-DD'."""
    v = clean(v)
    if v is None:
        return None
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    if isinstance(v, (int, float)):
        if 20000 < v < 80000:
            try:
                return xlrd.xldate_as_datetime(v, datemode).date().isoformat()
            except Exception:  # noqa: BLE001
                return None
        return None
    m = re.match(r"(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})", str(v))
    if m:
        return f"{int(m[1]):04d}-{int(m[2]):02d}-{int(m[3]):02d}"
    return None


def ymd(s: str) -> str:
    return f"{s[:4]}-{s[4:6]}-{s[6:]}"


def read_rows(content: bytes, filename: str):
    """Egy munkafüzet lapjai: [(lapnév, [[cellák], ...]), ...] és datemode."""
    if filename.lower().endswith(".xlsx") or content[:2] == b"PK":
        wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=True)
        out = []
        for ws in wb.worksheets:
            out.append((ws.title, [list(r) for r in ws.iter_rows(values_only=True)]))
        return out, 0
    wb = xlrd.open_workbook(file_contents=content)
    return [(sh.name, [sh.row_values(i) for i in range(sh.nrows)]) for sh in wb.sheets()], wb.datemode


# --------------------------------------------------------------------------- media list
def fetch_media() -> list[dict]:
    """A teljes médiatár listája; az X-WP-TotalPages fejléc alapján lapoz."""
    items, page, total_pages = [], 1, 1
    while page <= total_pages:
        url = f"{BASE}/wp-json/wp/v2/media?per_page=100&page={page}&_fields=id,date,source_url"
        for i in range(5):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=60) as r:
                    total_pages = int(r.headers.get("X-WP-TotalPages") or total_pages)
                    batch = json.loads(r.read())
                break
            except Exception as e:  # noqa: BLE001
                if i == 4:
                    raise RuntimeError(f"Médiatár lekérése sikertelen ({page}. oldal): {e}") from e
                time.sleep(3 + 5 * i)
        items += batch
        page += 1
    return items


def classify(media: list[dict]):
    """Periódusonként a legutoljára feltöltött heti / hétvégi fájl, plusz a legfrissebb Megjelenes / AllTimeTop."""
    best: dict[tuple, dict] = {}
    megj, alltime = None, None
    for m in media:
        url = m["source_url"]
        fn = ascii_fold(urllib.parse.unquote(url.rsplit("/", 1)[1]))
        if fn.lower().endswith(".pdf"):
            continue
        for kind, rx in KIND_RE.items():
            mm = rx.match(fn)
            if mm:
                key = (kind, ymd(mm[1]))
                rec = {"kind": kind, "start": ymd(mm[1]), "end": ymd(mm[2]), "url": url,
                       "media_id": m["id"], "uploaded": m["date"]}
                if key not in best or rec["uploaded"] > best[key]["uploaded"]:
                    best[key] = rec
        if MEGJ_RE.match(fn) and (megj is None or m["date"] > megj["date"]):
            megj = m
        if ALLTIME_RE.match(fn) and (alltime is None or m["date"] > alltime["date"]):
            alltime = m
    return best, megj, alltime


# --------------------------------------------------------------------------- toplist parser
def parse_toplist(content: bytes, filename: str) -> list[dict]:
    sheets, datemode = read_rows(content, filename)
    _, rows = sheets[0]
    # fejléc keresése: 'Original Title' a B oszlopban
    hdr = None
    for i, r in enumerate(rows[:10]):
        if len(r) > 1 and isinstance(r[1], str) and "original title" in r[1].lower():
            hdr = i
            break
    if hdr is None:
        raise ValueError("nem található fejléc")
    out = []
    for r in rows[hdr + 2:]:
        r = list(r) + [None] * 13
        label = clean(r[1])
        if isinstance(label, str) and label.upper() in ("TOTAL", "ÖSSZESEN"):
            break
        if not label or (isinstance(label, str) and label.upper().startswith("TOP ")):
            continue
        rev = num(r[7])
        if rev is None:
            continue  # nem érkezett adat
        out.append({
            "orig": str(label),
            "hu": str(clean(r[2]) or label),
            "release": to_date(r[3], datemode),
            "dist": str(clean(r[4]) or ""),
            "screens": num(r[5]),
            "week": num(r[6]),
            "rev": rev,
            "adm": num(r[8]),
            "prev": num(r[9]),
            "cum_rev": num(r[11]),
            "cum_adm": num(r[12]),
        })
    out.sort(key=lambda x: -(x["rev"] or 0))
    for i, x in enumerate(out, 1):
        x["rank"] = i
    return out


# --------------------------------------------------------------------------- releases parser
def parse_releases(content: bytes, filename: str, today: str) -> list[dict]:
    sheets, datemode = read_rows(content, filename)
    _, rows = sheets[0]
    out, cur = [], None
    for r in rows[2:]:
        r = list(r) + [None] * 10
        d = to_date(r[1], datemode) if isinstance(r[1], (int, float, dt.date)) else None
        if d:
            cur = d
        title = clean(r[2])
        if not title or not cur:
            continue
        rating = re.findall(r"\(([^)]*)\)", str(title))
        base = re.sub(r"\s*\([^)]*\)", "", str(title)).strip()
        out.append({
            "date": cur,
            "orig": base,
            "hu": clean(r[3]) or None,
            "dist": clean(r[4]) or "",
            "genre": clean(r[5]) or "",
            "imdb": clean(r[6]) or None,
            "tags": [t for t in rating if t],
        })
    since = (dt.date.fromisoformat(today) - dt.timedelta(days=7)).isoformat()
    return [x for x in out if x["date"] >= since]


# --------------------------------------------------------------------------- all time parser
def parse_alltime(content: bytes, filename: str) -> list[dict]:
    sheets, datemode = read_rows(content, filename)
    _, rows = sheets[0]
    best: dict[tuple, dict] = {}
    for r in rows[2:]:
        r = list(r) + [None] * 9
        title, rev = clean(r[1]), num(r[5])
        if not title or not rev:
            continue
        rel = to_date(r[4], datemode)
        rec = {"hu": str(title), "orig": str(clean(r[2]) or ""), "dist": str(clean(r[3]) or ""),
               "release": rel, "rev": rev, "adm": num(r[6])}
        k = (rec["hu"], rel)
        if k not in best or rev > best[k]["rev"]:
            best[k] = rec  # a forrásban előfordulnak duplikált sorok
    return sorted(best.values(), key=lambda x: -x["rev"])[:250]


# --------------------------------------------------------------------------- normalisation
DIST_ALIASES = {
    # kulcs: ékezet nélküli, kisbetűs, cégforma nélküli név
    "uip duna": "UIP", "uip duna film": "UIP", "uip-duna": "UIP", "uip": "UIP",
    "forum": "Forum", "forum hungary": "Forum",
    "intercom": "InterCom",
    "mozinet": "MoziNet",
    "ads": "ADS", "ads service": "ADS",
    "vertigo": "Vertigo", "vertigo media": "Vertigo",
    "budapest film": "Budapest Film",
    "cinetel": "Cinetel Media Distribution", "cinetel media distribution": "Cinetel Media Distribution",
    "prorom": "Prorom",
    "bbm": "Big Bang Media", "big bang media": "Big Bang Media",
    "kedd": "KEDD", "megafilm": "MegaFilm", "pannonia": "Pannonia", "pannonia ent.": "Pannonia",
    "pannonia ent": "Pannonia", "pannonia entertainment": "Pannonia",
    "cinesuper": "CineSuper", "szinfolt film": "Színfolt Film", "juno11": "JUNO11", "juno11 pictures": "JUNO11",
    "cinefilco": "CinefilCo", "cirko film": "Cirko Film", "rozsa film": "Rózsa Film",
    "piece of magic entertainment": "Piece of Magic Entertainment",
    "one piece magic entertainment": "Piece of Magic Entertainment",
}


def norm_dist(d: str) -> str:
    raw = re.sub(r"\s+", " ", (d or "").strip())
    if not raw:
        return "ismeretlen"
    key = ascii_fold(raw).lower()
    key = re.sub(r"[ ,]*\b(kft|zrt|bt)\b\.?$", "", key).strip()
    return DIST_ALIASES.get(key, raw)


# A forrás átírta a címet vagy a bemutató évét. Az összesített bevétel, a cím és a forgalmazó alapján
# hétről hétre ellenőrizve ugyanaz a film: hibás kulcs → megmaradó kulcs.
SAME_FILM = {
    "akut|2016-09-22": "kut|2016-09-22",
    "valerian|2017-07-20": "valerianandthecityofathousandplanets|2017-07-20",
    "chihiroszellemorszagban|2025-02-13": "spiritedaway|2025-02-13",
    "tadeojones2elsecretodelreymidas|2017-01-04": "tadeojones2elsecretodelreymidas|2018-01-04",
    "mirainomirai|2018-08-16": "mirainomirai|2018-12-27",
    "andrasidan|2021-05-20": "theotherside|2021-07-08",
    "mynameisthomas|2018-09-20": "mynameisthomasilmionomeethomas|2018-10-04",
}


def fix_title(t: str) -> str:
    """A számcímek az Excelből törtként jönnek: 1917.0 → 1917."""
    return re.sub(r"^(\d+)\.0$", r"\1", t)


def split_from(t: str) -> tuple[str, str | None]:
    """Az eltérő kezdőnap a címbe írva érkezik: „Jumanji 12.23-tól” → cím + címke."""
    m = re.match(r"(.+?)\s+(\d{1,2}\.\d{1,2}\.?-t[óő]l)$", t or "")
    return (m[1], m[2]) if m else (t, None)


def norm_title(t: str) -> str:
    t = ascii_fold(t or "").lower()
    t = re.sub(r"\(\d+e?\)|\(art\)", "", t)
    return re.sub(r"[^a-z0-9]+", "", t)


# --------------------------------------------------------------------------- build
def fetch_posters(films: dict[str, dict], order: list[str]) -> dict:
    """Hiányzó plakátok lekérése (gyorsítótár: data/posters.json). Hiba esetén csendben kihagyja."""
    path = ROOT / "data" / "posters.json"
    cache = json.loads(path.read_text("utf-8")) if path.exists() else {}
    today = dt.date.today()
    todo = []
    for k in order:  # a legújabb filmek elöl
        c = cache.get(k)
        if c and (c.get("p") or (today - dt.date.fromisoformat(c["at"])).days < POSTER_RETRY_DAYS):
            continue
        f = films[k]
        y = int(f["release"][:4]) if f["release"] else None
        todo.append({"k": k, "t": f["orig"], "h": f["hu"], "y": y})
    if not todo:
        return cache
    print(f"Plakát keresése: {len(todo)} film")
    got = 0
    for i in range(0, len(todo), 40):
        batch = todo[i:i + 40]
        try:
            req = urllib.request.Request(
                POSTER_URL, data=json.dumps({"items": batch}).encode(), method="POST",
                headers={"Content-Type": "application/json", "apikey": POSTER_APIKEY,
                         "Authorization": f"Bearer {POSTER_APIKEY}", "User-Agent": UA})
            with urllib.request.urlopen(req, timeout=150) as r:
                res = json.loads(r.read()).get("results", {})
        except Exception as e:  # noqa: BLE001
            print(f"  plakátkeresés kihagyva: {e}", file=sys.stderr)
            break
        for it in batch:
            if it["k"] in res:
                h = res[it["k"]]
                cache[it["k"]] = {"id": h["id"], "p": h["p"], "at": today.isoformat()} if h else \
                    {"id": None, "p": None, "at": today.isoformat()}
                got += bool(h and h.get("p"))
        path.write_text(json.dumps(cache, ensure_ascii=False, indent=0, sort_keys=True), "utf-8")
    print(f"  {got} új plakát")
    return cache


def drop_same_end(tables: list[dict]) -> list[dict]:
    """Elírt fájlnév miatt ugyanaz az időszak két kezdőnappal is bekerülhet: azonos zárónapból a későbbi kezdőnapú marad."""
    return sorted({t["end"]: t for t in sorted(tables, key=lambda t: t["start"])}.values(), key=lambda t: t["start"])


def build_site(posters: bool = False):
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    films: dict[str, dict] = {}
    film_keys_by_title: dict[str, list[str]] = defaultdict(list)

    hu_index: dict[str, list[str]] = defaultdict(list)

    def close(a: str, b: str, days: int) -> bool:
        return bool(a and b) and abs((dt.date.fromisoformat(a) - dt.date.fromisoformat(b)).days) <= days

    def film_id(row) -> str:
        nt = norm_title(row["orig"]) or norm_title(row["hu"])
        nh = norm_title(row["hu"])
        rel = row["release"] or ""
        # 1) azonos eredeti cím, közeli (<=120 nap) vagy ismeretlen bemutató
        for k in film_keys_by_title[nt]:
            r2 = films[k]["release"] or ""
            if not rel or not r2 or close(rel, r2, 120):
                return k
        # 2) a forrás átírta az eredeti címet: azonos magyar cím és (majdnem) azonos bemutató
        for k in hu_index.get(nh, []):
            if close(rel, films[k]["release"] or "", 7):
                film_keys_by_title[nt].append(k)
                return k
        k = f"{nt}|{rel}"
        k = SAME_FILM.get(k, k)
        film_keys_by_title[nt].append(k)
        hu_index[nh].append(k)
        films.setdefault(k, {"orig": row["orig"], "hu": row["hu"], "release": k.split("|")[1], "dists": Counter()})
        return k

    out_modes = {}
    for kind, label in (("heti", "weekly"), ("hetvegi", "weekend")):
        tables = drop_same_end([json.loads(f.read_text("utf-8")) for f in (PARSED / kind).glob("*.json")])
        periods, rows = [], []
        for pi, d in enumerate(tables):
            periods.append([d["start"], d["end"]])
            for r in d["rows"]:
                k = film_id(r)
                fm = films[k]
                fm["dists"][norm_dist(r["dist"])] += 1
                fm["hu"] = fix_title(r["hu"] or fm["hu"])  # a legújabb magyar és eredeti cím
                fm["orig"] = fix_title(r["orig"] or fm["orig"])
                rows.append([pi, k, r["rank"], r["screens"], r["week"], r["rev"], r["adm"],
                             r["prev"], r["cum_rev"], r["cum_adm"]])
        out_modes[label] = (periods, rows)

    keys = sorted(films, key=lambda k: (films[k]["release"] or "", films[k]["orig"]))
    idx = {k: i for i, k in enumerate(keys)}
    pcache_path = ROOT / "data" / "posters.json"
    if posters:
        pc = fetch_posters(films, list(reversed(keys)))
    else:
        pc = json.loads(pcache_path.read_text("utf-8")) if pcache_path.exists() else {}
    film_list = [[films[k]["orig"], films[k]["hu"], films[k]["dists"].most_common(1)[0][0]
                  if films[k]["dists"] else "", films[k]["release"],
                  (pc.get(k) or {}).get("p"), (pc.get(k) or {}).get("id")] for k in keys]

    def compact(v):
        if isinstance(v, float) and v.is_integer():
            return int(v)
        if isinstance(v, float):
            return round(v, 2)
        return v

    generated = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    (SITE_DATA / "films.json").write_text(json.dumps(
        {"generated": generated, "cols": ["orig", "hu", "dist", "release", "poster", "tmdb"], "films": film_list},
        ensure_ascii=False, separators=(",", ":")), "utf-8")
    for label, (periods, rows) in out_modes.items():
        crow = [[r[0], idx[r[1]]] + [compact(v) for v in r[2:]] for r in rows]
        (SITE_DATA / f"{label}.json").write_text(json.dumps(
            {"generated": generated,
             "cols": ["period", "film", "rank", "screens", "week", "rev", "adm", "prev", "cum_rev", "cum_adm"],
             "periods": periods, "rows": crow}, ensure_ascii=False, separators=(",", ":")), "utf-8")

    for name in ("releases", "alltime"):
        src = PARSED / f"{name}.json"
        if src.exists():
            d = json.loads(src.read_text("utf-8"))
            for it in d["items"]:
                it["dist"] = norm_dist(it["dist"])
                if name == "releases":
                    it["orig"], day = split_from(it["orig"])
                    it["tags"] += [day] if day else []
            (SITE_DATA / f"{name}.json").write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), "utf-8")

    periods, rows = out_modes["weekly"]
    top3 = sorted((r for r in rows if r[0] == len(periods) - 1 and r[2] <= 3), key=lambda r: r[2])[:3]
    top = top3[0] if top3 and top3[0][2] == 1 else None
    meta = {"generated": generated, "source": BASE,
            "weekly_last": out_modes["weekly"][0][-1] if out_modes["weekly"][0] else None,
            "weekend_last": out_modes["weekend"][0][-1] if out_modes["weekend"][0] else None,
            # az Etelka főoldala ezt olvassa
            "weekly_top": {"title": films[top[1]]["hu"], "viewers": compact(top[6]),
                           "start": periods[-1][0], "end": periods[-1][1]} if top else None,
            "weekly_top3": [{"title": films[r[1]]["hu"], "viewers": compact(r[6])} for r in top3],
            "films": len(film_list)}
    (SITE_DATA / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), "utf-8")
    print(f"Build kész: {len(film_list)} film, {len(out_modes['weekly'][0])} hét, "
          f"{len(out_modes['weekend'][0])} hétvége")


def update(limit: int | None = None):
    media = fetch_media()
    print(f"Médiatár: {len(media)} fájl")
    best, megj, alltime = classify(media)
    manifest_path = PARSED / "manifest.json"
    manifest = json.loads(manifest_path.read_text("utf-8")) if manifest_path.exists() else {}
    todo = [r for (kind, start), r in sorted(best.items())
            if manifest.get(f"{kind}/{start}", {}).get("media_id") != r["media_id"]]
    if limit:
        todo = todo[-limit:]
    print(f"Feldolgozandó toplista: {len(todo)}")
    errors = 0
    for rec in todo:
        try:
            content = http_get(rec["url"])
            rows = parse_toplist(content, rec["url"])
        except Exception as e:  # noqa: BLE001
            errors += 1
            print(f"  HIBA {rec['url']}: {e}", file=sys.stderr)
            continue
        (PARSED / rec["kind"]).mkdir(parents=True, exist_ok=True)
        (PARSED / rec["kind"] / f"{rec['start']}.json").write_text(json.dumps(
            {"start": rec["start"], "end": rec["end"], "source": rec["url"], "rows": rows},
            ensure_ascii=False, separators=(",", ":")), "utf-8")
        manifest[f"{rec['kind']}/{rec['start']}"] = {"media_id": rec["media_id"], "url": rec["url"]}
        print(f"  ok {rec['kind']} {rec['start']} ({len(rows)} film)")
    today = dt.date.today().isoformat()
    for m, name, fn in ((megj, "releases", parse_releases), (alltime, "alltime", parse_alltime)):
        if not m:
            continue
        try:
            c = http_get(m["source_url"])
            data = fn(c, m["source_url"], today) if name == "releases" else fn(c, m["source_url"])
            (PARSED / f"{name}.json").write_text(json.dumps(
                {"source": m["source_url"], "uploaded": m["date"], "items": data},
                ensure_ascii=False, separators=(",", ":")), "utf-8")
            print(f"  ok {name} ({len(data)} tétel)")
        except Exception as e:  # noqa: BLE001
            errors += 1
            print(f"  HIBA {m['source_url']}: {e}", file=sys.stderr)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=0, sort_keys=True), "utf-8")
    return errors


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rebuild", action="store_true", help="csak a site/data újraépítése")
    ap.add_argument("--limit", type=int, help="legfeljebb ennyi új toplistát dolgoz fel (teszteléshez)")
    ap.add_argument("--no-posters", action="store_true", help="ne keressen új plakátokat")
    a = ap.parse_args()
    errors = 0 if a.rebuild else update(a.limit)
    build_site(posters=not a.rebuild and not a.no_posters)
    if errors:
        print(f"{errors} hiba történt (a többi adat frissült)", file=sys.stderr)


if __name__ == "__main__":
    main()
