"""Build the Community Resource Finder's data from public datasets (run by hand, like
build_walk_table.py; build_static.py then copies the result into the site).

    uv run python build_resources.py            # download what's missing or over a week old, then build
    uv run python build_resources.py --fresh    # download everything again
    uv run python build_resources.py --offline  # build from the downloads already on this computer
    uv run python build_resources.py --fields   # list each source's columns (for writing a new source)

Downloads go to data/raw/ (Git ignores it). The cleaned files go to
ui-scrapbook/custom-features/assets/resources/:
    index.json                    the sources (who publishes each, its license, date and area), the
                                  kinds of places, and which map squares have places
    cells/<lat>_<lon>.json.gz     the places in each 1 x 1 degree square of the map (gzip)
    zips/<first two digits>.json  the center of every ZIP code area (Census ZCTA Gazetteer)

Every place keeps: name, kind, address, city, state, ZIP, latitude, longitude, phone, website,
hours (as written, plus each day's opening times when the source lists them), a short note,
and its source. Personal details some sources include (contact names, personal emails) are
never kept. The sources and their words live in resource_finder_content.py.

The pages search near a ZIP code or the visitor's location, in the browser: nothing about the
visitor is sent anywhere.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import math
import re
import sys
import time
import zipfile
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable

import requests

import resource_finder_content as c

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "ui-scrapbook" / "custom-features" / "assets" / "resources"
AGENT = {"User-Agent": "resource-finder-data-build/1.0 (static site, refreshed by hand)"}
MAX_AGE_DAYS = 7
CELL = 1.0  # map squares, in degrees


# ---------------------------------------------------------------------------------------------
# Downloading
# ---------------------------------------------------------------------------------------------
def get(url: str, *, params: dict | None = None, tries: int = 3) -> requests.Response:
    for attempt in range(tries):
        try:
            r = requests.get(url, params=params, headers=AGENT, timeout=120)
            if r.status_code >= 500 and attempt < tries - 1:
                time.sleep(2 * (attempt + 1))
                continue
            r.raise_for_status()
            return r
        except requests.RequestException:
            if attempt == tries - 1:
                raise
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("unreachable")


def arcgis(url: str) -> dict:
    """Every feature of an ArcGIS layer (FeatureServer or MapServer), with WGS84 points, plus the
    layer's last edit date."""
    meta = get(url, params={"f": "json"}).json()
    rows, offset = [], 0
    page = min(int(meta.get("maxRecordCount") or 1000), 2000)
    paging = (meta.get("advancedQueryCapabilities") or {}).get("supportsPagination", True)
    while True:
        params = {"where": "1=1", "outFields": "*", "outSR": "4326", "returnGeometry": "true", "f": "json"}
        if paging:
            params.update(resultOffset=str(offset), resultRecordCount=str(page))
        data = get(f"{url}/query", params=params).json()
        if "error" in data:
            raise RuntimeError(f"{url}: {data['error']}")
        feats = data.get("features", [])
        for f in feats:
            row = dict(f.get("attributes") or {})
            g = f.get("geometry") or {}
            if "x" in g and "y" in g:
                row["_lon"], row["_lat"] = g["x"], g["y"]
            rows.append(row)
        if not paging or not feats or not data.get("exceededTransferLimit"):
            break
        offset += len(feats)
    edited = (meta.get("editingInfo") or {}).get("lastEditDate") or (meta.get("editingInfo") or {}).get("dataLastEditDate")
    return {"rows": rows, "updated": ms_date(edited)}


def socrata(url: str) -> dict:
    """Every row of a Socrata dataset (…/resource/<id>.json), plus its last update."""
    rows = get(url, params={"$limit": "50000"}).json()
    m = re.match(r"(https://[^/]+)/resource/([a-z0-9]{4}-[a-z0-9]{4})", url)
    updated = None
    if m:
        try:
            meta = get(f"{m.group(1)}/api/views/{m.group(2)}.json").json()
            updated = sec_date(meta.get("rowsUpdatedAt") or meta.get("viewLastModified"))
        except requests.RequestException:
            pass
    return {"rows": rows, "updated": updated}


def csv_rows(url: str, delimiter: str = ",") -> dict:
    text = get(url).content.decode("utf-8-sig", errors="replace")
    return {"rows": list(csv.DictReader(io.StringIO(text), delimiter=delimiter)), "updated": None}


def ms_date(ms) -> str | None:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).date().isoformat() if ms else None


def sec_date(sec) -> str | None:
    return datetime.fromtimestamp(sec, tz=timezone.utc).date().isoformat() if sec else None


def fetch(source: c.Source, mode: str) -> dict:
    """The source's rows, downloaded or from data/raw/<key>/data.json."""
    folder = RAW / source.key
    cache = folder / "data.json"
    fresh_enough = cache.exists() and (time.time() - cache.stat().st_mtime) < MAX_AGE_DAYS * 86400
    if mode == "offline" or (mode == "normal" and fresh_enough):
        if not cache.exists():
            raise SystemExit(f"{source.key}: nothing downloaded yet (run without --offline)")
        return json.loads(cache.read_text(encoding="utf-8"))
    print(f"  downloading {source.key} …", flush=True)
    kind, url = source.fetch
    if kind == "arcgis":
        data = arcgis(url)
    elif kind == "socrata":
        data = socrata(url)
    elif kind == "csv":
        data = csv_rows(url)
    elif kind == "snap":
        data = snap_rows(url)
    else:
        raise SystemExit(f"{source.key}: unknown fetch kind {kind}")
    data["downloaded"] = date.today().isoformat()
    folder.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(data), encoding="utf-8")
    return data


