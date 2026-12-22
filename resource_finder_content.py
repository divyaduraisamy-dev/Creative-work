"""Words and sources for the Community Resource Finder (built by resource_finder.py; the data by
build_resources.py).

    APP_NAME, SLUG      the name and web address: divyaduraisamy.org/resource-finder/
    TEXT                every word on the page
    KINDS               the kinds of places, in the order the filters show them
    SNAP_STORE_KINDS    which USDA store types are kept, and as which kind
    SOURCES             every dataset: who publishes it, where, its license, and how to download it
    WORK_ENTRY          the Work page entry

Friends only while the Work page's ResourceFinder block has members=True (site_content.py).
Words: plain, friendly, short sentences, no jargon, no dashes or hyphens (like Keep or Toss).
"""

from __future__ import annotations

from dataclasses import dataclass

APP_NAME = "Community Resource Finder"
SLUG = "resource-finder"

TEXT = {
    "intro": "Find food pantries, free meals, farmers markets, WIC offices and stores that take SNAP/EBT near you.",
    "where": "Where are you?",
    "zip_label": "ZIP code",
    "zip_button": "Search",
    "zip_bad": "Type a 5 digit ZIP code.",
    "zip_unknown": "That ZIP code isn't in the Census list. Try a nearby one.",
    "locate": "Use my location",
    "locating": "Finding you…",
    "locate_denied": "Your browser didn't share your location. Type a ZIP code instead.",
    "near_zip": "ZIP {zip}",
    "near_you": "your location",
    "narrow": "Narrow it down",
    "distance": "How far",
    "miles_option": "{n} miles",
    "kinds": "Show",
    "search_label": "Name or town (optional)",
    "privacy": "Your ZIP code and location stay in your browser. Nothing about you is sent anywhere.",
    "loading": "Looking nearby…",
    "count_one": "1 place within {miles} miles of {where}.",
    "count_many": "{n} places within {miles} miles of {where}.",
    "none": "Nothing found within {miles} miles of {where}. Try a longer distance or turn on more kinds of places.",
    "group_none": "None found within {miles} miles.",
    "more": "Show {n} more",
    "miles": "{d} mi",
    "call": "Call",
    "directions": "Directions",
    "website": "Website",
    "new_tab": "(opens in a new tab)",
    "open_today": "Open today: {hours}",
    "closed_today": "Not open today",
    "call_ahead": "Call ahead to check hours.",
    "stale": "From a list made in {year}. It may be out of date, so call first.",
    "source": "Source: {name}, updated {date}.",
    "source_checked": "Source: {name}, checked {date}.",
    "print": "Print this list",
    "print_head": "Places within {miles} miles of {where}, printed {date}",
    "start": "Type a ZIP code or use your location to see what's nearby.",
    "noscript": "This finder runs in your browser and needs JavaScript turned on.",
    "old_browser": "This page needs a newer browser. Try the latest Chrome, Safari, Firefox or Edge.",
    "load_error": "The list didn't load. Please refresh the page.",
    "note_title": "Before you go",
    "note": "This list comes from public datasets, and places change their hours or close. Please call "
            "ahead when you can. Pantries often have their own rules about who they serve and what to bring.",
    "coverage_title": "Where this works",
    "coverage": "Stores and farmers markets that take SNAP/EBT are listed in every state, from USDA. Food "
                "pantries, free meals and WIC offices are listed where a public list exists:",
    "sources_title": "Sources",
    "sources_note": "Each list belongs to the group that publishes it and is shown as is. Some lists were made "
                    "years ago and are marked so.",
    "back": "Work",
}

# The kinds of places: key → (filter label, one place's label). Filters show them in this order.
KINDS = {
    "pantry": ("Food pantries", "Food pantry"),
    "meal": ("Free meals", "Free meals"),
    "senior": ("Meals for older adults", "Meals for older adults"),
    "kids": ("Meals for kids", "Meals for kids"),
    "market": ("Farmers markets", "Farmers market"),
    "grocery": ("Stores that take SNAP", "Store that takes SNAP/EBT"),
    "restaurant": ("SNAP restaurant meals", "Restaurant that takes SNAP"),
    "wic": ("WIC offices", "WIC office"),
    "help": ("Help with benefits", "Help with benefits"),
}
# Kinds turned on when the page opens (all of them; the results are grouped below).
KINDS_ON = list(KINDS)

