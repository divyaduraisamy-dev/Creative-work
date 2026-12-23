"""The county heat map maker's page, for both sites.

    divyaduraisamy.org/work/heat-map/       build_static.py calls page()
    heyitskovu.streamlit.app/heat-map       app.py calls markup() and options() (through site_effects)

Everything happens in the visitor's browser (ui-scrapbook/custom-features/heat-map.js): it asks
TIGERweb, the Census API and Microsoft's Planetary Computer directly, so there is no data to build
here. Words and settings: heat_map_content.py.

The Census API key comes from .streamlit/secrets.toml (census_key = "...") for the domain build and
from st.secrets on Streamlit; it ends up in the page on purpose (the browser asks the Census API
live). Without a key the map still works, with heat and greenness only.
"""

from __future__ import annotations

import html
import json
import tomllib
from pathlib import Path

import heat_map_content as c
import studio

ROOT = Path(__file__).resolve().parent
FEATURES = ROOT / "ui-scrapbook" / "custom-features"
SECRETS = ROOT / ".streamlit" / "secrets.toml"
START_ID = "h-map"


def esc(text: str) -> str:
    return html.escape(text, quote=True)


def census_key() -> str:
    """The key from .streamlit/secrets.toml, or "" (the map then shows heat and greenness only)."""
    if not SECRETS.exists():
        return ""
    return str(tomllib.loads(SECRETS.read_text(encoding="utf-8")).get("census_key", "")).strip()


def options(key: str) -> dict:
    """What the script needs: words, colors, the heat waves, quick picks and the Census key."""
    return {
        "text": c.TEXT, "colors": c.COLORS, "events": c.EVENTS, "presets": c.PRESETS,
        "firstSummer": c.FIRST_SUMMER, "firstCensusYear": c.FIRST_CENSUS_YEAR, "censusKey": key,
    }


def start_line(key: str) -> str:
    return f'HeatMapMaker.init("{START_ID}", {json.dumps(options(key), ensure_ascii=False)});'


def markup(back_href: str, back_attrs: str = "") -> str:
    """The page's content: title, the form, the map area, the tables and how it works."""
    P = c.PAGE
    states = "".join(f'<option value="{code}">{esc(name)}</option>' for code, name in c.STATES)
    layers = "".join(
        f'<label><input type="radio" name="h-layer" value="{value}"{" checked" if value == "heat" else ""}>'
        f'<span>{esc(P["layer_" + value])}</span></label>'
        for value in ("heat", "green", "group", "alone", "poverty", "nocar"))
    how = "".join(f"<li>{esc(step)}</li>" for step in P["how"])
    return (
        f'<article class="t-page h-page" aria-labelledby="h-page-title">'
        f'<p class="t-back"><a href="{esc(back_href)}"{back_attrs}><span aria-hidden="true">←</span> {esc(P["back"])}</a></p>'
        f'<h1 id="h-page-title">{esc(P["title"])}</h1>'
        f'<p class="s-text t-intro">{esc(P["intro"])}</p>'
        f'<noscript><p class="t-noscript">{esc(P["noscript"])}</p></noscript>'
        f'<div class="t-app h-app" id="{START_ID}" hidden>'
        f'<div class="t-controls">'
        f'<section class="t-panel" aria-labelledby="h-pick-title"><h2 id="h-pick-title">{esc(P["pick_title"])}</h2>'
        f'<form class="h-form" id="h-form" novalidate>'
        f'<div class="t-field"><label for="h-state">{esc(P["state"])}</label>'
        f'<select id="h-state"><option value="">{esc(P["state_pick"])}</option>{states}</select></div>'
        f'<div class="t-field"><label for="h-county">{esc(P["county"])}</label>'
        f'<select id="h-county" disabled><option value="">{esc(c.TEXT["county_first"])}</option></select></div>'
        f'<div class="t-field"><label for="h-summer">{esc(P["summer"])}</label><select id="h-summer"></select></div>'
        f'<div class="t-actions"><button class="t-btn t-btn--primary" type="submit" id="h-make">{esc(P["make"])}</button></div>'
        f'</form><p class="t-hint">{esc(P["size_hint"])}</p></section>'
        f'<section class="t-panel" aria-labelledby="h-quick-title"><h2 id="h-quick-title">{esc(P["quick_title"])}</h2>'
        f'<div class="h-quick" id="h-quick"></div></section>'
        f'</div>'
        f'<div class="t-stage">'
        f'<p class="t-status" id="h-status" role="status" aria-live="polite"></p>'
        f'<div class="h-result" id="h-result" hidden>'
        f'<h2 class="h-title" id="h-title"></h2><p class="h-sub" id="h-sub"></p>'
        f'<div class="h-show">'
        f'<fieldset class="t-choices h-layers" id="h-layers"><legend>{esc(P["layers"])}</legend>{layers}</fieldset>'
        f'<label class="t-check h-squares"><input type="checkbox" id="h-squares"> <span id="h-squares-label"></span></label>'
        f'</div>'
        f'<div class="h-legend" id="h-legend"></div>'
        f'<div class="h-plot" id="h-plot"><canvas class="h-canvas" id="h-canvas" hidden></canvas>'
        f'<div class="h-tip" id="h-tip" hidden></div></div>'
        f'<section class="h-block" aria-labelledby="h-facts-title"><h3 id="h-facts-title">{esc(P["facts_title"])}</h3>'
        f'<ul class="h-facts" id="h-facts"></ul></section>'
        f'<section class="h-block" aria-labelledby="h-reach-title"><h3 id="h-reach-title">{esc(P["reach_title"])}</h3>'
        f'<p class="h-note">{esc(P["reach_note"])}</p><div class="h-table" id="h-reach"></div></section>'
        f'<details class="h-block h-all" id="h-all"><summary>{esc(P["all_tracts"])}</summary><div class="h-table" id="h-table"></div></details>'
        f'<div class="t-actions"><button type="button" class="t-btn t-btn--small" id="h-csv">{esc(P["csv"])}</button></div>'
        f'<div class="h-notes" id="h-notes"></div>'
        f'</div></div></div>'
        f'<section class="h-about" aria-labelledby="h-how-title"><h2 id="h-how-title">{esc(P["how_title"])}</h2>'
        f'<ol class="h-how">{how}</ol><p class="h-note">{esc(P["how_check"])}</p>'
        f'<p class="h-sources">{esc(P["sources"])}</p></section>'
        f'</article>'
    )


def page(copy_asset, members: bool = False) -> studio.ToolPage:
    """The map maker's page on divyaduraisamy.org (built like a Studio tool page). members follows the
    DataStory that links to it (site_content.py)."""
    styles = [copy_asset(FEATURES / "studio" / "studio.css", "studio"), copy_asset(FEATURES / "heat-map.css", "heat-map")]
    script = copy_asset(FEATURES / "heat-map.js", "heat-map")
    prefix = "../" * (c.SLUG.count("/") + 1)
    key = census_key()
    if not key:
        print("  Heat map: no census_key in .streamlit/secrets.toml; the map will show heat and greenness only")
    return studio.ToolPage(
        name="heat-map", title=c.APP_NAME, path=c.SLUG, body=markup(f"{prefix}work/", ' data-go="work"'),
        description=c.DESCRIPTION, scripts=[script], styles=styles, start=[start_line(key)], members=members,
    )
