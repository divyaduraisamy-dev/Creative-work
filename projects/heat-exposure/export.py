"""Turn the heat exposure notebook into what the website shows.

    uv run --with nbconvert python projects/heat-exposure/export.py

Reads heat-exposure.ipynb (already run, with its charts saved inside) and writes, next to it:
    notebook.html       the whole notebook (text, code, tables) as a piece of a page; build_static.py
                        wraps it in the site's header and colours at /work/heat-exposure/
    charts/chart-N.webp each chart and screenshot, in the order they appear in the notebook
    charts/alts.json    what each one shows, for screen readers (ALTS below)

Run it again whenever the notebook changes, and check ALTS still match the pictures.

This copy of the notebook has the Census API key and the class MongoDB password replaced with
placeholders. The data itself came from public APIs and the course's Docker setup, so nothing else
needs to sit next to it. (The county heat map maker on the site asks the same APIs live:
heat_map.py.)
"""

import base64
import io
import json
import re
from pathlib import Path

from nbconvert import HTMLExporter
from PIL import Image

HERE = Path(__file__).resolve().parent
NOTEBOOK = HERE / "heat-exposure.ipynb"

# What each picture shows, in notebook order (chart-1 is the first). The Work page card uses its
# own descriptions (site_content.py) for the charts it shows.
ALTS = [
    "Map of Onondaga County's census tracts as dots, shaded by population density; the most crowded tracts "
    "cluster in the middle of the county, around Syracuse.",
    "Bar chart of the Landsat pictures found for each place and date window and how many were clear enough: "
    "Cook 1995 had 6 and 2, and each Onondaga summer had 33 or 34, with 8 to 14 clear.",
    "Map of Onondaga's surface temperature on June 28, 2026, before clouds were masked: Syracuse is hottest, "
    "over 120°F in spots, and the lakes and green areas to the south are coolest.",
    "Map of greenness (NDVI) for the same picture: the city is the least green part of the county, the lakes "
    "show up white, and the rest is deep green farmland and forest.",
    "Bar chart of Onondaga's grid cells left after each cleaning step: all cells, cells with data, land cells "
    "and clear land cells, about 694,000 of 773,000.",
    "Histogram of Onondaga's surface temperature for all cells and for clear land cells; the cells removed as "
    "cloud or water are mostly under about 75°F.",
    "Map of Onondaga's tracts as dots colored by heat quarter: the hottest quarter sits in and around Syracuse "
    "and the coolest quarter on the rural edges.",
    "Map of Onondaga County with every 90 meter square colored by how far it ran above or below the county "
    "average: downtown Syracuse and the main roads glow orange, about 20 to 40°F above, and forests and "
    "farmland sit near zero.",
    "Scatter plot of Onondaga tracts: share of households that are one person 65 or older across, degrees "
    "above the county average up. The hottest quarter, above a dashed line, spreads across the whole range.",
    "Line chart of Chicago O'Hare's daily highs and lows around July 13, 1995, against the 1991 to 2020 "
    "normals; the high peaks at 104°F and the lows stay near 80°F at the peak.",
    "Line chart of Portland airport's daily highs and lows around June 28, 2021, against normal: the highs "
    "climb to a record 116°F, then drop by more than 20°F the next day.",
    "Map of the daily high at 496 airport weather stations on July 13, 1995: readings of 100°F and up spread "
    "across the Plains and the Midwest, with a star on Cook County.",
    "Map of the daily high at 1,136 airport weather stations on June 28, 2021: the hottest readings, 110°F and "
    "up, are in Washington, Oregon and the desert Southwest, with a star on Multnomah County.",
    "The July 13, 1995 highs averaged into 1 degree squares: a wide band of 100°F squares runs through the "
    "middle of the country, with Chicago near its eastern edge.",
    "The June 28, 2021 highs averaged into 1 degree squares: the darkest squares, 110°F and up, are in the "
    "desert Southwest and in western Oregon and Washington.",
    "Two bar charts of the share of all households and of older adults living alone in each county's hottest "
    "quarter of tracts: Cook 23.2% and 16.8%, Multnomah 25.9% and 28.1%.",
    "Kibana dashboard for Cook County: a map of tract dots from green (cooler) to red (hotter), with counters "
    "of 4,665,532 people and 226,861 older adults living alone.",
    "Kibana dashboard for Multnomah County: nearly every tract dot around Portland is red, with counters of "
    "801,477 people and 37,528 older adults living alone.",
    "Kibana dashboard for Onondaga County: the red dots follow Syracuse and the suburbs to the north, with "
    "counters of 471,129 people and 28,836 older adults living alone.",
    "Two bar charts of how far each day's high ran above normal around each heat wave, with red bars on heat "
    "watch days and a dashed line at 10°F: three watch days in Chicago starting July 13, 1995, and six in "
    "Portland, from June 21, 2021.",
    "Three bar charts, one per county, of the share of tracts, people, older adults living alone, households "
    "without a car and children under 5 inside the hot and vulnerable tracts; in Onondaga it is 19% of tracts "
    "but about 40% of households without a car.",
]


def pictures(notebook: dict) -> list[str]:
    """Every picture as base64 PNG, in page order: pasted screenshots where the text shows them, then
    each cell's chart outputs."""
    found = []
    for cell in notebook["cells"]:
        if cell["cell_type"] == "markdown":
            for name in re.findall(r"\(attachment:([^)\s]+)\)", "".join(cell["source"])):
                found.append(cell["attachments"][name]["image/png"])
        for output in cell.get("outputs", []):
            png = output.get("data", {}).get("image/png")
            if png:
                found.append(png)
    return found


def main() -> None:
    notebook = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
    found = pictures(notebook)
    if len(found) != len(ALTS):
        raise SystemExit(f"The notebook has {len(found)} pictures but ALTS describes {len(ALTS)}: update ALTS first.")

    charts = HERE / "charts"
    charts.mkdir(exist_ok=True)
    for old in charts.glob("chart-*.webp"):
        old.unlink()
    for number, png in enumerate(found, start=1):
        with Image.open(io.BytesIO(base64.b64decode(png))) as im:
            im.convert("RGB").save(charts / f"chart-{number}.webp", quality=88, method=6)
    (charts / "alts.json").write_text(json.dumps(ALTS, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")

    # basic = no Jupyter page or styles, just the cells; the site supplies the look.
    body, _ = HTMLExporter(template_name="basic").from_filename(str(NOTEBOOK))
    # Each picture becomes {chart:N}; build_static.py points it at the webp and adds its description.
    number = iter(range(1, len(found) + 1))
    body, swapped = re.subn(r'<img [^>]*src="data:image/png;base64,[^"]*"[^>]*>',
                            lambda m: f"{{chart:{next(number)}}}", body)
    if swapped != len(found):
        raise SystemExit(f"Found {len(found)} pictures but the page shows {swapped}; check the notebook.")
    (HERE / "notebook.html").write_text(body.strip() + "\n", encoding="utf-8")
    print(f"wrote notebook.html and {len(found)} pictures")


if __name__ == "__main__":
    main()