def snap_rows(url: str) -> dict:
    """USDA's current SNAP retailers (a large CSV), keeping only the store types we show."""
    folder = RAW / "usda-snap"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "snap.csv"
    with requests.get(url, headers=AGENT, timeout=600, stream=True) as r:
        r.raise_for_status()
        with path.open("wb") as fh:
            for chunk in r.iter_content(1 << 20):
                fh.write(chunk)
    keep = set(c.SNAP_STORE_KINDS)
    with path.open(encoding="utf-8-sig") as fh:
        rows = [row for row in csv.DictReader(fh) if row.get("Store_Type") in keep]
    updated = None
    try:  # the date USDA last updated the layer behind the download
        meta = get(c.SNAP_LAYER, params={"f": "json"}).json()
        updated = ms_date((meta.get("editingInfo") or {}).get("lastEditDate"))
    except requests.RequestException:
        pass
    return {"rows": rows, "updated": updated}


# ---------------------------------------------------------------------------------------------
# Cleaning
# ---------------------------------------------------------------------------------------------
@dataclass
class Place:
    name: str
    kind: str
    address: str
    city: str
    state: str
    zip: str
    lat: float
    lon: float
    phone: str = ""
    website: str = ""
    hours: str = ""
    days: list = field(default_factory=list)  # [[weekday 0=Mon..6=Sun, open minute, close minute], ...]
    note: str = ""
    source: str = ""


def text(v) -> str:
    """A tidy string: no extra spaces; None, "N/A" and similar become ""."""
    if v is None:
        return ""
    s = " ".join(str(v).replace("\u00a0", " ").split())
    return "" if s.lower() in {"none", "null", "n/a", "na", "nan", "-", "--", "tbd", "0"} else s


# Short words that stay in capitals when an ALL CAPS name is changed to Title Case.
KEEP_UPPER = {"NW", "NE", "SE", "SW", "PO", "US", "USA", "YMCA", "YWCA", "YMHA", "JCC", "DCF", "WIC", "SNAP", "EBT",
              "AME", "CME", "UMC", "LDS", "SDA", "LLC", "VFW", "CVS", "HQ", "II", "III", "IV", "DC", "NYC", "ESL",
              "TEFAP", "CSFP", "FMNP", "SFMNP", "COGIC", "AMEZ", "CDC", "HUD", "UPS", "RV", "ABC"}


def title_case(s: str) -> str:
    """ALL CAPS names become Title Case (keeping short abbreviations like NW or YMCA); mixed case is left alone."""
    s = text(s)
    if s and s.upper() == s and any(ch.isalpha() for ch in s):
        small = {"and", "of", "the", "at", "in", "on", "for", "to", "a", "an"}

        def fix(i: int, word: str) -> str:
            core = re.sub(r"[^A-Z]", "", word)
            if core in KEEP_UPPER and len(core) == len(re.sub(r"[^A-Za-z]", "", word)):
                return word
            low = word.lower()
            return low if (i and low in small) else low[:1].upper() + low[1:]
        return " ".join(fix(i, w) for i, w in enumerate(s.split()))
    return s


def phone(v) -> str:
    digits = re.sub(r"\D", "", text(v))
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    if len(digits) == 10:
        return f"{digits[:3]}-{digits[3:6]}-{digits[6:]}"
    return text(v)[:40]


def website(v) -> str:
    s = text(v)
    if not s or " " in s or "@" in s.split("/")[0]:
        return ""
    if not re.match(r"https?://", s, re.I):
        s = "https://" + s.lstrip("/")
    return s if re.match(r"https?://[^/\s]+\.[^/\s]+", s, re.I) else ""


def zip5(v) -> str:
    m = re.search(r"\b(\d{5})(?:-\d{4})?\b", text(v))
    if m:
        return m.group(1)
    digits = re.sub(r"\D", "", text(v))
    return digits.zfill(5)[:5] if 3 <= len(digits) <= 5 else ""


def point(lat, lon) -> tuple[float, float] | None:
    try:
        la, lo = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if not (17 < la < 72 and -180 < lo < -64):  # the 50 states and Puerto Rico
        return None
    return round(la, 5), round(lo, 5)


TIME = re.compile(r"^\s*(\d{1,2})(?::?(\d{2}))?\s*([ap])\.?\s*m?\.?\s*$", re.I)


def minutes(v) -> int | None:
    """"9:30 AM", "0930", "13:00", 930 → minutes after midnight."""
    s = text(v)
    if not s:
        return None
    m = TIME.match(s)
    if m:
        h, mi = int(m.group(1)) % 12, int(m.group(2) or 0)
        return h * 60 + mi + (720 if m.group(3).lower() == "p" else 0)
    m = re.match(r"^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$", s) or re.match(r"^\s*(\d{1,2})(\d{2})\s*$", s)
    if m:
        h, mi = int(m.group(1)), int(m.group(2))
        if h < 24 and mi < 60:
            return h * 60 + mi
    return None


def clock(mins: int) -> str:
    h, m = divmod(mins, 60)
    ap = "am" if h < 12 or h == 24 else "pm"
    h = h % 12 or 12
    return f"{h}{':' + str(m).zfill(2) if m else ''}{ap}"


DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
DAY_WORDS = {"mon": 0, "monday": 0, "tue": 1, "tues": 1, "tuesday": 1, "wed": 2, "weds": 2, "wednesday": 2,
             "thu": 3, "thur": 3, "thurs": 3, "thursday": 3, "fri": 4, "friday": 4, "sat": 5, "saturday": 5,
             "sun": 6, "sunday": 6, "m": 0, "t": 1, "w": 2, "r": 3, "th": 3, "f": 4, "s": 5, "su": 6, "sa": 5}


def days_from_list(value) -> list[int]:
    """"Mon, Wed, Fri" / "Monday-Friday" / "M,W,F" → weekday numbers."""
    s = text(value).lower().replace("&", ",").replace(" and ", ",").replace(";", ",")
    out: list[int] = []
    for part in re.split(r"[,/]", s):
        part = part.strip()
        rng = re.match(r"^([a-z]+)\s*(?:-|to|through|thru|–)\s*([a-z]+)$", part)
        if rng and rng.group(1) in DAY_WORDS and rng.group(2) in DAY_WORDS:
            a, b = DAY_WORDS[rng.group(1)], DAY_WORDS[rng.group(2)]
            out += list(range(a, b + 1)) if a <= b else list(range(a, 7)) + list(range(0, b + 1))
        elif part in DAY_WORDS:
            out.append(DAY_WORDS[part])
    return sorted(set(out))


