"""Build the Studio pages from studio_content.py (run by build_static.py).

    divyaduraisamy.org/studio/           the list of tools (a page in site_content.py, with StudioList())
    divyaduraisamy.org/studio/<tool>/    one page per tool

Every tool runs in the visitor's browser: plain JavaScript, no libraries, nothing uploaded.
Its files are in ui-scrapbook/custom-features/studio/:
    studio.css        styles every tool shares
    studio-core.js    shared pieces: reading pictures, writing PDF and ZIP files, tracing, fonts
    <slug>.html       the tool's controls: an HTML fragment with its own <style>
    <slug>.js         the tool's script: one module, started with Module.init("t-<slug>")
    preview.html      tries one tool without building the site (see the note at its top)

The pages share the site's header, colour switch, password page and footer (build_static.py
render_page). Words live in studio_content.py.
"""

from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import site_content
import studio_content as c

ROOT = Path(__file__).resolve().parent
FEATURES = ROOT / "ui-scrapbook" / "custom-features"
FILES = FEATURES / "studio"
FONTS = FEATURES / "assets" / "fonts"


def esc(text: str) -> str:
    return html.escape(text, quote=True)


@dataclass
class Site:
    """What the Studio borrows from build_static.py."""
    copy_asset: Callable[[Path, str], str]
    out: Path | None = None  # the site's assets folder (docs/assets): the try-it pictures are made there


@dataclass
class ToolPage:
    name: str           # page name for the header (not a header page, so no link is marked)
    title: str          # browser tab title (before the owner's name)
    path: str           # web address after the domain
    body: str           # what goes in <main>
    description: str    # search engine summary
    scripts: list[str]  # script files, from the site root
    styles: list[str]   # stylesheets, from the site root
    start: list[str]    # lines that start the scripts
    members: bool       # friends only: follows the Studio page's members=True in site_content.py


def built(tool: c.Tool) -> bool:
    """A tool shows up once both of its files exist."""
    return (FILES / f"{tool.slug}.html").exists() and (FILES / f"{tool.slug}.js").exists()


def fragment(slug: str) -> str:
    """A tool's controls, without its documentation comment."""
    text = (FILES / f"{slug}.html").read_text(encoding="utf-8")
    return re.sub(r"<!--.*?-->", "", text, flags=re.S).strip()


def fonts(site: Site, prefix: str) -> list[dict]:
    """Your handwriting fonts: the ones named in studio_content.FONTS first, then any other font
    folder, named after the folder."""
    listed = {f.file for f in c.FONTS}
    found = list(c.FONTS)
    for file in sorted(FONTS.glob("*/*.woff2")):
        relative = file.relative_to(FONTS).as_posix()
        if relative not in listed:
            label = file.parent.name.replace("-", " ").title()
            found.append(c.Font(label, relative, label))
    out = []
    for font in found:
        source = FONTS / font.file
        if source.exists():
            out.append({"family": font.family, "label": font.label,
                        "url": prefix + site.copy_asset(source, "fonts")})
        else:
            print(f"  Studio: font file {source.relative_to(ROOT)} is missing; left out")
    return out


# ---------------------------------------------------------------------------------------------
# Try-it pictures: only my own drawings and photos (studio_content.SAMPLES plus the Smile comic,
# the Moments photos and illustration, and the home page photo from site_content.py)
# ---------------------------------------------------------------------------------------------
SAMPLE_SIDE = 1800  # longest side of a try-it picture, in pixels
THUMB_SIDE = 240    # its small preview in the picker
_samples: list[dict] | None = None


def all_samples() -> list[c.Sample]:
    found = list(c.SAMPLES)
    for page in site_content.PAGES.values():
        for block in page.blocks:
            if isinstance(block, site_content.Comic):
                base = re.sub(r"[^a-z0-9]+", "-", block.title.lower()).strip("-")
                for i, (path, alt) in enumerate(zip(site_content.frame_files(block.folder), block.alts), start=1):
                    found.append(c.Sample(f"{base}-{i}", f"{block.title}, panel {i}", "drawing",
                                          [str(Path(path).resolve().relative_to(ROOT))], alt,
                                          folder=Path(block.folder).name))
            elif isinstance(block, site_content.Gallery):
                kind = "photo" if block.heading.lower().startswith("photo") else "painting"
                for art in block.pieces:
                    title = art.title if art.title and art.title.lower() != "untitled" else (
                        art.place or f"{'Photo' if kind == 'photo' else 'Illustration'}, {art.date[:4]}")
                    found.append(c.Sample(f"{'photo' if kind == 'photo' else 'art'}-{Path(art.image).stem}", title,
                                          kind, [art.image], art.alt or art.title, folder="moments"))
            elif isinstance(block, site_content.Photo):
                image = block.image or "ui-scrapbook/custom-features/assets/home-photo.jpg"
                found.append(c.Sample(f"photo-{Path(image).stem}", block.title or "Photo", "photo", [image], block.alt))
    skip, seen, out = set(c.SKIP_SAMPLES), set(), []
    for smp in found:
        if smp.key not in skip and smp.key not in seen:
            seen.add(smp.key)
            out.append(smp)
    return out


