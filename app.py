"""The Streamlit version of the site. Your pages and text live in site_content.py."""

from pathlib import Path

import streamlit as st

import heat_map
import site_content as content
import site_effects as fx
import walk_planner
from site_content import DataStory, Heading, Pet, Photo, Text, Title, Torch, WalkButton, WalkPlanner, Waves

st.set_page_config(layout="wide")


def render(block) -> None:
    """Show one block from site_content.py."""
    if isinstance(block, Title):
        st.title(block.text)
    elif isinstance(block, Text):
        st.write(block.text)
    elif isinstance(block, Heading):
        st.header(block.text, anchor=block.anchor)
    elif isinstance(block, Photo):
        fx.home_photo(image=block.image, alt=block.alt)
    elif isinstance(block, Pet):
        fx.pet_head(caption=block.caption, still=block.still)
    elif isinstance(block, Torch):
        fx.torch_reveal(hint=block.hint, image=block.image, frames=block.frames,
                        match_drawing=block.match_drawing)
    elif isinstance(block, WalkButton):
        fx.walk_button(block.text)
    elif isinstance(block, WalkPlanner):
        walk_planner.render()
    elif isinstance(block, DataStory):
        data_story(block)
    elif isinstance(block, Waves):
        fx.wave_field()


def plain(text: str) -> str:
    """Text for st.markdown without "$" being read as the start of a formula."""
    return text.replace("$", "\\$")


def data_story(story: DataStory) -> None:
    """A data project: the short version here, with a link to the whole notebook on the domain."""
    if story.members:
        return  # friends-only for now: shown on divyaduraisamy.org behind the password page
    st.header(story.title)
    st.markdown(plain(story.intro))
    if story.questions:
        st.subheader("What I asked")
        st.markdown("\n".join(f"- {plain(q)}" for q in story.questions))
    charts = Path(story.folder) / "charts"
    for start in range(0, len(story.charts), 2):
        for column, chart in zip(st.columns(2), story.charts[start:start + 2]):
            with column:
                st.image(str(charts / chart.image), caption=chart.caption)
    if story.findings:
        st.subheader("What I found")
        st.markdown("\n".join(f"- {plain(f)}" for f in story.findings))
    if story.note:
        st.caption(plain(story.note))
    if story.tool_path == heat_map.c.SLUG and "heat-map" in st_pages:
        # A solid button (the story-tool rules in site_effects' page styles), like on divyaduraisamy.org.
        with st.container(key=f"story-tool-{Path(story.path).name}"):
            st.page_link(st_pages["heat-map"], label=f"{story.tool_text}\u00a0→")  # the arrow stays with the last word
    st.link_button(story.link_text, f"{content.DOMAIN_URL}/{story.path}/")
    if story.sources:
        st.caption(plain(story.sources))


def make_page(name: str):
    def page() -> None:
        # Header on every page: logo (home) | About · Work · KOVU · Contact | LinkedIn | colour toggle
        fx.site_header(linkedin=content.LINKEDIN, email_code=content.EMAIL_CODE, page=name, pages=st_pages)
        for block in content.PAGES[name].blocks:
            if content.shown_on(block, "streamlit"):
                render(block)

    page.__name__ = f"{name}_page"
    return page


def census_key() -> str:
    """The Census API key from the app's secrets (census_key); "" without one (heat and greenness only)."""
    try:
        return str(st.secrets.get("census_key", "")).strip()
    except Exception:  # no secrets file at all
        return ""


def heat_map_page() -> None:
    """The county heat map maker, linked from the heat exposure card on Work (heat_map.py)."""
    fx.site_header(linkedin=content.LINKEDIN, email_code=content.EMAIL_CODE, page="heat-map", pages=st_pages)
    fx.heat_map(heat_map.markup("/work", ' target="_self"'), heat_map.start_line(census_key()))
    fx.wave_field()


# Pages. The header switches between them with the logo transition; Streamlit's own page menu
# stays hidden. Work lives at /work, KOVU at /kovu.
st_pages = {}
# Pages marked only="domain" (Thoughts) are left out here.
streamlit_pages = {n: p for n, p in content.PAGES.items() if content.shown_on(p, "streamlit")}
for index, (name, page) in enumerate(streamlit_pages.items()):
    st_pages[name] = st.Page(make_page(name), title=page.title, url_path=page.path or None, default=index == 0)
# The heat map maker, when a card on a Streamlit page links to it (not in the header).
if any(isinstance(b, DataStory) and b.tool_path == heat_map.c.SLUG and not b.members
       for p in streamlit_pages.values() for b in p.blocks):
    st_pages["heat-map"] = st.Page(heat_map_page, title=heat_map.c.APP_NAME, url_path=heat_map.c.STREAMLIT_PATH)
nav = st.navigation(list(st_pages.values()), position="hidden")

# Logo draw-in cover (first load of a session only; click or Escape skips it)
fx.logo_loader()

nav.run()
