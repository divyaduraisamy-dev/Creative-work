"""Words and settings for the county heat map maker (heat_map.py builds the page).

    divyaduraisamy.org/work/heat-map/       built by build_static.py
    heyitskovu.streamlit.app/heat-map       shown by app.py

Edit the words here. In TEXT, {name} is filled in by the page (a number, a county, a date...);
keep those as they are. The script is ui-scrapbook/custom-features/heat-map.js and the styles
heat-map.css (with the Studio's shared controls, studio/studio.css).

The Census API key is NOT kept here: it is read from .streamlit/secrets.toml (census_key = "...")
on your computer and from the app's Secrets on Streamlit Cloud. It is published in the page on
purpose, so visitors' browsers can ask the Census API live (decided 2026-12-22).
"""

APP_NAME = "County heat map"
SLUG = "work/heat-map"  # the page's address on divyaduraisamy.org
STREAMLIT_PATH = "heat-map"  # its address on the Streamlit site

DESCRIPTION = ("Make a heat map for any U.S. county: Landsat satellite surface heat and greenness for every "
               "census tract, with who lives there from the Census, by Divya Duraisamy.")

FIRST_SUMMER = 2013       # the first summer of Landsat 8 (Landsat 7's pictures have gaps; 2012 had no other)
FIRST_CENSUS_YEAR = 2024  # the ACS 5-year set the notebook used; newer sets are picked up when they come out

# The notebook's two heat waves: offered in the Summer list when their county is picked.
EVENTS = [
    {"id": "chicago-1995", "state": "17", "county": "031", "label": "Chicago heat wave, July 1995",
     "window": ["1995-06-22", "1995-08-03"], "peak": "1995-07-13"},
    {"id": "portland-2021", "state": "41", "county": "051", "label": "Portland heat dome, June 2021",
     "window": ["2021-06-07", "2021-07-19"], "peak": "2021-06-28"},
]

# Quick picks: the three counties from the project.
PRESETS = [
    {"label": "Onondaga County, New York, summer 2025", "state": "36", "county": "067", "summer": 2025},
    {"label": "Chicago heat wave, July 1995", "state": "17", "county": "031", "event": "chicago-1995"},
    {"label": "Portland heat dome, June 2021", "state": "41", "county": "051", "event": "portland-2021"},
]

# Map colors, checked with the dataviz palette validator on the white map (each ramp is one hue,
# light to dark, with even steps and a light end that still shows on white). Heat and the hot
# groups use the notebook's red (#af3f27); greenness its olive green; the people layers blue.
COLORS = {
    "heat": ["#eba390", "#da6f54", "#b94224", "#852a12"],     # coolest to hottest quarter
    "green": ["#adbb78", "#899845", "#68751f", "#49530e"],    # least to most green quarter
    "people": ["#84b9f3", "#338ced", "#1b64be", "#0e3d7e"],   # lowest to highest quarter
    "group": {"vulnerable": "#852a12", "crowded": "#b94224", "hot": "#da6f54", "none": "#e3e3e3"},
    # every square: below the county average (blue) through the average (gray) to above it (red)
    "diverging": ["#0e3d7e", "#1b64be", "#338ced", "#84b9f3", "#efefef", "#eba390", "#da6f54", "#b94224", "#852a12"],
}

# 50 states, DC and Puerto Rico: (FIPS code, name).
STATES = [
    ("01", "Alabama"), ("02", "Alaska"), ("04", "Arizona"), ("05", "Arkansas"), ("06", "California"),
    ("08", "Colorado"), ("09", "Connecticut"), ("10", "Delaware"), ("11", "District of Columbia"),
    ("12", "Florida"), ("13", "Georgia"), ("15", "Hawaii"), ("16", "Idaho"), ("17", "Illinois"),
    ("18", "Indiana"), ("19", "Iowa"), ("20", "Kansas"), ("21", "Kentucky"), ("22", "Louisiana"),
    ("23", "Maine"), ("24", "Maryland"), ("25", "Massachusetts"), ("26", "Michigan"), ("27", "Minnesota"),
    ("28", "Mississippi"), ("29", "Missouri"), ("30", "Montana"), ("31", "Nebraska"), ("32", "Nevada"),
    ("33", "New Hampshire"), ("34", "New Jersey"), ("35", "New Mexico"), ("36", "New York"),
    ("37", "North Carolina"), ("38", "North Dakota"), ("39", "Ohio"), ("40", "Oklahoma"), ("41", "Oregon"),
    ("42", "Pennsylvania"), ("44", "Rhode Island"), ("45", "South Carolina"), ("46", "South Dakota"),
    ("47", "Tennessee"), ("48", "Texas"), ("49", "Utah"), ("50", "Vermont"), ("51", "Virginia"),
    ("53", "Washington"), ("54", "West Virginia"), ("55", "Wisconsin"), ("56", "Wyoming"), ("72", "Puerto Rico"),
]

