"""Words for the Studio: the list of tools and each tool's own page (built by studio.py).

    TEXT          words used on every tool page
    FONTS         your handwriting fonts, in the order the tools offer them. A font folder in
                  ui-scrapbook/custom-features/assets/fonts/ that isn't listed here is still
                  offered, named after its folder, so a new font shows up on its own.
    TOOLS         one entry per tool: its web address, name, a line for the Studio page, the
                  opening line on its own page, tips shown under the tool, and which of my
                  pictures it offers to try it with
    SAMPLES       my own drawings and paintings the tools offer as try-it pictures. The Smile comic,
                  the Moments photos and illustration and the home page photo are added from
                  site_content.py; SKIP_SAMPLES leaves any of them out by key

The Studio page's title and opening line are in site_content.py, like every other page. While that
page has members=True (friends only, behind the password page), so do all the tool pages.
Each tool's controls (labels, buttons) are in ui-scrapbook/custom-features/studio/<slug>.html.

Words: plain, friendly, short sentences, no jargon, no dashes or hyphens (like Keep or Toss).
"""

from __future__ import annotations

from dataclasses import dataclass, field

SLUG = "studio"       # divyaduraisamy.org/studio/

TEXT = {
    "back": "Studio",
    "open": "Open",
    "tips": "Tips",
    "privacy": "Everything happens in your browser. Your pictures and words never leave your computer.",
    "noscript": "This tool runs in your browser and needs JavaScript turned on.",
}


@dataclass
class Font:
    label: str    # the name the tools show
    file: str     # the .woff2 file, inside ui-scrapbook/custom-features/assets/fonts/
    family: str   # the font's CSS name (the site already uses these two)


FONTS = [
    Font("Divya's Handwriting", "divya-handwriting/divya-handwriting.woff2", "Divyas Handwriting"),
    Font("Neat Handwriting", "neat-handwriting/neat-handwriting.woff2", "Neat Handwriting"),
]


@dataclass
class Tool:
    slug: str      # web address /studio/<slug>/, and the files studio/<slug>.html and <slug>.js
    name: str
    summary: str   # the line on the Studio page
    intro: str     # the opening line on the tool's page
    module: str    # the tool's script module (started with Module.init("t-<slug>"))
    tips: list[str] = field(default_factory=list)
    description: str = ""  # for search engines once it's public (the summary if empty)
    samples: list[str] = field(default_factory=list)  # kinds of my pictures it offers to try: drawing, painting, photo


TOOLS = [
    Tool(
        "zine", "Zine Maker",
        summary="Turn pictures and words into a zine you can print and fold: the 8 page zine from one "
                "sheet, folded and stapled booklets, quarter size booklets and accordion folds.",
        intro="Add a picture, some words, or both to each page, then download a PDF that's ready to "
              "print, fold and share.",
        module="StudioZine",
        samples=["drawing", "painting", "photo"],
        tips=[
            "Print at 100% (“actual size”), not “fit to page”, so the folds land in the right places.",
            "Home printers can't print right to the edge of the paper. Keep words away from the edges, "
            "or leave the white border on.",
            "Your zine is saved in this browser as you go. To move it to another computer, use "
            "“Save project file”.",
        ],
    ),
    Tool(
        "clean-art", "Drawing to Clean Art",
        summary="Take the paper out of a scan or photo of your drawing and get clean files with "
                "clear backgrounds: PNG, SVG, and separate color and ink layers.",
        intro="Upload a scan or photo of your drawings. The paper disappears, each drawing becomes its "
              "own file, and you can download them all at once.",
        module="StudioCleanArt",
        samples=["drawing"],
        tips=[
            "Photos work best in even daylight, with the paper filling the frame.",
            "Dark pens and markers give the cleanest lines. Pencil works too: turn up the ink strength.",
            "The color and ink layers are the files this site's drawings use: the ink layer takes the "
            "page's text color.",
        ],
    ),
    Tool(
        "stickers", "Sticker Sheet",
        summary="Lay out stickers on a page, with or without a white border, plus cut lines for "
                "scissors or a cutting machine.",
        intro="Add pictures, choose sizes and how many of each, and download a sheet to print on "
              "sticker paper.",
        module="StudioStickers",
        samples=["drawing"],
        tips=[
            "Pictures with clear backgrounds make the best stickers. Drawing to Clean Art can "
            "make them from a photo of your drawing.",
            "Turn the white border off to cut right along the edge of the drawing.",
            "The cut line SVG matches the PDF's page size and layout.",
        ],
    ),
    Tool(
        "patterns", "Pattern Maker",
        summary="Repeat a drawing into a seamless pattern for backgrounds, wrapping paper or zine pages.",
        intro="Add one or more drawings, choose how they repeat, and download a tile that repeats "
              "without seams, or a whole page to print.",
        module="StudioPatterns",
        samples=["drawing"],
        tips=[
            "A tile repeats with no visible edges, so it works as a website background or in design apps.",
            "Half drop and brick repeats hide the grid and feel more handmade.",
        ],
    ),
    Tool(
        "palette", "Palette Pull",
        summary="Pull a color palette from a photo, check which colors are easy to read together, and "
                "copy them as code.",
        intro="Upload a photo to see its main colors. Click anywhere on the photo to add that color too.",
        module="StudioPalette",
        samples=["painting", "photo"],
        tips=[
            "Contrast checks follow the WCAG guidelines: 4.5 to 1 for regular text, 3 to 1 for large text.",
            "Copy the colors as CSS variables for a website, or download a swatch card.",
        ],
    ),
    Tool(
        "riso", "Riso Splitter",
        summary="Split a picture into two or three ink layers for risograph printing, with a preview of "
                "the inks printed on top of each other.",
        intro="Choose your inks, see how they overlap, and download one black and white layer per ink "
              "for the printer.",
        module="StudioRiso",
        samples=["painting", "photo", "drawing"],
        tips=[
            "Each layer is black on the file; the risograph adds the color. Darker means more ink.",
            "Ink colors on screen are approximate. Ask your print shop which inks they have.",
            "The registration marks help line the layers up.",
        ],
    ),
    Tool(
        "coloring-page", "Photo to Coloring Page",
        summary="Turn a photo into line art to print and color in.",
        intro="Upload a photo, adjust the detail and line thickness, and print a coloring page.",
        module="StudioColoring",
        samples=["painting", "photo"],
        tips=[
            "Photos with a clear subject and a plain background make the cleanest pages.",
            "Less detail gives younger colorers bigger shapes to fill.",
        ],
    ),
    Tool(
        "notes", "Handwritten Notes",
        summary="Write cards and notes in my handwriting fonts, on plain, lined or dotted paper, and "
                "print them.",
        intro="Pick one of my handwriting fonts, write your message, and print cards, postcards or notecards.",
        module="StudioNotes",
        tips=[
            "“Natural wobble” tilts and shifts each word a little, so the writing looks less like a font.",
            "Cards print several to a sheet: cut on the dashed lines, and fold folded cards on the dotted line.",
        ],
    ),
]