def hours_text(days: list) -> str:
    """[[0, 540, 720], [2, 540, 720]] → "Mon 9am to 12pm, Wed 9am to 12pm"."""
    names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    return ", ".join(f"{names[d]} {clock(a)} to {clock(b)}" for d, a, b in sorted(days))


def place(source: c.Source, *, name, kind, address, city, zip_code, lat, lon, state=None, **extra) -> Place | None:
    pt = point(lat, lon)
    name = title_case(name)
    if not pt or not name or not kind:
        return None
    return Place(name=name[:120], kind=kind, address=title_case(address)[:160], city=title_case(city)[:60],
                 state=(state or source.state or "").upper()[:2], zip=zip5(zip_code), lat=pt[0], lon=pt[1],
                 source=source.key, **{k: (v[:400] if isinstance(v, str) else v) for k, v in extra.items()})


def range_minutes(v) -> tuple[int, int] | None:
    """"9:00 AM - 1:00 PM", "11:30 am-12 pm", "4-5 pm", "Noon - 4 pm" → (open, close) minutes."""
    s = text(v).lower().replace("noon", "12pm").replace("midnight", "12am").replace("–", "-").replace(" to ", "-")
    m = re.match(r"^\s*(\d{1,2}(?::\d{2})?)\s*([ap]\.?m\.?)?\s*-\s*(\d{1,2}(?::\d{2})?)\s*([ap]\.?m\.?)?", s)
    if not m:
        return None
    a, ap_a, b, ap_b = m.group(1), m.group(2), m.group(3), m.group(4)
    if not ap_b:
        return None
    ap_b = ap_b[0]
    end = minutes(f"{b} {ap_b}m")
    if ap_a:
        start = minutes(f"{a} {ap_a[0]}m")
    else:  # "4-5 pm": the start shares the end's am/pm unless that would put it after the end
        start = minutes(f"{a} {ap_b}m")
        if start is not None and end is not None and start > end:
            start = minutes(f"{a} {'a' if ap_b == 'p' else 'p'}m")
    if start is None or end is None or end <= start:
        return None
    return start, end


def nth_of(qualifier: str) -> int:
    """"(3rd of the Month)" → 3; nothing → 0 (every week)."""
    m = re.search(r"(\d)(?:st|nd|rd|th)\s+of\s+the\s+month", qualifier, re.I)
    return int(m.group(1)) if m else 0


def split_address(full: str) -> tuple[str, str, str]:
    """"6924 42nd Ave S , Seattle, WA 98118" → (street, city, zip)."""
    parts = [p.strip() for p in text(full).split(",") if p.strip()]
    zip_code = zip5(parts[-1]) if parts else ""
    if parts and re.search(r"\b[A-Z]{2}\b\s*\d{5}", parts[-1]):
        parts = parts[:-1]
    elif len(parts) > 1 and re.fullmatch(r"[A-Z]{2}", parts[-1]):
        parts = parts[:-1]
    street = parts[0] if parts else ""
    city = parts[1] if len(parts) > 1 else ""
    city = re.sub(r"\s+[A-Z]{2}\s*\d{0,5}$", "", city)
    return street, city, zip_code


def notes(*parts) -> str:
    out = []
    for p in parts:
        p = text(p)
        if p and p not in out:
            out.append(p if p.endswith((".", "!", "?")) else p + ".")
    return " ".join(out)


def strip_html(v) -> str:
    return text(re.sub(r"<[^>]+>", " ", str(v or "")).replace("&nbsp;", " ").replace("&amp;", "&"))


def yes(v) -> bool:
    return text(v).lower() in {"yes", "y", "true", "1"} or v is True


def a_usda_snap(s, r):
    kind = c.SNAP_STORE_KINDS.get(r.get("Store_Type"))
    address = " ".join(x for x in [text(r.get("Store_Street_Address")), text(r.get("Additonal_Address"))] if x)
    note = "Takes SNAP/EBT" if kind == "market" else ""
    if text(r.get("Incentive_Program")) == "GusNIP":
        note = notes(note, "Extra money for fruits and vegetables when you pay with SNAP")
    if kind == "restaurant":
        note = notes("Hot meals with SNAP for people who are older, disabled or without a home, where the state allows it")
    return place(s, name=r.get("Store_Name"), kind=kind, address=address, city=r.get("City"), state=r.get("State"),
                 zip_code=r.get("Zip_Code"), lat=r.get("Latitude"), lon=r.get("Longitude"), note=notes(note))


def a_fl_tefap(s, r):
    days_text = text(r.get("DaysOfWeek"))
    start, end = minutes(r.get("StartTime")), minutes(r.get("EndTime"))
    days = []
    if start is not None and end is not None and end > start:
        for part in days_text.split(","):
            word = re.sub(r"\(.*?\)", "", part).strip().lower()
            if word in DAY_WORDS:
                days.append([DAY_WORDS[word], start, end, nth_of(part)])
    hours = days_text.replace(" of the Month", " of the month")
    if start is not None and end is not None:
        hours = f"{hours}, {clock(start)} to {clock(end)}"
    address = " ".join(x for x in [text(r.get("SiteAddress1")), text(r.get("SiteAddress2"))] if x)
    return place(s, name=r.get("SiteName"), kind="pantry", address=address, city=r.get("SiteCity"), zip_code=r.get("SiteZip"),
                 lat=r.get("SiteLatitude") or r.get("_lat"), lon=r.get("SiteLongitude") or r.get("_lon"),
                 phone=phone(r.get("PhoneNumber")), hours=hours, days=days)