# Words on the page itself (heat_map.py).
PAGE = {
    "back": "Work",
    "title": "Make a heat map for any U.S. county",
    "intro": ("Pick a county and a summer. Your browser finds that summer's clearest Landsat satellite picture, "
              "measures how hot the ground got in every census tract, and asks the Census who lives there: the "
              "method from my IST 769 heat project, made to run for any county."),
    "noscript": "The heat map maker runs in your browser, so it needs JavaScript.",
    "pick_title": "Pick a county",
    "state": "State",
    "state_pick": "Pick a state",
    "county": "County",
    "summer": "Summer",
    "make": "Make the map",
    "size_hint": ("It reads the satellite picture straight from Microsoft's Planetary Computer: up to about 25 MB, "
                  "and 5 to 30 seconds for most counties."),
    "quick_title": "Or start with the project's counties",
    "layers": "Color the tracts by",
    "layer_heat": "Heat",
    "layer_green": "Greenness",
    "layer_group": "Hot and vulnerable",
    "layer_alone": "Older adults living alone",
    "layer_poverty": "Poverty",
    "layer_nocar": "No car",
    "facts_title": "What the map shows",
    "reach_title": "Who to reach first",
    "reach_note": ("The hottest of the hot and vulnerable tracts, with the people a heat response focuses on: "
                   "wellness checks for older adults living alone, rides to cooling centers for households without a car."),
    "all_tracts": "Every tract as a table",
    "csv": "Download the numbers (CSV)",
    "how_title": "How it works",
    "how": [
        "Your browser asks the Census map service for the county's census tracts, and the Census API for who lives "
        "in each one (the newest five-year estimates it has).",
        "It searches Microsoft's Planetary Computer for Landsat pictures of the county that summer, skips any with more "
        "than 20% cloud, and keeps the clearest one from the satellite tile nearest the county. For the two heat waves "
        "it keeps the clear picture nearest the worst day.",
        "It reads only the part of the picture over the county onto a grid of 90 meter squares, and leaves out squares "
        "that are water, cloud or cloud shadow.",
        "Each tract's heat is the average of its clear squares compared with the county average, when at least half of "
        "its land was clear. Tracts are then split into quarters within the county.",
        "A tract is hot and vulnerable when it is in the hottest quarter and also in the top quarter for older adults "
        "living alone, people in poverty or households without a car.",
    ],
    "how_check": ("For the Chicago and Portland heat waves it gives the same results as my notebook, to within a tract "
                  "or two."),
    "sources": ("Data: Census TIGERweb and American Community Survey (Census API); Landsat Collection 2 Level-2 "
                "(USGS), through Microsoft's Planetary Computer. Your browser asks these services directly; nothing "
                "you pick is saved."),
}

