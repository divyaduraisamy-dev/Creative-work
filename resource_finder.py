"""Build the Community Resource Finder's page and Work entry (run by build_static.py).

    divyaduraisamy.org/resource-finder/    the finder

The data comes from build_resources.py (run it by hand to refresh the lists), which writes
ui-scrapbook/custom-features/assets/resources/; this copies it into the site. The page's script
and styles are ui-scrapbook/custom-features/resource-finder.js and .css, plus the Studio's shared
styles (studio/studio.css) for the controls. Words: resource_finder_content.py.

Friends only while the Work page's ResourceFinder block has members=True (site_content.py).
"""

from __future__ import annotations

import html
import json
from datetime import date
from pathlib import Path

import resource_finder_content as c
import studio

ROOT = Path(__file__).resolve().parent
FEATURES = ROOT / "ui-scrapbook" / "custom-features"
DATA = FEATURES / "assets" / "resources"


def esc(text: str) -> str:
    return html.escape(text, quote=True)


def ready() -> bool:
    return (DATA / "index.json").exists()


def index() -> dict:
    return json.loads((DATA / "index.json").read_text(encoding="utf-8"))


def long_date(iso: str | None) -> str:
    if not iso:
        return ""
    d = date.fromisoformat(iso)
    return f"{d:%B} {d.day}, {d.year}"


def work_entry(prefix: str, members: bool) -> str:
    """The entry on the Work page."""
    url = f"{prefix}{c.SLUG}/"
    W = c.WORK_ENTRY
    return (f'<section class="s-project"{" data-members" if members else ""} aria-labelledby="r-work-title">'
            f'<h2 class="s-project__title" id="r-work-title"><a href="{url}">{esc(c.APP_NAME)}</a></h2>'
            f'<p class="s-text">{esc(W["text"])}</p>'
            f'<p class="r-work-open"><a href="{url}">{esc(W["link_text"])} <span aria-hidden="true">→</span></a></p>'
            '</section>')


def coverage(idx: dict) -> str:
    """Where pantries and free meals are listed, by state (from the sources)."""
    by_state: dict[str, list[str]] = {}
    for s in idx["sources"]:
        if s["state"] and s["count"]:
            area = s["area"].split(", ")[0] if ", " in s["area"] else "the whole state"
            if area not in by_state.setdefault(s["state"], []):
                by_state[s["state"]].append(area)
    names = {"AZ": "Arizona", "CA": "California", "CO": "Colorado", "DE": "Delaware", "FL": "Florida", "MD": "Maryland",
             "MN": "Minnesota", "NC": "North Carolina", "NJ": "New Jersey", "OH": "Ohio", "PA": "Pennsylvania",
             "TX": "Texas", "VA": "Virginia", "WA": "Washington"}
    items = "".join(f"<li><strong>{esc(names.get(st, st))}:</strong> {esc(', '.join(areas))}</li>"
                    for st, areas in sorted(by_state.items(), key=lambda kv: names.get(kv[0], kv[0])))
    return f'<ul class="r-coverage">{items}</ul>'


def sources_list(idx: dict) -> str:
    T = c.TEXT
    items = []
    for s in idx["sources"]:
        when = (f"updated {long_date(s['updated'])}" if s.get("updated") else f"checked {long_date(s.get('checked'))}")
        made = f" List made in {s['year']}." if s.get("year") else ""
        credit = f" {esc(s['credit'])}" if s.get("credit") else ""
        items.append(f'<li><a href="{esc(s["page"])}" target="_blank" rel="noopener">{esc(s["name"])}</a>, '
                     f'{esc(s["publisher"])} ({esc(s["area"])}). {esc(s["license"])}; {esc(when)}.{esc(made)}'
                     f' {s["count"]:,} places.{credit}</li>')
    return (f'<section class="r-about" aria-labelledby="r-sources-title"><h2 id="r-sources-title">{esc(T["sources_title"])}</h2>'
            f'<p>{esc(T["sources_note"])}</p><ul class="r-sources">{"".join(items)}</ul>'
            f'<p class="r-zips">ZIP code centers: {esc(c.ZCTA_SOURCE)}.</p></section>')