# Results come in groups, so free food never gets buried under stores. (key, title, kinds)
GROUPS = [
    {"key": "free", "title": "Free food", "kinds": ["pantry", "meal", "senior", "kids"],
     "empty": "No pantries or free meals from these lists within {miles} miles. The lists don't cover every "
              "area yet: call 211, a free helpline, to find food help near you."},
    {"key": "market", "title": "Farmers markets", "kinds": ["market"]},
    {"key": "help", "title": "WIC and help with benefits", "kinds": ["wic", "help"],
     "empty": "No WIC offices from these lists within {miles} miles. Your state's WIC program can tell you "
              "where the nearest office is."},
    {"key": "snap", "title": "Stores and restaurants that take SNAP/EBT", "kinds": ["grocery", "restaurant"]},
]
MILES = [2, 5, 10, 25, 50]
MILES_DEFAULT = 10

# USDA SNAP store types kept, and the kind each becomes. Convenience stores and "Other" (dollar
# stores, pharmacies, gas stations) are left out to keep the list useful; add them here to show them.
SNAP_STORE_KINDS = {
    "Supermarket": "grocery",
    "Super Store": "grocery",
    "Grocery Store": "grocery",
    "Specialty Store": "grocery",
    "Farmers and Markets": "market",
    "Restaurant Meals Program": "restaurant",
}


@dataclass
class Source:
    key: str            # short name; also data/raw/<key>/
    name: str           # what it's called on the page
    publisher: str
    area: str           # what it covers, in words
    state: str          # two letters, or "" for every state
    page: str           # where people can read about it
    license: str        # its terms, in a few words
    fetch: tuple        # ("arcgis" | "socrata" | "csv" | "snap", url)
    credit: str = ""    # a credit line the publisher asks for, shown with the source
    year: int = 0       # the year the list was made, when it's older than its file date