# Words the script uses (heat-map.js).
TEXT = {
    "status_start": "Pick a state and a county, then a summer.",
    "status_pick": "Pick a state and a county first.",
    "status_counties_failed": "The county list didn't load. Check your connection and pick the state again.",
    "county_first": "Pick a state first",
    "county_loading": "Loading counties…",
    "county_pick": "Pick a county",
    "summer_option": "Summer {year}",
    "step_tracts": "Finding the census tracts in {place} and asking the Census who lives there…",
    "step_search": "Looking for a clear Landsat picture ({when})…",
    "step_read": "Reading the satellite picture: {percent}%",
    "step_measure": "Measuring every tract…",
    "done": "Done. Point at a tract, or tap it, to see its numbers.",
    "done_no_census": "The map is ready, but the Census numbers didn't load, so only heat and greenness are shown.",
    "err_network": "Couldn't reach one of the data services ({detail}). Try again in a minute.",
    "err_noScene": "No Landsat picture of {place} was clear enough ({when}, at most 20% cloud). Try another summer.",
    "err_noTracts": "The Census map service didn't return any tracts for {place}.",
    "err_noClear": "Clouds covered all of {place} in that picture. Try another summer.",
    "err_picture": "The satellite picture couldn't be read ({detail}). Try another summer.",
    "err_other": "Something went wrong ({detail}). Try again, or try another summer.",
    "result_title": "{place}: {when}",
    "result_sub": "Landsat {n} picture from {date}, {cloud}% cloud cover",
    "map_label": "Map of the census tracts of {place}, {when}, colored by the choice above. The same numbers are in the tables below.",
    "squares": "Show every {res} m square of ground",
    "above_average": "{deg} above the county average",
    "below_average": "{deg} below the county average",
    "county_average": "county average",
    "range": "{low} to {high}",
    "legend_heat": "Surface heat compared with the county average",
    "legend_green": "Greenness (NDVI: plants reflect more near infrared light)",
    "legend_group": "Hottest quarter of tracts, and who lives there",
    "legend_alone": "Households that are one person 65 or older",
    "legend_poverty": "People below the poverty line",
    "legend_nocar": "Households without a car",
    "legend_squares": "Each square's surface heat compared with the county average",
    "legend_unmeasured": "Not enough clear ground, or outside the picture",
    "legend_empty": "No one lives here, or all water",
    "legend_blank_squares": "Blank: water, cloud or outside the picture",
    "q_hottest": "Hottest quarter",
    "q_coolest": "Coolest quarter",
    "q_most_green": "Greenest quarter",
    "q_least_green": "Least green quarter",
    "q_highest": "Highest quarter",
    "q_lowest": "Lowest quarter",
    "q_3": "Third quarter",
    "q_2": "Second quarter",
    "group_vulnerable": "Hot and vulnerable",
    "group_crowded": "Hot and crowded",
    "group_hot": "Hot",
    "group_none": "Not in the hottest quarter",
    "tract_count": "{label} ({n})",
    "tract_name": "Tract {name}",
    "tip_empty": "No one lives here, or all water",
    "tip_unmeasured": "Not enough clear ground in the picture",
    "tip_outside": "Outside this satellite picture",
    "tip_blank_square": "Water, cloud or outside the picture",
    "tip_green": "Greenness {v}",
    "tip_no_green": "No greenness reading",
    "tip_no_share": "No Census number",
    "tip_alone": "{v} of households are one person 65 or older",
    "tip_poverty": "{v} of people below the poverty line",
    "tip_nocar": "{v} of households have no car",
    "tip_people": "{people} people, {alone} older adults living alone, {nocar} households without a car",
    "fact_hottest": "The hottest quarter of tracts ({n}) ran at least {cutoff}, up to {top} in tract {name}.",
    "fact_green": "Greener tracts ran cooler: the greenest quarter averaged {gap}°F cooler than the least green quarter.",
    "fact_green_reverse": "Here greener tracts ran warmer: the greenest quarter averaged {gap}°F warmer than the least green quarter.",
    "fact_vulnerable": ("{v} of the {n} hottest tracts are hot and vulnerable (also in the county's top quarter for older "
                        "adults living alone, poverty or households without a car), home to {people} people."),
    "fact_alone": "{a}% of older adults who live alone are in the hottest quarter of tracts, where {h}% of all households are.",
    "fact_measured": "{m} of {t} tracts had enough clear ground in the picture to measure.",
    "fact_outside": "{n} tracts are outside this satellite picture, so they're left blank.",
    "fact_too_few": "Only {n} tracts here had a reading, too few to split into quarters, so the map shows them without comparing.",
    "col_tract": "Tract",
    "col_heat": "°F vs county average",
    "col_green": "Greenness",
    "col_people": "People",
    "col_alone": "Older adults living alone",
    "col_nocar": "Households without a car",
    "col_under5": "Children under 5",
    "col_poverty": "People in poverty",
    "col_group": "Group",
    "cell_empty": "No one lives here",
    "cell_unmeasured": "Not enough clear ground",
    "cell_outside": "Outside the picture",
    "note_picture_summer": ("The picture is the clearest one that summer from the Landsat tile nearest the county (at most "
                            "20% cloud for the whole tile)."),
    "note_picture_event": ("Clouds rarely leave a clear picture on the worst day, so this is the clear one nearest it: "
                           "{days} days from {peak}. It shows which tracts run hotter on a summer day, not the heat wave itself."),
    "note_detail_full": "Read at full detail (30 m pixels) onto {res} m squares: {mb} MB.",
    "note_detail_preview": "This county is big, so the picture was read from its {pixel} m preview onto {res} m squares ({mb} MB).",
    "note_census": "People: Census American Community Survey five-year estimates, {from} to {to}, asked live from the Census API.",
    "note_census_missing": "The Census numbers didn't load this time, so the people layers are off. Try again later.",
    "note_ground": ("Surface temperature is how hot the ground and roofs were when the satellite passed, in the middle of "
                    "the morning, not the air temperature people feel. The county average counts every square of clear "
                    "land, farms and forest included, so city tracts often sit well above it."),
}