def a_az_tefap(s, r):
    extra = []
    if yes(r.get("USER_CSFP")):
        extra.append("Food boxes for adults 60 and older (CSFP)")
    if yes(r.get("USER_Congregate_Feeding")):
        extra.append("Also serves meals")
    return place(s, name=r.get("USER_OrganizationName"), kind="pantry", address=r.get("USER_Address"), city=r.get("USER_City"),
                 zip_code=r.get("USER_Zip"), lat=r.get("Latitude") or r.get("_lat"), lon=r.get("Longitude") or r.get("_lon"),
                 phone=phone(r.get("USER_ContactPhone")), note=notes(*extra))


def a_de_food(s, r):
    name = re.sub(r"^[A-Z]{1,4}-", "", text(r.get("PARTNER_NAME")))
    name = re.sub(r"-(SCP|SP|MP)$", "", name)
    school = yes(r.get("SCHOOL_PANTRY_"))
    return place(s, name=name, kind="pantry", address=r.get("ADDRESS"), city=r.get("CITY"), zip_code=r.get("ZIP"),
                 lat=r.get("_lat"), lon=r.get("_lon"),
                 note=notes("School pantry for students and their families" if school else ""))


PHILLY_DAYS = ["mon", "tues", "wed", "thurs", "fri", "sat", "sun"]


def philly_days(r, numbered=True) -> tuple[list, list]:
    days, extra = [], []
    for d, key in enumerate(PHILLY_DAYS):
        for n in ("1", "2", "3") if numbered else ("",):
            a, b = minutes(r.get(f"hours_{key}_start{n}")), minutes(r.get(f"hours_{key}_end{n}"))
            if a is not None and b is not None and b > a:
                days.append([d, a, b, 0])
        exc = text(r.get(f"hours_{key}_exceptions"))
        if exc:
            extra.append(f"{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d]}: {exc}")
    return days, extra


def a_pa_philly_food(s, r):
    if text(r.get("status")) != "Active":
        return None
    ctype, category, name = text(r.get("category_type")), text(r.get("category")), text(r.get("site_name"))
    kind = {"Food Site": "pantry", "General Meal Site": "meal", "Senior Meal Site": "senior",
            "Student Meal Site": "kids"}.get(ctype, "help")
    if ctype == "Public Benefits" and ("WIC" in category or "WIC" in name):
        kind = "wic"
    days, extra = philly_days(r)
    extra_notes = []
    if "Refrigerator" in category:
        extra_notes.append("Community fridge: take what you need")
    if text(r.get("seasonally_closed")).lower() == "yes":
        extra_notes.append("Sometimes closed for the season")
    exceptions = sorted(set(e.split(": ", 1)[1] for e in extra))
    return place(s, name=name, kind=kind, address=r.get("address"), city="Philadelphia", zip_code=r.get("zip_code"),
                 lat=r.get("y") or r.get("_lat"), lon=r.get("x") or r.get("_lon"), phone=phone(r.get("phone_number")),
                 website=website(r.get("website")), hours=hours_text([d[:3] for d in days]), days=days,
                 note=notes(*extra_notes, *exceptions[:2]))


def a_pa_philly_markets(s, r):
    days, extra = philly_days(r, numbered=False)
    pay = []
    if yes(r.get("payment_snap")):
        pay.append("Takes SNAP/EBT")
    if yes(r.get("payment_fmnp")):
        pay.append("Takes WIC and senior farmers market checks")
    if yes(r.get("payment_philly_food_bucks")):
        pay.append("Philly Food Bucks: extra money for fruits and vegetables with SNAP")
    season = ""
    if text(r.get("season_year_round")).lower() == "no" and text(r.get("season_opening_month")):
        season = f"Open {text(r.get('season_opening_month'))} to {text(r.get('season_closing_month'))}"
    return place(s, name=r.get("name"), kind="market", address=r.get("address"), city="Philadelphia", zip_code=r.get("zip"),
                 lat=r.get("_lat"), lon=r.get("_lon"), phone=phone(r.get("contact_phone")), website=website(r.get("contact_website")),
                 hours=hours_text([d[:3] for d in days]), days=days if not season else [], note=notes(season, *pay, *[e.split(": ", 1)[1] for e in extra][:1]))


def a_pa_montco(s, r):
    cat = text(r.get("Category"))
    kind = "meal" if cat.startswith("Free Meal") else "pantry"
    return place(s, name=r.get("Name"), kind=kind, address=r.get("Address"), city=r.get("City"), zip_code=r.get("Zip_Code"),
                 lat=r.get("_lat"), lon=r.get("_lon"), phone=phone(r.get("Phone_Number")), hours=text(r.get("Hours_of_Operation")),
                 note=notes("Also offers other services" if "Multiple" in cat or "Muliple" in cat else ""))


def a_pa_dauphin(s, r):
    service = text(r.get("Service")).upper()
    kind = "senior" if "SENIOR" in service else "meal" if service == "ACCESSING MEALS" else "pantry"
    city = re.sub(r"\s+PA$", "", text(r.get("Postal_Community")))
    return place(s, name=r.get("Common_Name"), kind=kind, address=r.get("Full_Address"), city=city, zip_code=r.get("Postal_Code"),
                 lat=r.get("_lat"), lon=r.get("_lon"), phone=phone(r.get("Phone_Number")),
                 note=notes("A small pantry: take what you need" if "MINI" in service else "", r.get("Note")))


def a_pa_allegheny_markets(s, r):
    return place(s, name=r.get("market_name"), kind="market", address=r.get("address1"), city=r.get("city"), zip_code=r.get("zip_code"),
                 lat=r.get("latitude"), lon=r.get("longitude"), phone=phone(r.get("phone")),
                 note=notes("Takes WIC and senior farmers market checks (FMNP)"))