# ---------------------------------------------------------------------------------------------
# Try-it pictures: only drawings I made and photos I took. Each tool page offers the kinds in its
# Tool.samples; a visitor picks one and it goes into the tool as if they had dropped it in.
# ---------------------------------------------------------------------------------------------
@dataclass
class Sample:
    key: str            # also the file name: kovu → kovu.webp (and the tool's download names)
    title: str
    kind: str           # "drawing" (lines on a clear background), "painting" or "photo"
    files: list[str]    # from the project folder: one picture, or a color layer then an ink layer
    alt: str            # what it shows, for screen readers
    ink_black: bool = False  # light lines on a clear background: made black, so they show on paper
    folder: str = ""    # where the site already keeps this picture (docs/assets/<folder>), to share that copy


SAMPLE_KINDS = {"drawing": "My drawings", "painting": "My paintings and illustrations", "photo": "My photos"}

ASSETS = "ui-scrapbook/custom-features/assets"
SAMPLES = [
    Sample("kovu", "Kovu", "drawing", [f"{ASSETS}/kovu-placeholder.png"],
           "A line drawing of Kovu, a dog, with one paw stretched out.", ink_black=True),
    Sample("fish", "Fish", "drawing", [f"{ASSETS}/recipe/fish-color.webp", f"{ASSETS}/recipe/fish-ink.webp"],
           "A fish drawn in marker and pen."),
    Sample("can", "Can of fish", "drawing", [f"{ASSETS}/recipe/can-color.webp", f"{ASSETS}/recipe/can-ink.webp"],
           "A can of fish above a hand pointing down."),
    Sample("bowl", "Bowl", "drawing", [f"{ASSETS}/recipe-bowl.webp"], "A bowl drawn in pen."),
    Sample("pantry-tables", "Food pantry tables", "drawing",
           [f"{ASSETS}/recipe/tables-color.webp", f"{ASSETS}/recipe/tables-ink.webp"],
           "Two tables at a food pantry, one with paper bags of vegetables, one with tote bags of groceries."),
    Sample("walk-bubble", "Walk bubble", "drawing", [f"{ASSETS}/walk-button.webp"],
           "A hand drawn speech bubble that asks: What time should we go on a walk?"),
    Sample("why-bubble", "Why? bubble", "drawing", [f"{ASSETS}/recipe/bubble-why.webp"],
           "A hand lettered speech bubble that says Why?"),
    Sample("how-bubble", "How it works bubble", "drawing", [f"{ASSETS}/recipe/bubble-how.webp"],
           "A hand lettered speech bubble that says How it works."),
    Sample("add-bubble", "Add a recipe bubble", "drawing", [f"{ASSETS}/recipe/bubble-add.webp"],
           "A hand lettered speech bubble that says Add a recipe."),
    Sample("kovu-painting-1", "Kovu painting, warm", "painting", [f"{ASSETS}/kovu-reveal/frame-04.webp"],
           "A painting of Kovu, a brown dog with a teal collar, on swirls of orange, cream and teal.", folder="kovu-reveal"),
    Sample("kovu-painting-2", "Kovu painting, swirls", "painting", [f"{ASSETS}/kovu-reveal/frame-12.webp"],
           "A painting of Kovu, a brown dog with a teal collar, on teal and orange swirls.", folder="kovu-reveal"),
    Sample("kovu-painting-3", "Kovu painting, teal", "painting", [f"{ASSETS}/kovu-reveal/frame-21.webp"],
           "A painting of Kovu, a brown dog with a teal collar, on a soft teal background.", folder="kovu-reveal"),
]
SKIP_SAMPLES: list[str] = []  # keys to leave out, e.g. ["photo-2022-01-beach"]
