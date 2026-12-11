"""Turn the food insecurity notebook into what the website shows.

    uv run --with nbconvert python projects/food-insecurity/export.py

Reads food-insecurity.ipynb (already run, with its charts saved inside) and writes, next to it:
    notebook.html       the whole notebook (text, code, tables) as a piece of a page; build_static.py
                        wraps it in the site's header and colours at /work/food-insecurity/
    charts/chart-N.webp each chart, in notebook order (the Work page card and Streamlit use these)

Run it again whenever the notebook changes. The data files stay out of the repository; to re-run the
notebook itself, put them next to it (file names are in its first code cell).
"""

import base64
import io
import json
import re
from pathlib import Path

from nbconvert import HTMLExporter
from PIL import Image

HERE = Path(__file__).resolve().parent
NOTEBOOK = HERE / "food-insecurity.ipynb"


def main() -> None:
    notebook = json.loads(NOTEBOOK.read_text(encoding="utf-8"))

    charts = HERE / "charts"
    charts.mkdir(exist_ok=True)
    for old in charts.glob("chart-*.webp"):
        old.unlink()
    count = 0
    for cell in notebook["cells"]:
        for output in cell.get("outputs", []):
            png = output.get("data", {}).get("image/png")
            if png:
                count += 1
                with Image.open(io.BytesIO(base64.b64decode(png))) as im:
                    im.convert("RGB").save(charts / f"chart-{count}.webp", quality=88, method=6)

    # basic = no Jupyter page or styles, just the cells; the site supplies the look.
    body, _ = HTMLExporter(template_name="basic").from_filename(str(NOTEBOOK))
    # Each chart image becomes {chart:N}; build_static.py points it at the webp and adds its description.
    number = iter(range(1, count + 1))
    body = re.sub(r'<img [^>]*src="data:image/png;base64,[^"]*"[^>]*>', lambda m: f"{{chart:{next(number)}}}", body)
    (HERE / "notebook.html").write_text(body.strip() + "\n", encoding="utf-8")
    print(f"wrote notebook.html and {count} charts")


if __name__ == "__main__":
    main()