SOURCES = [
    Source("usda-snap", "SNAP retailer locations", "U.S. Department of Agriculture", "Every state", "",
           "https://www.fns.usda.gov/snap/retailer-locator",
           "Public domain (U.S. government work)",
           ("snap", "https://hub.arcgis.com/api/v3/datasets/8b260f9a10b0459aa441ad8588c2251c_0/downloads/data"
                    "?format=csv&spatialRefId=4326&where=1%3D1")),
    Source("fl-tefap", "TEFAP food distribution sites", "Florida Department of Agriculture and Consumer Services",
           "Florida", "FL", "https://www.arcgis.com/home/item.html?id=fd8b49e22d4e40d49f7e3d0099b6ee4a",
           "Public record, provided as is",
           ("arcgis", "https://gis.fdacs.gov/mapping/rest/services/FNW/FNW_TEFAPS/FeatureServer/0")),
    Source("az-tefap", "TEFAP food providers", "Arizona Department of Economic Security", "Arizona", "AZ",
           "https://www.arcgis.com/home/item.html?id=02a075510d964d89b9e9582260cddecb",
           "Public record, provided as is",
           ("arcgis", "https://services6.arcgis.com/clPWQMwZfdWn4MQZ/arcgis/rest/services/"
                      "TEFAP_20251202_Update_DESGeocoded/FeatureServer/1")),
    Source("de-food", "Food Bank of Delaware partner agencies", "State of Delaware (FirstMap)", "Delaware", "DE",
           "https://www.arcgis.com/home/item.html?id=2df104186b6d401d98155c65c3b06cc8",
           "Public record, provided as is",
           ("arcgis", "https://enterprise.firstmap.delaware.gov/arcgis/rest/services/Society/DE_Food_Resources/FeatureServer/0")),
    Source("pa-philly-food", "Free food and meal sites", "City of Philadelphia", "Philadelphia, PA", "PA",
           "https://opendataphilly.org/datasets/free-food-and-meal-sites/",
           "City of Philadelphia License: public use, free, provided as is",
           ("arcgis", "https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/free_meal_sites/FeatureServer/0"),
           credit="Data from the City of Philadelphia. The City does not endorse this site."),
    Source("pa-philly-markets", "Farmers market locations", "City of Philadelphia", "Philadelphia, PA", "PA",
           "https://opendataphilly.org/datasets/farmers-markets-locations/",
           "City of Philadelphia License: public use, free, provided as is",
           ("arcgis", "https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/Farmers_Markets/FeatureServer/0"),
           credit="Data from the City of Philadelphia. The City does not endorse this site."),
    Source("pa-montco", "Food distribution", "Montgomery County, Pennsylvania", "Montgomery County, PA", "PA",
           "https://www.arcgis.com/home/item.html?id=72c4b345746642528c20d6fbb58a1f48",
           "Free and open, provided as is",
           ("arcgis", "https://services1.arcgis.com/kOChldNuKsox8qZD/arcgis/rest/services/"
                      "Montgomery_County_Food_Distribution/FeatureServer/2")),
    Source("pa-dauphin", "Food assistance", "Dauphin County, Pennsylvania", "Dauphin County, PA", "PA",
           "https://www.arcgis.com/home/item.html?id=3bc722bac8d5496186f21d4f973d9045",
           "Public record, provided as is",
           ("arcgis", "https://services2.arcgis.com/EEtiX55QzkHKYQKY/arcgis/rest/services/"
                      "Dauphin_County_Food_Assistance_WFL1/FeatureServer/0")),
    Source("pa-allegheny-markets", "Farmers markets that take WIC and senior checks", "Allegheny County (WPRDC)",
           "Allegheny County, PA", "PA", "https://data.wprdc.org/dataset/allegheny-county-farmers-markets-locations",
           "CC0 (no rights reserved)",
           ("csv", "https://data.wprdc.org/datastore/dump/0d99978a-ccf6-4315-af5a-a95acec87a9f")),
    Source("va-fairfax", "Food access sites", "Fairfax County, Virginia", "Fairfax County, VA", "VA",
           "https://www.arcgis.com/home/item.html?id=0c9e206f6643481e983053349f219d87",
           "Public record, provided as is",
           ("arcgis", "https://services1.arcgis.com/ioennV6PpG5Xodq0/arcgis/rest/services/"
                      "service_28906b317c7e44cab3c60a88f8dc6dc3_form/FeatureServer/0")),
    Source("va-pantries", "Food pantries", "Virginia Open Data Portal (Federation of Virginia Food Banks)",
           "Virginia", "VA", "https://data.virginia.gov/dataset/food-pantries",
           "Open Data Commons Attribution (as listed by the portal)",
           ("csv", "https://data.virginia.gov/dataset/6ff474cd-29ac-4ee5-8431-f765bac9fea9/resource/"
                   "6e6ce431-bc23-4f06-b05c-f875ab51802d/download/rows.csv"),
           year=2023),
    Source("wa-seattle", "Emergency food and meals", "City of Seattle Human Services", "Seattle and King County, WA", "WA",
           "https://cos-data.seattle.gov/d/kkzf-ntnu", "Public domain",
           ("socrata", "https://cos-data.seattle.gov/resource/kkzf-ntnu.json")),
    Source("wa-wic", "WIC clinics", "Washington State Department of Health", "Washington", "WA",
           "https://www.arcgis.com/home/item.html?id=388ecb3cd6af4829bad72dd8c795ba98",
           "Public record, provided as is",
           ("arcgis", "https://services8.arcgis.com/rGGrs6HCnw87OFOT/arcgis/rest/services/Clinics/FeatureServer/0")),
    Source("md-pg", "Food assistance directory", "Prince George's County, Maryland", "Prince George's County, MD", "MD",
           "https://data.princegeorgescountymd.gov/d/d7ae-zbbv", "Public record, provided as is",
           ("socrata", "https://data.princegeorgescountymd.gov/resource/d7ae-zbbv.json")),
    Source("md-montgomery-markets", "Farmers markets and farm stands", "Montgomery County, Maryland",
           "Montgomery County, MD", "MD", "https://data.montgomerycountymd.gov/d/5bba-wcx9",
           "Public record, provided as is",
           ("socrata", "https://data.montgomerycountymd.gov/resource/5bba-wcx9.json")),
    Source("nj-pantries", "Food pantries (NJ Food Asset Inventory)", "New Jersey Department of Environmental Protection",
           "New Jersey", "NJ", "https://www.arcgis.com/home/item.html?id=42a2ddc34ee148399fde9c51ef74abe4",
           "NJDEP data distribution terms",
           ("arcgis", "https://services1.arcgis.com/QWdNfRs7lkPq4g4Q/arcgis/rest/services/"
                      "NJ_Food_Waste_Reduction_Layers/FeatureServer/7"),
           credit="This site uses New Jersey Department of Environmental Protection data, but this product "
                  "has not been verified by NJDEP and is not state authorized.",
           year=2022),
    Source("nj-somerset", "Community food resources", "Somerset County, New Jersey", "Somerset County, NJ", "NJ",
           "https://www.arcgis.com/home/item.html?id=66d202b61bc2493baf2d697dd746af5e",
           "Public record, provided as is",
           ("arcgis", "https://services2.arcgis.com/2g2XvfUywwLJoF2c/arcgis/rest/services/"
                      "Somerset_County_Community_Food_Resources/FeatureServer/0")),
    Source("co-denver", "Food assistance", "City and County of Denver", "Denver, CO", "CO",
           "https://www.arcgis.com/home/item.html?id=26c4b54a14cb434493ed6257d6cde718",
           "Public record, provided as is",
           ("arcgis", "https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/arcgis/rest/services/ODC_HLTH_FOODASSIST_P/FeatureServer/473")),
    Source("mn-hennepin", "Food resources", "Hennepin County, Minnesota", "Hennepin County, MN", "MN",
           "https://www.arcgis.com/home/item.html?id=49144bf2181147dcb1916c56b0dc5371",
           "Public record, provided as is",
           ("arcgis", "https://gis.hennepin.us/arcgis/rest/services/HennepinData/HEALTH/MapServer/3")),
    Source("nc-durham", "Food pantries", "Durham County, North Carolina", "Durham, NC", "NC",
           "https://www.arcgis.com/home/item.html?id=8d4c210382d145cb99fd073218f80562",
           "Public record, provided as is",
           ("arcgis", "https://services2.arcgis.com/G5vR3cOjh6g2Ed8E/arcgis/rest/services/Food_Resources/FeatureServer/2")),
    Source("nc-durham-markets", "Farmers markets", "Durham County, North Carolina", "Durham, NC", "NC",
           "https://www.arcgis.com/home/item.html?id=8d4c210382d145cb99fd073218f80562",
           "Public record, provided as is",
           ("arcgis", "https://services2.arcgis.com/G5vR3cOjh6g2Ed8E/arcgis/rest/services/Food_Resources/FeatureServer/1")),
    Source("oh-stark", "Food pantries", "Stark County, Ohio", "Stark County, OH", "OH",
           "https://www.arcgis.com/home/item.html?id=550b6603f88c49ac9fab3448fa005d33",
           "Public record, provided as is",
           ("arcgis", "https://services2.arcgis.com/1JiK2PayqrHvvJhM/arcgis/rest/services/Stark_County_Food_Pantries/FeatureServer/0")),
    Source("tx-dallas-wic", "WIC clinics", "City of Dallas", "Dallas, TX", "TX",
           "https://www.dallasopendata.com/d/8z5m-ahhm", "Public record, provided as is",
           ("socrata", "https://www.dallasopendata.com/resource/8z5m-ahhm.json")),
    Source("ca-wic-markets", "WIC authorized farmers markets", "California Department of Public Health",
           "California", "CA", "https://data.ca.gov/dataset/wic-enabled-farmers-and-authorized-farmers-markets",
           "Creative Commons Attribution (CC BY)",
           ("csv", "https://data.chhs.ca.gov/dataset/29e1c07b-4a4a-46e4-b25d-de180802d0a1/resource/"
                   "99ebc5b3-314c-4d54-b257-c8a8c26bb8c6/download/ca-farmersmarket.csv"),
           credit="Locations found with the U.S. Census Bureau geocoder."),
    Source("ca-santa-clara-senior", "Senior nutrition dining sites", "County of Santa Clara", "Santa Clara County, CA",
           "CA", "https://data.sccgov.org/d/b5zy-63w9", "Public record, provided as is",
           ("socrata", "https://data.sccgov.org/resource/b5zy-63w9.json")),
]

# The ArcGIS layer behind the USDA download (only read for its last update date).
SNAP_LAYER = "https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0"

ZCTA_URL = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_zcta_national.zip"
ZCTA_SOURCE = "U.S. Census Bureau ZIP Code Tabulation Areas Gazetteer (public domain)"

WORK_ENTRY = {
    "text": "A finder for food pantries, free meals, farmers markets and stores that take SNAP/EBT, built "
            "from public data. It searches near a ZIP code without sending anyone's location anywhere.",
    "link_text": "Open the Community Resource Finder",
}