def a_va_fairfax(s, r):
    name = text(r.get("FOOD_PROVIDER_SITE_NAME")) or text(r.get("FOOD_ORGANIZATION"))
    org = text(r.get("FOOD_ORGANIZATION"))
    kind = "meal" if yes(r.get("PREPARED_MEALS")) and not yes(r.get("GROCERY_ITEMS")) else "pantry"
    extra = []
    if org and org != name:
        extra.append(f"Run by {org}")
    if r.get("ACCEPT_WALK_INS") is not None:
        extra.append("Walk ins welcome" if yes(r.get("ACCEPT_WALK_INS")) else "Call first: no walk ins")
    if yes(r.get("IDENTIFICATION_REQUIREMENTS")):
        extra.append("Bring an ID")
    langs = ", ".join(x for x in [text(r.get("FOOD_PROVIDER_LANGUAGES_SPOKEN")).replace(",", ", "), text(r.get("LANGUAGES_OTHER"))] if x)
    if langs:
        extra.append(f"Languages: {langs}")
    extra.append(text(r.get("ELIGIBILITY_REQUIREMENTS_DETAIL")))
    extra.append(text(r.get("LOCATION_DESCRIPTION")))
    return place(s, name=name, kind=kind, address=r.get("FOOD_PROVIDER_SITE_ADDRESS"), city=r.get("FOOD_PROVIDER_SITE_CITY"),
                 zip_code=r.get("FOOD_PROVIDER_SITE_ZIP"), lat=r.get("_lat"), lon=r.get("_lon"),
                 phone=phone(r.get("FOOD_PROVIDER_SITE_PHONE")), website=website(r.get("FOOD_PROVIDER_WEBSITE")),
                 hours=text(r.get("OPERATIONAL_HOURS_DETAIL")) or text(r.get("FOOD_PROVIDER_DAYS")).replace(",", ", "),
                 note=notes(*extra))


def a_va_pantries(s, r):
    return place(s, name=r.get("Pantry_Nam"), kind="pantry", address=r.get("Address"), city=r.get("City") or r.get("Ciy"),
                 zip_code=r.get("Zip"), lat=r.get("Y"), lon=r.get("X"), phone=phone(r.get("Contact_In")), hours=text(r.get("Hours")))


def a_wa_seattle(s, r):
    status = text(r.get("operational_status"))
    if status == "Closed":
        return None
    rtype, who = text(r.get("food_resource_type")), text(r.get("who_they_serve"))
    kind = "pantry" if rtype.startswith("Food Bank") else "meal"
    if kind == "meal" and who.startswith("Older Adults"):
        kind = "senior"
    elif kind == "meal" and who.startswith("Youth"):
        kind = "kids"
    street, city, zip_code = split_address(r.get("address"))
    web = r.get("website")
    name = text(r.get("location")) or text(r.get("agency"))
    extra = [f"Run by {text(r.get('agency'))}" if text(r.get("agency")) and text(r.get("agency")) not in name else "",
             "Also serves meals" if rtype == "Food Bank & Meal" else "",
             f"Who it serves: {who.replace(chr(10), '; ')}" if who and who != "General Public" else "",
             "Status not confirmed: call first" if status == "Unknown" else ""]
    return place(s, name=name, kind=kind, address=street, city=city, zip_code=zip_code, lat=r.get("latitude"), lon=r.get("longitude"),
                 phone=phone(r.get("phone_number")), website=website(web.get("url") if isinstance(web, dict) else web),
                 hours=text(r.get("days_hours")), note=notes(*extra))


def a_wa_wic(s, r):
    address = " ".join(x for x in [text(r.get("Address1")), text(r.get("Address2"))] if x)
    return place(s, name=r.get("ClinicName"), kind="wic", address=address, city=r.get("City"), zip_code=r.get("Zip"),
                 lat=r.get("_lat"), lon=r.get("_lon"), phone=phone(r.get("PhoneNumber")),
                 note=notes(f"Run by {text(r.get('AgencyName'))}" if text(r.get("AgencyName")) else "", r.get("Additional_Info")))


def a_md_pg(s, r):
    rtype = text(r.get("type"))
    kind = {"Meal Site": "meal", "Market": "market", "Farmers Market": "market", "Senior Brown Bag": "senior"}.get(rtype, "pantry")
    geo = r.get("geo_location") or {}
    lon, lat = (geo.get("coordinates") or [None, None])[:2] if isinstance(geo, dict) else (None, None)
    hours = ", ".join(x for x in [text(r.get("days")), text(r.get("hours_of_operation"))] if x)
    link = r.get("link")
    extra = ["Sign up ahead" if yes(r.get("advance_registration_required")) else "", text(r.get("customer_interaction_model")),
             f"Who it serves: {text(r.get('eligibility'))}" if text(r.get("eligibility")) else "",
             f"At {text(r.get('location_host_if_different'))}" if text(r.get("location_host_if_different")) else "",
             text(r.get("vist_limitations")), text(r.get("notes"))]
    return place(s, name=r.get("operator"), kind=kind, address=r.get("address"), city=r.get("city"), zip_code=r.get("zip_code"),
                 lat=lat, lon=lon, website=website(link.get("url") if isinstance(link, dict) else link), hours=hours, note=notes(*extra))


def a_md_montgomery_markets(s, r):
    street, city, zip_code = split_address(r.get("market_physical_address"))
    loc = r.get("location") or {}
    lon, lat = (loc.get("coordinates") or [None, None])[:2] if isinstance(loc, dict) else (None, None)
    programs = text(r.get("programs_accepted_at_market"))
    extra = ["Takes SNAP/EBT" if "SNAP" in programs.upper() else "", "Takes WIC" if "WIC" in programs.upper() else "",
             "Extra money when you pay with benefits" if "match" in programs.lower() else "",
             text(r.get("other_location_identifying")),
             f"Open {text(r.get('season_1_months_open'))}" if text(r.get("season_1_months_open")) and r.get("open_year_round") is not True else ""]
    hours = ", ".join(x for x in [text(r.get("days")), text(r.get("times_open_season_1"))] if x)
    return place(s, name=r.get("market_name"), kind="market", address=street, city=city, zip_code=zip_code, lat=lat, lon=lon,
                 hours=hours, note=notes(*extra))