def samples(site: Site) -> list[dict]:
    """Make the try-it pictures once per build, in docs/assets/studio/samples/: a copy up to
    SAMPLE_SIDE pixels (two-layer drawings joined, light lines made black) and a small preview."""
    global _samples
    if _samples is not None:
        return _samples
    from PIL import Image  # only needed while building the site
    folder = site.out / "studio" / "samples"
    folder.mkdir(parents=True, exist_ok=True)
    items = []
    for smp in all_samples():
        files = [ROOT / f for f in smp.files]
        if not all(f.exists() for f in files):
            print(f"  Studio: try-it picture {smp.key} is missing a file; left out")
            continue
        im = Image.open(files[0]).convert("RGBA")
        if len(files) > 1:  # a color layer, then the ink layer on top
            ink = Image.open(files[1]).convert("RGBA")
            im.alpha_composite(ink if ink.size == im.size else ink.resize(im.size))
        if smp.ink_black:
            black = Image.new("L", im.size, 0)
            im = Image.merge("RGBA", (black, black, black, im.getchannel("A")))
        if smp.kind != "drawing":
            im = im.convert("RGB")
        thumb = im.copy()
        thumb.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.LANCZOS)
        thumb.save(folder / f"{smp.key}-small.webp", "WEBP", quality=80, method=4)
        if len(files) == 1 and files[0].suffix.lower() == ".webp" and not smp.ink_black and max(im.size) <= SAMPLE_SIDE:
            # Already a web picture: used as it is, sharing the copy its own page puts in the site.
            src = site.copy_asset(files[0], smp.folder or "studio/samples")
        else:
            full = im.copy()
            full.thumbnail((SAMPLE_SIDE, SAMPLE_SIDE), Image.LANCZOS)
            full.save(folder / f"{smp.key}.webp", "WEBP", quality=86, method=4)
            src = f"assets/studio/samples/{smp.key}.webp"
        items.append({"key": smp.key, "title": smp.title, "kind": smp.kind, "alt": smp.alt,
                      "src": src, "thumb": f"assets/studio/samples/{smp.key}-small.webp"})
    _samples = items
    print(f"Studio: {len(items)} try-it pictures of my own")
    return items


def tool_samples(site: Site, tool: c.Tool, prefix: str) -> list[dict]:
    """The try-it pictures a tool offers (its kinds, grouped in SAMPLE_KINDS order), with page paths."""
    if not tool.samples or site.out is None:
        return []
    order = list(c.SAMPLE_KINDS)
    chosen = [s for s in samples(site) if s["kind"] in tool.samples]
    chosen.sort(key=lambda s: order.index(s["kind"]))
    return [{**s, "src": prefix + s["src"], "thumb": prefix + s["thumb"]} for s in chosen]


def data_script(data: dict) -> str:
    text = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    return f'<script type="application/json" id="t-data">{text}</script>'


def list_markup(prefix: str) -> str:
    """The Studio page's list of tools (the StudioList block)."""
    T = c.TEXT
    items = "".join(
        f'<li><a class="t-card" href="{prefix}{c.SLUG}/{tool.slug}/">'
        f'<span class="t-card__name">{esc(tool.name)}</span>'
        f'<span class="t-card__text">{esc(tool.summary)}</span>'
        f'<span class="t-card__open">{esc(T["open"])} <span aria-hidden="true">→</span></span></a></li>'
        for tool in c.TOOLS if built(tool))
    return f'<ul class="t-list" aria-label="Tools">{items}</ul>'


def tool_body(tool: c.Tool, prefix: str, font_list: list[dict], sample_list: list[dict] | None = None) -> str:
    T = c.TEXT
    tips = ""
    if tool.tips:
        tips = (f'<section class="t-tips" aria-labelledby="t-tips-title"><h2 id="t-tips-title">{esc(T["tips"])}</h2>'
                f'<ul>{"".join(f"<li>{esc(t)}</li>" for t in tool.tips)}</ul></section>')
    return (f'<article class="t-page" aria-labelledby="t-title">'
            f'<p class="t-back"><a href="{prefix}{c.SLUG}/"><span aria-hidden="true">←</span> {esc(T["back"])}</a></p>'
            f'<h1 id="t-title">{esc(tool.name)}</h1>'
            f'<p class="s-text t-intro">{esc(tool.intro)}</p>'
            f'<noscript><p class="t-noscript">{esc(T["noscript"])}</p></noscript>'
            f'{fragment(tool.slug)}'
            f'{tips}'
            f'<p class="t-privacy">{esc(T["privacy"])}</p>'
            f'</article>'
            + data_script({"fonts": font_list, "tool": tool.slug, "samples": sample_list or [],
                           "sampleKinds": c.SAMPLE_KINDS}))


def stylesheets(site: Site) -> list[str]:
    """The shared stylesheet (also used by the Studio page's list)."""
    return [site.copy_asset(FILES / "studio.css", "studio")]


def pages(site: Site) -> list[ToolPage]:
    """Copy the shared files and return one page per tool."""
    missing = [t.slug for t in c.TOOLS if not built(t)]
    styles = stylesheets(site)
    core = site.copy_asset(FILES / "studio-core.js", "studio")
    out = []
    for tool in c.TOOLS:
        if tool.slug in missing:
            continue
        path = f"{c.SLUG}/{tool.slug}"
        prefix = "../" * (path.count("/") + 1)
        script = site.copy_asset(FILES / f"{tool.slug}.js", "studio")
        out.append(ToolPage(
            name=f"studio-{tool.slug}",
            title=f"{tool.name} · Studio",
            path=path,
            body=tool_body(tool, prefix, fonts(site, prefix), tool_samples(site, tool, prefix)),
            description=tool.description or tool.summary,
            scripts=[core, script],
            styles=styles,
            start=[f'{tool.module}.init("t-{tool.slug}");'],
            members=site_content.PAGES["studio"].members,
        ))
    if missing:
        print(f"  Studio: not built yet (no .html or .js file): {', '.join(missing)}")
    print(f"Studio: {len(out)} tool pages")
    return out
