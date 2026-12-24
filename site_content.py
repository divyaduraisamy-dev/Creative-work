"""Your site's pages and text, in one place.

Both versions of the site read this file:
  - the Streamlit app (app.py), live at heyitskovu.streamlit.app
  - the plain web version (build_static.py), live at divyaduraisamy.org

Edit the text here. Each page is a list of blocks, shown top to bottom:
    Title("...")                 big page heading
    Text("...")                  a paragraph
    Heading("...", anchor="x")   section heading; anchor="about" is where the About link scrolls
    Photo()                      the edge-to-edge photo (Photo(image="file.jpg", alt="...") for another;
                                 title=, date=, place= add a caption on the domain)
    Pet(caption="...")           KOVU, grabbable; Pet(caption="", still=True) for a still drawing
    Torch(hint="...")            hold-and-drag light around KOVU (put it right after Pet)
                                 frames="folder" plays that folder's pictures (in name order) each press
    WalkButton("...")            a pill button you can grab and stretch (Streamlit); on the domain,
                                 the hand-drawn bubble beside KOVU (click only)
    WalkPlanner()                city -> next 12 hours of dog heat risk; opens when WalkButton is pulled
                                 (Streamlit runs walk_planner.py; the plain version uses walk-table.json)
    Waves()                      the wave lines with their credit line
    ThoughtsList()               the list of pieces from the thoughts/ folder (plain web version only)
    Comic("Title", "2026-08-27", folder="...", alts=[...])
                                 a comic: the folder's panels in name order, each with its description;
                                 the lines take the page's text colour (plain web version only)
    Gallery("Illustrations", [Artwork("Title", "2022-12-17", "moments/...webp", place="...", note="...")])
                                 a section of pictures with a caption under each, newest first; an
                                 empty section is left out (plain web version only)
    RecipeFinder(url, why=..., how=..., how_points=[...], note=...)
                                 the Recipe Finder layout on Work: bowl, can, swimming fish, add-a-recipe
                                 form and tables of food (plain web version only)
    KeepOrToss()                 the Keep or Toss app on Work: its drawing (the link), a few points and a
                                 note. Its words live in keep_or_toss_content.py (WORK_ENTRY), next to the
                                 app's own (plain web version only)
    DataStory("Title", path="work/...", folder="projects/...", intro=..., questions=[...],
              charts=[Chart("chart-1.webp", alt=..., caption=...)], findings=[...], note=..., sources=...)
                                 a data project: intro, questions, a sideways row of charts with a caption
                                 under each, what I found, and a link to the whole notebook. On the domain
                                 the notebook gets its own page at path (made from the folder's
                                 notebook.html; see its export.py); Streamlit links to that page.
                                 Charts can be any of the notebook's pictures (chart-N.webp, in notebook
                                 order). tool_path="work/heat-map", tool_text="..." adds a solid button to a
                                 tool made from the project (the county heat map: heat_map.py).
                                 members=True shows it to friends only (both sites)
    ResourceFinder()             the Community Resource Finder's entry on Work; the finder gets its own page
                                 at resource-finder/. Words and sources: resource_finder_content.py; data:
                                 build_resources.py. members=True shows it to friends only (plain web only)
    StudioList()                 the list of Studio tools (plain web version only). Their words are in
                                 studio_content.py; each tool gets its own page at studio/<tool>/

Each page on divyaduraisamy.org ends with a "Next" link to the page after it, in the order below;
the last one opens Contact.

Text and Page take only="domain" (divyaduraisamy.org only) or only="streamlit" (the Streamlit
site only). Without it, both sites show it.

Password page (divyaduraisamy.org): visitors type a phrase first. The right phrase shows everything;
any other phrase lets them in as a guest. Page and Comic take members=True to hide them from guests
(and the page's header link and "Next" links); members-only pages are also left out of the
sitemap and tagged noindex, so search engines skip them until you remove members=True. The phrase itself lives in .streamlit/secrets.toml
as site_phrase = "..." (never in this file); build_static.py publishes only a scrambled hash of it.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

# The Streamlit site (the plain version sends the walk button here, for the walk planner).
STREAMLIT_URL = "https://heyitskovu.streamlit.app"
# The plain web version (the Streamlit site links here for pages it doesn't have, like whole notebooks).
DOMAIN_URL = "https://divyaduraisamy.org"
LINKEDIN = "https://www.linkedin.com/in/divya-duraisamy-936b94260/"
# Your email, stored scrambled so bots reading the code don't see it.
# Make a new code with: uv run python -c "import site_effects as fx; print(fx.encode_email('you@example.com'))"
EMAIL_CODE = "bW9jLmxpYW1nQGtyb3d5bWFzaWFydWRheXZpZA=="


@dataclass
class Title:
    text: str


@dataclass
class Text:
    text: str
    only: str | None = None  # "domain" or "streamlit": show it on that site only


@dataclass
class Heading:
    text: str
    anchor: str | None = None


@dataclass
class Photo:
    image: str | None = None  # file path; None = ui-scrapbook/custom-features/assets/home-photo.jpg
    alt: str = "A person in pink walking across a green field toward tall trees under a blue sky"
    # Caption under the photo, divyaduraisamy.org only (the Streamlit site shows the photo alone).
    title: str = ""           # name of the work
    date: str = ""            # year-month-day it was taken
    place: str = ""


@dataclass
class Pet:
    caption: str = "Pull me"  # "" for no caption
    still: bool = False       # True: the drawing stays put (no grab, stretch or tilt)


@dataclass
class Torch:
    hint: str | None = "Hold and drag around KOVU"
    image: str | None = None  # file path; None = a pattern made from your logo
    frames: str | None = None  # folder of pictures played in name order on each press (wins over image)
    match_drawing: bool = True  # line the pictures up under KOVU's drawing (see DRAWING_BOX)


@dataclass
class WalkButton:
    text: str = "What time should we go on a walk?"
    # divyaduraisamy.org only: the hand-drawn bubble beside KOVU's drawing (transparent line art).
    # The Streamlit site keeps the stretchy pill with the text above.
    drawing: str | None = "ui-scrapbook/custom-features/assets/walk-button.webp"


@dataclass
class WalkPlanner:
    pass


@dataclass
class Waves:
    pass


@dataclass
class ThoughtsList:
    pass


@dataclass
class Comic:
    title: str
    date: str               # year-month-day it was made
    folder: str             # panels as transparent line art (ink = opaque), shown in name order
    alts: list[str] = field(default_factory=list)  # what each panel shows, for screen readers
    only: str | None = "domain"
    members: bool = False   # True: hidden from guests (wrong phrase on the password page)


@dataclass
class Artwork:
    title: str              # "" for none: the caption is just the date and place
    date: str               # when it was made or taken: "2022-12-17", "2021-06" (June 2021) or "Fall 2019"
    image: str              # picture file (metadata stripped; the repository is public)
    place: str = ""         # optional, shown after the date
    note: str = ""          # optional line under the title
    alt: str = ""           # what it shows, for screen readers (the title if empty)


@dataclass
class Project:
    title: str
    url: str                # the link it opens (in a new tab)
    text: str = ""          # a sentence or two about it
    drawing: str | None = None  # optional hand-drawn button (transparent line art) you can pull to open it
    only: str | None = "domain"


@dataclass
class RecipeFinder:
    """The Recipe Finder section on Work, laid out like the page-layout drawing: the bowl (pull it to
    open the app), the can with "Try it out", three fish that swim out of the can as you scroll to
    "why?", "How it works" and "add a recipe", and the tables of food with a note under them."""
    url: str
    why: str
    how: str
    how_points: list[str] = field(default_factory=list)
    how_after: str = ""
    add: str = ""               # the line under "add a recipe"
    note: str = ""              # under the tables of food
    # Where "add a recipe" sends answers: your Google Form's formResponse address and the entry IDs
    # of its questions. Empty = the form shows but says sending opens soon.
    form_action: str = ""
    form_entries: dict[str, str] = field(default_factory=dict)
    only: str | None = "domain"


@dataclass
class KeepOrToss:
    """The Keep or Toss entry on Work. Text, drawing and "friends only" are set in
    keep_or_toss_content.py (WORK_ENTRY, MEMBERS_ONLY), so all of the app's words stay in one file."""
    only: str | None = "domain"