def a_nj_pantries(s, r):
    return place(s, name=r.get("USER_ORGANIZATION"), kind="pantry", address=r.get("USER_ADDRESS"), city=r.get("USER_CITY"),
                 zip_code=r.get("USER_ZIP"), lat=r.get("_lat"), lon=r.get("_lon"), phone=phone(r.get("USER_PHONE")),
                 website=website(r.get("USER_WEBSITE")))


def a_nj_somerset(s, r):
    ftype = text(r.get("FACILITY_TYPE"))
    kind = {"Prepared Meal": "meal", "SNAP EBT Accepting Farmers Market": "market", "SNAP Navigator": "help"}.get(ftype, "pantry")
    street, city, zip_code = split_address(r.get("ADDRESS"))
    hours = re.sub(r"^HOURS\s*", "", strip_html(r.get("HOURS")))
    extra = ["Takes SNAP/EBT" if kind == "market" else "", "Help signing up for SNAP" if kind == "help" else "",
             text(r.get("PRODUCTS_OFFERED")), text(r.get("DESCRIPTION"))]
    return place(s, name=r.get("NAME"), kind=kind, address=street, city=city, zip_code=zip_code, lat=r.get("_lat"), lon=r.get("_lon"),
                 phone=phone(r.get("PHONE")), website=website(r.get("WEBSITE")), hours=hours, note=notes(*extra))


def a_co_denver(s, r):
    rtype = text(r.get("TYPE"))
    return place(s, name=r.get("NAME"), kind="pantry", address=r.get("ADDRESS"), city=r.get("CITY"), zip_code=r.get("ZIP"),
                 lat=r.get("LAT") or r.get("_lat"), lon=r.get("LONG") or r.get("_lon"),
                 note=notes("Mobile pantry: check the dates before you go" if rtype == "Mobile Pantry" else ""))


def a_mn_hennepin(s, r):
    rtype = text(r.get("TYPE"))
    kind = "meal" if rtype == "Free Meals" else "pantry"
    days = []
    for d, key in enumerate(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]):
        value = text(r.get(f"{key}_HOURS"))
        rng = range_minutes(value)
        if rng:
            days.append([d, rng[0], rng[1], nth_of(value)])
    address = " ".join(x for x in [text(r.get("ADDRESS")), text(r.get("ADDRESS2"))] if x)
    description = text(r.get("DESCRIPTION"))
    if len(description) > 220:
        description = description[:217].rsplit(" ", 1)[0] + "…"
    return place(s, name=r.get("NAME"), kind=kind, address=address, city=r.get("CITY"), zip_code=r.get("ZIP"),
                 lat=r.get("_lat"), lon=r.get("_lon"), phone=phone(r.get("PHONE")), website=website(r.get("WEBSITE")),
                 hours=text(r.get("HOURS")), days=days,
                 note=notes("Free food boxes" if rtype == "Free Food Box" else "", r.get("RESTRICTION"), description))


def a_nc_durham(s, r, kind="pantry"):
    if text(r.get("status")).lower() == "inactive":
        return None
    street = re.sub(r",\s*Durham.*$", "", text(r.get("fulladdr")), flags=re.I)
    hours = ", ".join(x for x in [text(r.get("operdays")), text(r.get("operhours"))] if x)
    return place(s, name=r.get("name"), kind=kind, address=street, city="Durham", zip_code="", lat=r.get("_lat"), lon=r.get("_lon"),
                 phone=phone(r.get("phone")), website=website(r.get("agencyurl")), hours=hours, note=notes(r.get("comments")))


def a_oh_stark(s, r):
    street, city, zip_code = split_address(r.get("Address"))
    return place(s, name=r.get("Name"), kind="pantry", address=street, city=city, zip_code=zip_code, lat=r.get("_lat"),
                 lon=r.get("_lon"), phone=phone(r.get("Phone")))


def a_tx_dallas_wic(s, r):
    geo = r.get("the_geom") or {}
    lon, lat = (geo.get("coordinates") or [None, None])[:2] if isinstance(geo, dict) else (None, None)
    hours = ", ".join(x for x in [text(r.get("day_oper")), text(r.get("open_time"))] if x)
    return place(s, name=f"City of Dallas {text(r.get('site_numbe'))}", kind="wic", address=r.get("address"), city=r.get("city"),
                 zip_code=r.get("zip"), lat=lat, lon=lon, phone=phone(r.get("phone")), hours=hours, note=notes(r.get("additional")))


def a_ca_wic_markets(s, r):
    pt = r.get("_point")
    if not pt:
        return None
    season = text(r.get("SEASON"))
    year_round = season.lower().startswith("year")
    rng = range_minutes(text(r.get("HOUR")).lower().replace("00 ", " ")) or range_minutes(r.get("HOUR"))
    day = DAY_WORDS.get(text(r.get("DAY")).lower())
    days = [[day, rng[0], rng[1], 0]] if (rng and day is not None and year_round) else []
    hours = ", ".join(x for x in [text(r.get("DAY")), text(r.get("HOUR"))] if x)
    return place(s, name=r.get("MARKET_NAME"), kind="market", address=r.get("LOCATION_OF_MARKET"), city=r.get("CITY"),
                 zip_code=pt.get("zip", ""), lat=pt["lat"], lon=pt["lon"], hours=hours, days=days,
                 note=notes("Takes WIC fruit and vegetable checks", "" if year_round else f"Open {season.replace('-', ' to ')}"))


def a_ca_santa_clara_senior(s, r):
    days = []
    for d, key in enumerate(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]):
        rng = range_minutes(r.get(f"{key}_hours"))
        if rng:
            days.append([d, rng[0], rng[1], 0])
    web = r.get("website")
    geo = r.get("geocode") or {}
    lon, lat = (geo.get("coordinates") or [None, None])[:2] if isinstance(geo, dict) else (None, None)
    return place(s, name=r.get("meal_site_name"), kind="senior", address=r.get("street"), city=r.get("city"), zip_code=r.get("zip"),
                 lat=lat, lon=lon,
                 phone=phone(r.get("phone_number")), website=website(web.get("url") if isinstance(web, dict) else web),
                 hours=hours_text([x[:3] for x in days]), days=days,
                 note=notes("Reserve a meal ahead" if r.get("feature__reservation_required") is True else "", r.get("site_status")))