def body(prefix: str) -> str:
    T = c.TEXT
    idx = index()
    miles = "".join(f'<option value="{m}"{" selected" if m == c.MILES_DEFAULT else ""}>{esc(T["miles_option"].format(n=m))}</option>'
                    for m in c.MILES)
    data = {"text": T, "groups": c.GROUPS}
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    return (
        f'<article class="t-page r-page" aria-labelledby="t-title">'
        f'<p class="t-back"><a href="{prefix}work/" data-go="work"><span aria-hidden="true">←</span> {esc(T["back"])}</a></p>'
        f'<h1 id="t-title">{esc(c.APP_NAME)}</h1>'
        f'<p class="s-text t-intro">{esc(T["intro"])}</p>'
        f'<noscript><p class="t-noscript">{esc(T["noscript"])}</p></noscript>'
        f'<div class="t-app r-finder" id="r-finder" data-source="custom" data-base="{prefix}assets/resources/" hidden>'
        f'<div class="t-controls">'
        f'<section class="t-panel" aria-labelledby="r-where-title"><h2 id="r-where-title">{esc(T["where"])}</h2>'
        f'<form class="r-zip" id="r-zip-form" novalidate><div class="t-field"><label for="r-zip">{esc(T["zip_label"])}</label>'
        f'<div class="r-zip__row"><input type="text" id="r-zip" inputmode="numeric" maxlength="5" autocomplete="postal-code">'
        f'<button class="t-btn t-btn--primary" type="submit">{esc(T["zip_button"])}</button></div></div></form>'
        f'<button type="button" class="t-btn t-btn--small" id="r-locate">{esc(T["locate"])}</button>'
        f'<p class="t-hint">{esc(T["privacy"])}</p></section>'
        f'<section class="t-panel" aria-labelledby="r-narrow-title"><h2 id="r-narrow-title">{esc(T["narrow"])}</h2>'
        f'<div class="t-field"><label for="r-miles">{esc(T["distance"])}</label><select id="r-miles">{miles}</select></div>'
        f'<fieldset class="t-choices" id="r-kinds"><legend>{esc(T["kinds"])}</legend></fieldset>'
        f'<div class="t-field"><label for="r-name">{esc(T["search_label"])}</label><input type="search" id="r-name" autocomplete="off"></div>'
        f'</section></div>'
        f'<div class="t-stage">'
        f'<p class="r-print-head" id="r-print-head"></p>'
        f'<p class="t-status" id="r-status" role="status" aria-live="polite">{esc(T["start"])}</p>'
        f'<div class="r-results" id="r-results"></div>'
        f'<div class="t-actions"><button type="button" class="t-btn t-btn--small" id="r-print" hidden>{esc(T["print"])}</button></div>'
        f'</div></div>'
        f'<section class="r-about" aria-labelledby="r-note-title"><h2 id="r-note-title">{esc(T["note_title"])}</h2>'
        f'<p class="s-text">{esc(T["note"])}</p></section>'
        f'<section class="r-about" aria-labelledby="r-coverage-title"><h2 id="r-coverage-title">{esc(T["coverage_title"])}</h2>'
        f'<p>{esc(T["coverage"])}</p>{coverage(idx)}</section>'
        f'{sources_list(idx)}'
        f'</article>'
        f'<script type="application/json" id="r-data">{payload}</script>'
    )


def copy_data(copy_asset) -> None:
    """The data files into the site (docs/assets/resources/)."""
    copy_asset(DATA / "index.json", "resources")
    for f in sorted((DATA / "cells").glob("*.json.gz")):
        copy_asset(f, "resources/cells")
    for f in sorted((DATA / "zips").glob("*.json")):
        copy_asset(f, "resources/zips")


def page(copy_asset, members: bool) -> studio.ToolPage | None:
    """The finder's page (built like a Studio tool page), or None before build_resources.py has run."""
    if not ready():
        print("  Resource finder: no data yet (run uv run python build_resources.py); page left out")
        return None
    copy_data(copy_asset)
    styles = [copy_asset(FEATURES / "studio" / "studio.css", "studio"), copy_asset(FEATURES / "resource-finder.css", "resource-finder")]
    script = copy_asset(FEATURES / "resource-finder.js", "resource-finder")
    prefix = "../" * (c.SLUG.count("/") + 1)
    idx = index()
    print(f"Resource finder: {sum(idx['cells'].values()):,} places from {sum(1 for s in idx['sources'] if s['count'])} sources")
    return studio.ToolPage(
        name="resource-finder", title=c.APP_NAME, path=c.SLUG, body=body(prefix),
        description=c.TEXT["intro"], scripts=[script], styles=styles,
        start=['ResourceFinder.init("r-finder");'], members=members,
    )