@dataclass
class Chart:
    image: str              # file name in the DataStory's charts/ folder
    alt: str                # what the chart shows, for screen readers
    caption: str            # one line under it: what to take away


@dataclass
class DataStory:
    """A data project on Work: a short version on the page, the whole notebook on its own page."""
    title: str
    path: str               # address of the whole-notebook page on the domain: "work/food-insecurity"
    folder: str             # holds notebook.html and charts/ (made by the folder's export.py)
    intro: str
    questions: list[str] = field(default_factory=list)
    charts: list[Chart] = field(default_factory=list)
    findings: list[str] = field(default_factory=list)
    note: str = ""          # a caveat under the findings
    sources: str = ""
    description: str = ""   # one sentence for search engines (the whole-notebook page)
    link_text: str = "Read the full analysis, with the code"
    tool_path: str = ""     # optional: a tool made from the project ("work/heat-map"), a button above the notebook link
    tool_text: str = ""     # the words on that button
    members: bool = False   # True: friends only (hidden from guests on the domain, left off Streamlit)


@dataclass
class ResourceFinder:
    """The Community Resource Finder on Work (resource_finder.py). members=True: friends only, and so is its page."""
    members: bool = False
    only: str | None = "domain"


@dataclass
class StudioList:
    """The Studio tools, as cards linking to each tool's page (studio.py, studio_content.py)."""
    only: str | None = "domain"