ADAPTERS: dict[str, Callable] = {
    "usda-snap": a_usda_snap, "fl-tefap": a_fl_tefap, "az-tefap": a_az_tefap, "de-food": a_de_food,
    "pa-philly-food": a_pa_philly_food, "pa-philly-markets": a_pa_philly_markets, "pa-montco": a_pa_montco,
    "pa-dauphin": a_pa_dauphin, "pa-allegheny-markets": a_pa_allegheny_markets, "va-fairfax": a_va_fairfax,
    "va-pantries": a_va_pantries, "wa-seattle": a_wa_seattle, "wa-wic": a_wa_wic, "md-pg": a_md_pg,
    "md-montgomery-markets": a_md_montgomery_markets, "nj-pantries": a_nj_pantries, "nj-somerset": a_nj_somerset,
    "co-denver": a_co_denver, "mn-hennepin": a_mn_hennepin, "nc-durham": a_nc_durham,
    "nc-durham-markets": lambda s, r: a_nc_durham(s, r, kind="market"), "oh-stark": a_oh_stark,
    "tx-dallas-wic": a_tx_dallas_wic, "ca-wic-markets": a_ca_wic_markets, "ca-santa-clara-senior": a_ca_santa_clara_senior,
}


# ---------------------------------------------------------------------------------------------
# Finding places that only have a street address (U.S. Census Bureau geocoder, one batch)
# ---------------------------------------------------------------------------------------------
def geocode_ca_markets(data: dict, mode: str) -> None:
    """Adds "_point" to each California WIC market the Census geocoder can find. Results are kept in
    data/raw/ca-wic-markets/geocoded.json, so this only asks again for new or changed rows."""
    folder = RAW / "ca-wic-markets"
    cache_file = folder / "geocoded.json"
    cache = json.loads(cache_file.read_text(encoding="utf-8")) if cache_file.exists() else {}
    keyed = {f"{text(r.get('LOCATION_OF_MARKET'))}|{text(r.get('CITY'))}": r for r in data["rows"]}
    missing = [k for k in keyed if k not in cache]
    if missing and mode != "offline":
        print(f"  geocoding {len(missing)} California market addresses with the Census geocoder …", flush=True)
        lines = io.StringIO()
        writer = csv.writer(lines)
        for i, k in enumerate(missing):
            street, city = k.split("|", 1)
            writer.writerow([i, street.replace("&", "and"), city, "CA", ""])
        r = requests.post("https://geocoding.geo.census.gov/geocoder/locations/addressbatch",
                          files={"addressFile": ("markets.csv", lines.getvalue(), "text/csv")},
                          data={"benchmark": "Public_AR_Current"}, headers=AGENT, timeout=600)
        r.raise_for_status()
        for row in csv.reader(io.StringIO(r.text)):
            if len(row) < 3:
                continue
            k = missing[int(row[0])]
            if row[2] == "Match" and len(row) > 5 and "," in row[5]:
                lon, lat = row[5].split(",")
                cache[k] = {"lat": float(lat), "lon": float(lon), "zip": zip5(row[4])}
            else:
                cache[k] = None
        folder.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(cache), encoding="utf-8")
    for k, row in keyed.items():
        row["_point"] = cache.get(k)


# ---------------------------------------------------------------------------------------------
# ZIP code centers (U.S. Census Bureau ZCTA Gazetteer)
# ---------------------------------------------------------------------------------------------
def zip_centers(mode: str) -> dict[str, list[float]]:
    folder = RAW / "zcta"
    path = folder / "zcta.zip"
    if not path.exists() or mode == "fresh":
        if mode == "offline":
            raise SystemExit("ZIP code centers: nothing downloaded yet (run without --offline)")
        print("  downloading the Census ZIP code areas …", flush=True)
        folder.mkdir(parents=True, exist_ok=True)
        path.write_bytes(get(c.ZCTA_URL).content)
    out = {}
    with zipfile.ZipFile(path) as zf:
        name = next(n for n in zf.namelist() if n.endswith(".txt"))
        reader = csv.reader(io.TextIOWrapper(zf.open(name), encoding="utf-8"), delimiter="|")
        header = [h.strip() for h in next(reader)]
        i_zip, i_lat, i_lon = header.index("GEOID"), header.index("INTPTLAT"), header.index("INTPTLONG")
        for row in reader:
            z = row[i_zip].strip()
            if re.fullmatch(r"\d{5}", z):
                out[z] = [round(float(row[i_lat]), 4), round(float(row[i_lon]), 4)]
    return out


# ---------------------------------------------------------------------------------------------
# Putting it together
# ---------------------------------------------------------------------------------------------
def norm(s: str) -> str:
    s = text(s).lower()
    for a, b in ((" street", " st"), (" avenue", " ave"), (" road", " rd"), (" drive", " dr"), (" boulevard", " blvd"),
                 (" north", " n"), (" south", " s"), (" east", " e"), (" west", " w"), ("saint ", "st ")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]", "", s)


def merge(into: Place, other: Place) -> None:
    """Two rows for the same place from one source: join their schedules and notes."""
    for d in other.days:
        if d not in into.days:
            into.days.append(d)
    into.days.sort()
    if other.hours and other.hours not in into.hours:
        into.hours = f"{into.hours}; {other.hours}" if into.hours else other.hours
    into.note = notes(into.note, other.note)
    into.phone = into.phone or other.phone
    into.website = into.website or other.website


def richness(p: Place) -> int:
    return sum(bool(x) for x in (p.phone, p.website, p.hours, p.days, p.note))