@dataclass
class Gallery:
    heading: str
    pieces: list[Artwork] = field(default_factory=list)
    only: str | None = "domain"


# Where KOVU's drawing (kovu-placeholder.png, the whole image) sits on your paintings, as shares of
# the painting's width and height: [left, top, right, bottom]. Measured from kovujustline.png, the
# line layer of the same canvas (4828 x 6250), so the drawing's lines land on the painted dog.
DRAWING_BOX = [0.007724, 0.047027, 0.959611, 0.793613]


def frame_files(folder: str | Path) -> list[Path]:
    """The pictures in a folder, in name order (frame-04, frame-05, ...)."""
    kinds = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
    return sorted(p for p in Path(folder).iterdir() if p.suffix.lower() in kinds)


@dataclass
class Page:
    title: str      # browser tab title
    path: str       # web address after the domain: "" (home), "work", "kovu"
    blocks: list = field(default_factory=list)
    only: str | None = None  # "domain": only on divyaduraisamy.org (no Streamlit page, no header link there)
    members: bool = False    # True: hidden from guests (wrong phrase on the password page)


# The first page is the home page. The header's links are Work, Moments, KOVU, Thoughts and Studio (plus About and Contact).
PAGES = {
    "home": Page("Welcome!", "", [
        Title("Welcome to the site of Divya Duraisamy"),
        Text("I want this to be a space for me to display all of my work, whether professional, personal, creative or exploratory.", only="domain"),
        Text("I want this to be a space for me to display my creative work and thoughts.", only="streamlit"),
        Photo(title="Afternoon Stroll", date="2021-06-20", place="Genesee Valley Park, Rochester, New York"),
        Heading("I look forward to engaging your mind"),
        Text("Take your time to work through the page and learn more about me."),
        Heading("About", anchor="about"),
        Text("I combine my knowledge of public health and data science to create human centered projects. I want people to regain autonomy over their health. The tools I build turn analysis into something they can actually use. All of my projects have been built to solve problems I have run into personally or noticed while speaking with others through my work. My goal is to improve health equity for all. I also take photos, doodle and write my thoughts, and go hiking with my dog, Kovu, who has inspired some of my projects."),
        Waves(),
    ]),
    "work": Page("Work", "work", [
        Title("Work"),
        Text("Projects I've built are aimed to address specific problems surrounding health equity in locations I've worked.", only="domain"),
        Text("I hope to document the work I’ve done to enhance health equity. I want to document my perspective and reveal how it changes over time. Maybe it will lead me to understand why I think the way I do. I want this to serve as a mix between a collection of memories and life work.", only="streamlit"),
        RecipeFinder(
            "https://macsc-recipe-finder-1.streamlit.app/",
            why="I built this app as a resource to help food pantry clients make the most of the ingredients they receive.",
            how="The app allows anyone to select the ingredients they have on hand to instantly see recipes that match, sorted by",
            how_points=["how quickly they can be made", "type of cooking appliance", "difficulty level", "dietary needs", "time"],
            how_after="so it goes beyond a typical recipe website to help our clients' specific needs.",
            add="Share a recipe you love. Only the name, ingredients and steps are needed.",
            note="Anyone can use this recipe finder, but it was originally inspired to help the Mechanicville Area "
                 "Community Services Center with food preparation access. A lot of our clients had expressed wanting "
                 "suggestions, variety, and healthy options. This is meant to be a resource and not a medical guide.",
            # Answers land in the "Recipe Finder: Add a recipe" Google Form and its Sheet.
            form_action="https://docs.google.com/forms/d/e/1FAIpQLSdoDwBAMTuOuetw1Eajvlo7qOe2tFukEqE0ud5NXKCpSB4_mg/formResponse",
            form_entries={"dish": "entry.828203939", "ingredients": "entry.619778644", "steps": "entry.1807317442",
                          "time": "entry.765439830", "appliance": "entry.1599377564", "difficulty": "entry.224785609",
                          "dietary": "entry.213381143", "name": "entry.445550242"},
        ),
        KeepOrToss(),
        ResourceFinder(members=True),
        DataStory(
            "Who goes hungry in the U.S., and why?",
            path="work/food-insecurity",
            folder="projects/food-insecurity",
            intro="A class project (IST 652) where I joined public data from the USDA, the Bureau of Labor "
                  "Statistics and the CDC to see how income, jobs and rural life relate to food insecurity, "
                  "from the whole country down to counties.",
            questions=[
                "How has food insecurity changed since 2001, and how do the Northeast, Midwest, South and West compare?",
                "Do obesity rates follow income?",
                "Across counties, how does food insecurity relate to unemployment, rural life and income?",
            ],
            charts=[
                Chart("chart-1.webp",
                      alt="Line chart of the share of U.S. households that were food insecure, 2001 to 2024. It jumps "
                          "from 11% to almost 15% in 2008, falls to 10.2% in 2021, then rises to 13.7% by 2024.",
                      caption="Food insecurity jumped with the 2008 recession, hit its lowest point in 2021 while "
                              "pandemic relief was in place, then climbed to 13.7% by 2024."),
                Chart("chart-2.webp",
                      alt="Line chart of food insecurity by region, 2001 to 2024. The South's line is on top every year "
                          "and the Northeast's is usually at the bottom.",
                      caption="The South had the highest rate in all 24 years. In 2020 it rose while every other "
                              "region fell."),
                Chart("chart-3.webp",
                      alt="Line chart of adult obesity by income group, 2011 to 2025. All lines rise; the $75,000 or "
                          "more line is lowest throughout and jumps up in 2021.",
                      caption="Obesity rose for every income group, and the highest earners had the lowest rate "
                              "every year."),
                Chart("chart-4.webp",
                      alt="Scatter plot of county unemployment against food insecurity. Counties form vertical "
                          "stripes, one per state, with a loose upward trend.",
                      caption="Each stripe is a state. More unemployment goes with somewhat more food insecurity, "
                              "but many counties with low unemployment are in high food insecurity states."),
                Chart("chart-5.webp",
                      alt="Overlapping histograms of food insecurity for metro, small-town and rural counties, which "
                          "cover about the same range.",
                      caption="Rural counties average about the same food insecurity as metro counties "
                              "(12.5% and 12.4%), just more spread out."),
                Chart("chart-6.webp",
                      alt="Overlapping histograms of food insecurity for low, middle and high income counties. "
                          "Low income counties dominate the right, higher side.",
                      caption="Low income counties average 13.7% food insecurity and high income counties 11.6%. "
                              "Above 14%, most counties are low income."),
            ],
            findings=[
                "Income separates places most clearly: low income counties average about 2 points more food "
                "insecurity than high income ones.",
                "The South has had the highest food insecurity every year since 2001. Rural counties aren't higher "
                "on average.",
                "Support works: food insecurity hit its lowest point since 2001 while pandemic relief was in place, "
                "and rose again once it ended.",
            ],
            note="The USDA estimates food insecurity by state, so every county shares its state's rate. The county "
                 "charts compare counties across states.",
            sources="Data: USDA food security reports, USDA Food Environment Atlas, USDA Rural-Urban Continuum "
                    "Codes, BLS Local Area Unemployment Statistics, CDC BRFSS.",
            description="Divya Duraisamy's analysis of food insecurity in the U.S.: national trends, regions, "
                        "obesity by income, and how unemployment, rural life and income relate across counties.",
            members=True,
        ),
        DataStory(
            "Where summer heat hits hardest",
            path="work/heat-exposure",
            folder="projects/heat-exposure",
            intro="A class project (IST 769) where I measured how hot the ground gets in every census tract from "
                  "Landsat satellite pictures, matched it with who lives there from the Census, and replayed two "
                  "deadly heat waves: Chicago in 1995 and Portland in 2021. The data moves through MongoDB, Spark "
                  "and Hive, and the results were explored in Kibana.",
            questions=[
                "Which neighborhoods run hottest on a summer day, and who lives there?",
                "Do greener tracts run cooler?",
                "Are the same tracts hot every summer?",
                "Would a simple heat watch rule have caught the Chicago and Portland heat waves, and who should be "
                "reached first?",
            ],
            charts=[
                Chart("chart-8.webp",
                      alt="Map of Onondaga County with every 90 meter square colored by how far it ran above or below "
                          "the county average. Downtown Syracuse and the main roads glow orange; forests and farmland "
                          "are dark purple.",
                      caption="Downtown Syracuse and the main roads ran roughly 20 to 40°F above the county average, "
                              "while forests and farmland sat near zero."),
                Chart("chart-4.webp",
                      alt="Map of greenness for the same county: deep green almost everywhere except a pale patch "
                          "over Syracuse and white lakes.",
                      caption="Greenness is close to the opposite picture: the city is the least green part of "
                              "the county."),
                Chart("chart-9.webp",
                      alt="Scatter plot of Onondaga tracts: share of households that are one person 65 or older "
                          "across, degrees above the county average up. The hottest tracts, above a dashed line, "
                          "spread across the whole range.",
                      caption="The hottest tracts aren't the ones with the most older adults living alone. Many "
                              "earned the vulnerable label from poverty or households without a car instead."),
                Chart("chart-11.webp",
                      alt="Line chart of Portland's daily highs and lows around June 28, 2021, against normal. The "
                          "highs climb to 116°F, far above the dashed normal line, then fall.",
                      caption="Portland's highs climbed day after day to a record 116°F, 38.9°F above the normal "
                              "high, then dropped by more than 20°F."),
                Chart("chart-15.webp",
                      alt="Map of the U.S. in 1 degree squares colored by the day's high on June 28, 2021. The "
                          "darkest squares are in the desert Southwest and in western Oregon and Washington.",
                      caption="On June 28, 2021, the hottest squares (110°F and up) were in the desert Southwest and "
                              "in western Oregon and Washington, where it broke all time records."),
                Chart("chart-20.webp",
                      alt="Two bar charts of how far each day's high ran above normal around each heat wave. Red "
                          "bars, the heat watch days, rise above a dashed line at 10°F.",
                      caption="Two days in a row at 10°F above normal would have started a watch on Chicago's worst "
                              "day, and in Portland three days before the record high."),
            ],
            findings=[
                "Greener tracts are cooler in every county: the greenest quarter ran 9.4°F cooler than the least "
                "green quarter in Cook, 12.8°F in Multnomah and 18.5°F in Onondaga.",
                "In Onondaga, the heat falls on people with the fewest resources: 27 of the 35 hottest tracts are also "
                "high in poverty, households without a car or older adults living alone, home to about 75,000 "
                "people. 25 tracts were in the hottest quarter all three summers.",
                "A simple rule, two days in a row at 10°F or more above normal, flagged both worst days and would have "
                "given Portland three days of notice before its record 116°F.",
            ],
            note="Surface temperature is how hot the ground and roofs get, measured from space, not the air "
                 "temperature people feel. Clouds limit the pictures, so neither heat wave picture is from its "
                 "worst day.",
            sources="Data: Census ACS 2020 to 2024 and TIGERweb, Landsat Collection 2 (Microsoft Planetary "
                    "Computer), NOAA daily weather records, and reports from the CDC, NEJM, AJPH and Multnomah County.",
            description="Divya Duraisamy's analysis of summer heat by neighborhood: Landsat surface heat, greenness "
                        "and Census data for every tract in Onondaga, Cook and Multnomah counties, plus a heat wave "
                        "watch rule.",
            tool_path="work/heat-map",
            tool_text="Make a heat map for any U.S. county",
        ),
        Waves(),
    ]),
    # Illustrations, photos, stories and cartoons not about KOVU. Header label: Moments.
    "moments": Page("Moments", "moments", [
        Title("Seen & Captured"),
        Gallery("Illustrations", [
            Artwork("Untitled", "2022-12-17", "moments/illustrations/2022-12-17-untitled.webp",
                    alt="A colourful marker and crayon drawing of fish among green seaweed in blue water: "
                        "a pink-faced fish peeks out of a striped shell, a large diamond-shaped fish with "
                        "one big eye faces right, and part of another fish shows at the edge."),
        ]),
        Gallery("Photos", [
            Artwork('Rush Rhees', 'Fall 2019', 'moments/photos/2019-fall-library.webp', place='Rochester, New York',
                    alt='Black and white: a domed library with tall columns at dusk, framed by dark trees, two people walking by the steps.'),
            Artwork('Eastman School of Music', 'Fall 2019', 'moments/photos/2019-fall-main-street.webp', place='Rochester, New York',
                    alt='Black and white: the curved front of an old theatre on a corner of Main Street, two people crossing in the foreground.'),
            Artwork('', 'Fall 2019', 'moments/photos/2019-fall-mural.webp', place='Syracuse, New York',
                    alt='Black and white: a man walks past a painted wall with hearts, figures and the word Gemeinschaft.'),
            Artwork('', '2022-01', 'moments/photos/2022-01-kayak.webp', place='Maui, Hawaii',
                    alt='A kayaker paddles on rippling blue water below green mountains with clouds resting on their peaks.'),
            Artwork('', '2022-01', 'moments/photos/2022-01-beach.webp', place='Honolulu, Hawaii',
                    alt='People sit and stand on a sandy beach at golden hour as big waves roll in, trees leaning at the left.'),
            Artwork("Punalu'u Black Sand Beach", '2022-01', 'moments/photos/2022-01-lava-field.webp', place='Big Island, Hawaii',
                    alt='People walk through bright green ground cover beside black lava rock, an old building and palm trees behind.'),
            Artwork('Takeoff', '2022-01', 'moments/photos/2022-01-from-the-plane.webp', place='Hawaiian Air Space',
                    alt='From a plane window: a coastline glowing orange under a band of sunset and a dark grey sky.'),
            Artwork('Library in the Leaves', 'Fall 2019', 'moments/photos/2019-fall-little-library.webp', place='Rochester, New York',
                    alt='Black and white: a little free library among tall leafy plants, a helmet resting on its roof, a house behind.'),
            Artwork('', '2025-06', 'moments/photos/2021-06-pines.webp', place='Minerva, New York',
                    alt='Tall pine trunks on a green lawn beside a still, dark lake that reflects the forest.'),
            Artwork('Bar Harbor', '2026-07', 'moments/photos/2026-07-lighthouse.webp', place='Bar Harbor, Maine',
                    alt='A small white lighthouse with its light glowing, seen through dark pines above calm water at dusk.'),
            Artwork('Sea Star', '2017-02', 'moments/photos/2017-02-sea-star.webp', place='Phuket, Thailand', 
                    alt='Underwater: a snorkeler in blue fins holds up a red and white cushion sea star.'),
            Artwork('', '2017-02', 'moments/photos/2017-02-clownfish.webp', place='Phuket, Thailand', 
                    alt='Underwater: a black, white and orange clownfish close up beside a sea anemone.'),
            Artwork('', '2017-02', 'moments/photos/2017-02-clownfish-pair.webp', place='Phuket, Thailand', 
                    alt='Underwater: two clownfish swim above a reef and its anemones.'),
            Artwork('Playing Thayakaram', 'Fall 2021', 'moments/photos/2021-fall-thayakaram.webp', place='Liverpool, New York',
                    alt='Hands reach toward a game board on the carpet, its pieces in green and yellow.'),
            Artwork('', '2021-06', 'moments/photos/2021-06-blanket.webp', place='Genesee Valley Park', 
                    alt='Black and white: a blanket on the grass with a sketchbook, markers and a phone, bags nearby.'),
            Artwork('', '2023-03', 'moments/photos/2023-03-dixie-national-forest.webp', place='Dixie National Forest', 
                    alt='A Dixie National Forest sign in front of red rock towers, with snow on the ground and clouds above.'),
            Artwork('', '2022-02', 'moments/photos/2022-02-niagara-falls.webp', place='Niagara Falls', 
                    alt='A wide waterfall in winter, its banks covered in snow and ice under a pale pink sky.'),
            Artwork('', '2022-07', 'moments/photos/2022-07-ontario-beach.webp', place='Ontario Beach', 
                    alt='Black and white: people swimming in a calm bay with boats anchored and a tree-lined shore behind.'),
            Artwork('Around the Corner', '2021-06', 'moments/photos/2021-06-around-the-corner.webp', place='Genesee Valley Park', 
                    alt='Black and white: a small dog on the grass by a big tree trunk where a park path curves out of sight.'),
            Artwork('', '2023-03', 'moments/photos/2023-03-bryce-canyon.webp', place='Bryce Canyon', 
                    alt='Snow over rows of orange rock spires at sunset, distant cliffs lit pink beneath the clouds.'),
        ]),
        Gallery("Stories & Cartoons"),
        Waves(),
    ], only="domain", members=True),
    "kovu": Page("KOVU", "kovu", [
        Title("projects inspired by my dog kovu"),
        Pet(caption="", still=True),
        Torch(frames="ui-scrapbook/custom-features/assets/kovu-reveal"),
        WalkButton(),
        WalkPlanner(),
        Comic("Smile", "2026-08-27", folder="ui-scrapbook/custom-features/assets/smile", alts=[
            "The word Smile hand-lettered three times, each one bigger.",
            "There once was a dog. A drawing of Kovu sitting and smiling up.",
            "Who loved to roll, with six drawings of Kovu rolling on his back.",
            "He loved to walk, with Kovu on a winding path under trees, looking back.",
            "He loved to snack, with Kovu looking up at treats tossed through the air.",
            "But most of all, he loved to smile. Two drawings of Kovu smiling and a smiley face.",
        ], members=True),
        Waves(),
    ]),
    # Each piece is a text file in thoughts/ (see thoughts/README.md); this page lists them.
    "thoughts": Page("Thoughts", "thoughts", [
        Title("Thoughts"),
        Text("I hope to document the work I’ve done to enhance health equity. I want to document my perspective and reveal how it changes over time. Maybe it will lead me to understand why I think the way I do. I want this to serve as a mix between a collection of memories and life work."),
        ThoughtsList(),
        Waves(),
    ], only="domain", members=True),
    # Tools for making things (zines, stickers, patterns...). Each tool's page and words: studio_content.py.
    "studio": Page("Studio", "studio", [
        Title("Studio"),
        Text("Tools I made for making things: zines, stickers, patterns, palettes and handwritten notes. "
             "They all run in your browser, so your pictures stay on your computer."),
        StudioList(),
        Waves(),
    ], only="domain", members=True),
}


def shown_on(item, site: str) -> bool:
    """Whether a page or block belongs on this site ("domain" or "streamlit")."""
    only = getattr(item, "only", None)
    return only is None or only == site