def build(sources: list[c.Source], fetched: dict, mode: str = "normal") -> None:
    by_key = {s.key: s for s in c.SOURCES}
    if "ca-wic-markets" in fetched:
        try:
            geocode_ca_markets(fetched["ca-wic-markets"], mode)
        except requests.RequestException as e:
            print(f"  California markets: the Census geocoder didn't answer ({e}); using what was found before")
            geocode_ca_markets(fetched["ca-wic-markets"], "offline")
    places: list[Place] = []
    report = []
    for source in sources:
        data = fetched.get(source.key)
        if not data:
            report.append((source.key, 0, "not downloaded"))
            continue
        adapter = ADAPTERS[source.key]
        made = [p for p in (adapter(source, row) for row in data["rows"]) if p]
        report.append((source.key, len(made), f"of {len(data['rows'])}"))
        places += made
    # The same place listed twice (two sources, or twice in one): keep the fuller, newer entry.
    stale = {s.key for s in c.SOURCES if s.year}
    best: dict[tuple, Place] = {}
    for p in places:
        k = (p.state, p.kind if p.kind in {"grocery", "restaurant"} else "food", norm(p.name)[:24], norm(p.address)[:24])
        old = best.get(k)
        if old is None:
            best[k] = p
        elif old.source == p.source:
            merge(old, p)  # one source listing a place once per schedule: keep every schedule
        elif (old.source in stale, -richness(old)) > (p.source in stale, -richness(p)):
            best[k] = p
    places = list(best.values())

    if OUT.exists():
        for f in list(OUT.glob("cells/*.json.gz")) + list(OUT.glob("zips/*.json")):
            f.unlink()
    (OUT / "cells").mkdir(parents=True, exist_ok=True)
    (OUT / "zips").mkdir(parents=True, exist_ok=True)

    kinds = list(c.KINDS)
    source_keys = [s.key for s in c.SOURCES]
    cells: dict[str, list] = defaultdict(list)
    for p in sorted(places, key=lambda p: (p.lat, p.lon)):
        cell = f"{math.floor(p.lat / CELL) * int(CELL)}_{math.floor(p.lon / CELL) * int(CELL)}"
        cells[cell].append([p.name, kinds.index(p.kind), p.address, p.city, p.state, p.zip, p.lat, p.lon,
                            p.phone, p.website, p.hours, p.days, p.note, source_keys.index(p.source)])
    for cell, rows in cells.items():
        body = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (OUT / "cells" / f"{cell}.json.gz").write_bytes(gzip.compress(body, compresslevel=9, mtime=0))

    centers = zip_centers(mode)
    groups: dict[str, dict] = defaultdict(dict)
    for z, ll in centers.items():
        groups[z[:2]][z] = ll
    for prefix, items in groups.items():
        (OUT / "zips" / f"{prefix}.json").write_text(json.dumps(items, separators=(",", ":")), encoding="utf-8")

    counts = Counter(p.source for p in places)
    index = {
        "built": date.today().isoformat(),
        "cell": CELL,
        "kinds": [{"key": k, "label": c.KINDS[k][0], "one": c.KINDS[k][1]} for k in kinds],
        "kindsOn": c.KINDS_ON,
        "sources": [{
            "key": s.key, "name": s.name, "publisher": s.publisher, "area": s.area, "state": s.state, "page": s.page,
            "license": s.license, "credit": s.credit, "year": s.year, "count": counts.get(s.key, 0),
            "updated": (fetched.get(s.key) or {}).get("updated"), "checked": (fetched.get(s.key) or {}).get("downloaded"),
        } for s in c.SOURCES],
        "cells": {k: len(v) for k, v in sorted(cells.items())},
    }
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")

    size = sum(f.stat().st_size for f in OUT.rglob("*") if f.is_file())
    print(f"\nResource finder: {len(places):,} places in {len(cells)} map squares, {len(centers):,} ZIP codes, "
          f"{size / 1e6:.1f} MB in {OUT.relative_to(ROOT)}/")
    for key, n, extra in report:
        print(f"  {key:24s} {n:6,d} {extra}")
    print("  kinds: " + ", ".join(f"{k} {n:,}" for k, n in Counter(p.kind for p in places).most_common()))


# ---------------------------------------------------------------------------------------------
# Running it
# ---------------------------------------------------------------------------------------------
def show_fields(source: c.Source, data: dict) -> None:
    rows = data["rows"]
    print(f"\n== {source.key}: {len(rows)} rows, updated {data.get('updated')}")
    cols = Counter(k for r in rows for k, v in r.items() if text(v))
    print("  " + ", ".join(f"{k}({n})" for k, n in cols.most_common()))
    if rows:
        sample = {k: v for k, v in rows[min(3, len(rows) - 1)].items() if text(v)}
        print("  sample:", json.dumps(sample, ensure_ascii=False)[:900])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--fresh", action="store_true", help="download everything again")
    parser.add_argument("--offline", action="store_true", help="only use downloads already here")
    parser.add_argument("--fields", action="store_true", help="list each source's columns and stop")
    parser.add_argument("--only", help="refresh only these sources (comma separated keys); the rest stay as downloaded")
    args = parser.parse_args()
    mode = "fresh" if args.fresh else "offline" if args.offline else "normal"
    only = set(args.only.split(",")) if args.only else None
    fetched = {}
    for source in c.SOURCES:
        # --only refreshes just those sources; the rest come from what's already downloaded.
        source_mode = mode if not only or source.key in only else "offline"
        try:
            fetched[source.key] = fetch(source, source_mode)
        except (Exception, SystemExit) as e:  # noqa: BLE001 - one broken source shouldn't stop the rest
            print(f"  {source.key}: couldn't get it ({e})")
    if args.fields:
        for source in c.SOURCES:
            if source.key in fetched and (not only or source.key in only):
                show_fields(source, fetched[source.key])
        return
    build(c.SOURCES, fetched, mode)


if __name__ == "__main__":
    main()
