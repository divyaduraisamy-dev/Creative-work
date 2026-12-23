/*
  Heat map maker: pick a U.S. county and a summer. The page finds that summer's clearest Landsat
  picture, measures how hot the ground got in every census tract compared with the county average,
  and asks the Census API who lives there: the method of Divya's IST 769 notebook
  (projects/heat-exposure), run in the visitor's browser with no server.

  Used by: divyaduraisamy.org/work/heat-map/   (build_static.py, through heat_map.py)
           heyitskovu.streamlit.app/heat-map    (app.py, through site_effects.heat_map)
  Start:   HeatMapMaker.init("h-map", options)  options (words, states, Census key) come from heat_map.py

  Modules
    HeatMapGeo     map projections: equal-area Albers (the notebook's EPSG:5070 grid) and UTM
    HeatMapTiff    reads only the needed tiles of a Cloud Optimized GeoTIFF (range requests)
    HeatMapEngine  the data and the math; needs no page, so it can be tested on its own
    HeatMapMaker   the page: the form, the map, its legend and the tables (#h-map)

  Data, asked live each time
    TIGERweb (Census): county list and tract outlines       no key
    Census API: ACS 5-year numbers for each tract            the key from .streamlit/secrets.toml;
                                                             the newest year it has is used
    Microsoft Planetary Computer: Landsat Collection 2       catalog search, a free reading token,
                                                             then the picture's tiles
*/

const HeatMapGeo = {
  RAD: Math.PI / 180,

  /* Albers equal-area conic on GRS80 (Snyder, Map Projections: A Working Manual, 14-1 to 14-21).
     albers(29.5, 45.5, 23, -96) is EPSG:5070, the grid the notebook used. */
  albers(lat1, lat2, lat0, lon0) {
    const a = 6378137, e2 = 0.0066943800229, e = Math.sqrt(e2), rad = this.RAD;
    const q = (phi) => {
      const s = Math.sin(phi);
      return (1 - e2) * (s / (1 - e2 * s * s) - (1 / (2 * e)) * Math.log((1 - e * s) / (1 + e * s)));
    };
    const m = (phi) => Math.cos(phi) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
    const m1 = m(lat1 * rad), m2 = m(lat2 * rad), q1 = q(lat1 * rad), q2 = q(lat2 * rad), q0 = q(lat0 * rad);
    const n = (m1 * m1 - m2 * m2) / (q2 - q1);
    const C = m1 * m1 + n * q1;
    const rho0 = (a * Math.sqrt(C - n * q0)) / n;
    const l0 = lon0 * rad;
    return {
      forward(lon, lat) {
        const rho = (a * Math.sqrt(C - n * q(lat * rad))) / n;
        const theta = n * (lon * rad - l0);
        return [rho * Math.sin(theta), rho0 - rho * Math.cos(theta)];
      },
      inverse(x, y) {
        const dy = rho0 - y;
        const rho = Math.hypot(x, dy);
        const theta = Math.atan2(x, dy);
        const qv = (C - ((rho * n) / a) ** 2) / n;
        let phi = Math.asin(Math.max(-1, Math.min(1, qv / 2)));
        for (let i = 0; i < 10; i++) {
          const s = Math.sin(phi), w = 1 - e2 * s * s;
          const step = ((w * w) / (2 * Math.cos(phi))) *
            (qv / (1 - e2) - s / w + (1 / (2 * e)) * Math.log((1 - e * s) / (1 + e * s)));
          phi += step;
          if (Math.abs(step) < 1e-12) break;
        }
        return [(l0 + theta / n) / rad, phi / rad];
      },
    };
  },

  /* Transverse Mercator on WGS84 for a UTM zone (Snyder 8-9 and 8-10); epsg is 326zz (north) or 327zz. */
  utm(epsg) {
    const zone = epsg % 100, south = Math.floor(epsg / 100) === 327;
    const a = 6378137, f = 1 / 298.257223563, e2 = f * (2 - f), ep2 = e2 / (1 - e2), k0 = 0.9996, rad = this.RAD;
    const e4 = e2 * e2, e6 = e4 * e2;
    const l0 = (zone * 6 - 183) * rad;
    const M = (phi) => a * ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi
      - ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi)
      + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi)
      - ((35 * e6) / 3072) * Math.sin(6 * phi));
    return {
      forward(lon, lat) {
        const phi = lat * rad, s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
        const N = a / Math.sqrt(1 - e2 * s * s), T = t * t, Cc = ep2 * c * c, A = c * (lon * rad - l0);
        const x = k0 * N * (A + ((1 - T + Cc) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * Cc - 58 * ep2) * A ** 5) / 120) + 500000;
        const y = k0 * (M(phi) + N * t * ((A * A) / 2 + ((5 - T + 9 * Cc + 4 * Cc * Cc) * A ** 4) / 24
          + ((61 - 58 * T + T * T + 600 * Cc - 330 * ep2) * A ** 6) / 720));
        return [x, south ? y + 10000000 : y];
      },
    };
  },
};

const HeatMapTiff = {
  LIMIT: 8,          // requests at once (browsers allow about 6 per host anyway)
  HEAD: 65536,       // bytes read first: a COG keeps its directory and tile index at the start
  active: 0,
  waiting: [],

  slot() {
    if (this.active < this.LIMIT) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  },

  release() {
    const next = this.waiting.shift();
    if (next) next();
    else this.active -= 1;
  },

  /* Bytes start..end (inclusive) of a file. */
  async range(url, start, end) {
    await this.slot();
    try {
      const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
      if (response.status !== 206 && response.status !== 200) {
        throw Object.assign(new Error(`The satellite picture answered ${response.status}.`), { code: "picture" });
      }
      const buffer = await response.arrayBuffer();
      return response.status === 200 ? buffer.slice(start, end + 1) : buffer;
    } finally {
      this.release();
    }
  },

  /* The file's levels (full size, then smaller previews) and where it sits on the ground. */
  async open(url) {
    let head = await this.range(url, 0, this.HEAD - 1);
    let view = new DataView(head);
    const le = view.getUint16(0) === 0x4949;
    if (view.getUint16(2, le) !== 42) throw Object.assign(new Error("Not a GeoTIFF this page can read."), { code: "picture" });
    const span = async (offset, length) => {
      if (offset + length <= head.byteLength) return new DataView(head, offset, length);
      return new DataView(await this.range(url, offset, offset + length - 1));
    };
    const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8, 16: 8 };
    const values = async (entry) => {
      const size = sizes[entry.type] || 4;
      const length = entry.count * size;
      const dv = length <= 4 ? new DataView(head, entry.at + 8, 4) : await span(view.getUint32(entry.at + 8, le), length);
      const read = {
        1: (o) => dv.getUint8(o), 2: (o) => dv.getUint8(o), 3: (o) => dv.getUint16(o, le), 4: (o) => dv.getUint32(o, le),
        12: (o) => dv.getFloat64(o, le), 16: (o) => Number(dv.getBigUint64(o, le)),
      }[entry.type] || ((o) => dv.getUint32(o, le));
      const out = new Float64Array(entry.count);
      for (let i = 0; i < entry.count; i += 1) out[i] = read(i * size);
      return out;
    };
    const ifds = [];
    let offset = view.getUint32(4, le);
    while (offset) {
      if (offset + 2 > head.byteLength) {
        head = await this.range(url, 0, offset + 65535);
        view = new DataView(head);
      }
      const count = view.getUint16(offset, le);
      if (offset + 6 + count * 12 > head.byteLength) {
        head = await this.range(url, 0, offset + 6 + count * 12 + 65535);
        view = new DataView(head);
      }
      const tags = {};
      for (let i = 0; i < count; i += 1) {
        const at = offset + 2 + i * 12;
        tags[view.getUint16(at, le)] = { type: view.getUint16(at + 2, le), count: view.getUint32(at + 4, le), at };
      }
      ifds.push(tags);
      offset = view.getUint32(offset + 2 + count * 12, le);
    }
    const one = async (tags, tag, fallback) => (tags[tag] ? (await values(tags[tag]))[0] : fallback);
    const levels = [];
    for (const tags of ifds) {
      if ((await one(tags, 254, 0)) & 4) continue;  // a transparency mask, not a picture
      if (!tags[322]) throw Object.assign(new Error("The picture isn't tiled."), { code: "picture" });
      levels.push({
        width: await one(tags, 256), height: await one(tags, 257),
        tileW: await one(tags, 322), tileH: await one(tags, 323),
        offsets: await values(tags[324]), counts: await values(tags[325]),
        compression: await one(tags, 259, 1), predictor: await one(tags, 317, 1),
        bits: await one(tags, 258, 16), format: await one(tags, 339, 1),
      });
    }
    const first = ifds[0];
    const scale = await values(first[33550]);
    const tie = await values(first[33922]);
    const keys = first[34735] ? await values(first[34735]) : new Float64Array(0);
    let epsg = null, point = false;
    for (let i = 4; i + 3 < keys.length; i += 4) {
      if (keys[i] === 3072 && keys[i + 1] === 0) epsg = keys[i + 3];      // ProjectedCSTypeGeoKey
      if (keys[i] === 1025 && keys[i + 1] === 0) point = keys[i + 3] === 2; // RasterPixelIsPoint
    }
    // GDAL's rule: a "pixel is point" tie point marks a pixel's center, so the corner is half a pixel out.
    const originX = tie[3] - tie[0] * scale[0] - (point ? scale[0] / 2 : 0);
    const originY = tie[4] + tie[1] * scale[1] + (point ? scale[1] / 2 : 0);
    const full = levels[0];
    for (const level of levels) {
      level.pixelX = (scale[0] * full.width) / level.width;
      level.pixelY = (scale[1] * full.height) / level.height;
      level.across = Math.ceil(level.width / level.tileW);
    }
    if (full.bits !== 16 || full.format !== 1) throw Object.assign(new Error("Unexpected picture format."), { code: "picture" });
    return { url, le, levels, originX, originY, epsg };
  },

  /* Unpack one tile into 16-bit values. */
  async decode(bytes, level, le) {
    let raw;
    if (level.compression === 1) {
      raw = bytes.slice();
    } else if (level.compression === 8 || level.compression === 32946) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
      raw = new Uint8Array(await new Response(stream).arrayBuffer());
    } else {
      throw Object.assign(new Error(`Unsupported compression (${level.compression}).`), { code: "picture" });
    }
    if (!le) for (let i = 0; i + 1 < raw.length; i += 2) [raw[i], raw[i + 1]] = [raw[i + 1], raw[i]];
    const values = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
    if (level.predictor === 2) {
      for (let y = 0; y < level.tileH; y += 1) {
        const row = y * level.tileW;
        for (let x = 1; x < level.tileW; x += 1) values[row + x] += values[row + x - 1];
      }
    }
    return values;
  },

  /* Read the listed tiles of one level; tiles stored next to each other come in one request. */
  async read(file, levelIndex, tiles, onTile) {
    const level = file.levels[levelIndex];
    const out = new Map();
    const stored = tiles.filter((k) => level.counts[k] > 0).sort((a, b) => level.offsets[a] - level.offsets[b]);
    const runs = [];
    for (const k of stored) {
      const start = level.offsets[k], end = start + level.counts[k];
      const last = runs[runs.length - 1];
      if (last && start === last.end && end - last.start <= 4194304) {
        last.end = end;
        last.members.push(k);
      } else {
        runs.push({ start, end, members: [k] });
      }
    }
    for (const k of tiles) if (!(level.counts[k] > 0) && onTile) onTile();  // empty tiles: nothing to read
    await Promise.all(runs.map(async (run) => {
      const buffer = await this.range(file.url, run.start, run.end - 1);
      for (const k of run.members) {
        out.set(k, await this.decode(new Uint8Array(buffer, level.offsets[k] - run.start, level.counts[k]), level, file.le));
        if (onTile) onTile();
      }
    }));
    return out;
  },
};

const HeatMapEngine = {
  TIGER: "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb",
  STAC: "https://planetarycomputer.microsoft.com/api/stac/v1/search",
  TOKEN: "https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l2",
  CENSUS: "https://api.census.gov/data",
  // The notebook's Census variables: people, adults 65 and older (12 age groups), children under 5,
  // poverty, older adults living alone and households without a car.
  VARS: ["B01003_001E",
    "B01001_020E", "B01001_021E", "B01001_022E", "B01001_023E", "B01001_024E", "B01001_025E",
    "B01001_044E", "B01001_045E", "B01001_046E", "B01001_047E", "B01001_048E", "B01001_049E",
    "B01001_003E", "B01001_027E", "B17001_001E", "B17001_002E", "B11007_001E", "B11007_003E",
    "B08201_001E", "B08201_002E"],
  MAX_CLOUD: 20,      // skip pictures with more cloud than this (percent), as in the notebook
  GRID_RES: 90,       // grid squares, meters (bigger for big counties, see MAX_CELLS)
  MAX_CELLS: 1600000, // keeps big counties quick: their squares grow in 90 m steps
  MIN_CLEAR: 0.5,     // a tract counts when at least half its land was clear
  OUTSIDE_CONUS: ["02", "15", "60", "66", "69", "72", "78"],

  fail(code, message) {
    return Object.assign(new Error(message || code), { code });
  },

  async json(url) {
    let response;
    try {
      response = await fetch(url);
    } catch (err) {
      throw this.fail("network", `Couldn't reach ${new URL(url).host}.`);
    }
    if (!response.ok) throw this.fail("network", `${new URL(url).host} answered ${response.status}.`);
    return response.json();
  },

  async counties(state) {
    if (!/^\d{2}$/.test(state)) return [];
    const params = new URLSearchParams({
      where: `STATE='${state}'`, outFields: "NAME,COUNTY", returnGeometry: "false", orderByFields: "NAME", f: "json",
    });
    const data = await this.json(`${this.TIGER}/State_County/MapServer/1/query?${params}`);
    return (data.features || []).map((f) => ({ county: f.attributes.COUNTY, name: f.attributes.NAME }));
  },

  /* Tract outlines, simplified to about 20 m (the grid squares are 90 m). */
  async tracts(state, county) {
    if (!/^\d{2}$/.test(state) || !/^\d{3}$/.test(county)) throw this.fail("noTracts");
    const params = new URLSearchParams({
      where: `STATE='${state}' AND COUNTY='${county}'`,
      outFields: "GEOID,BASENAME,AREALAND,INTPTLAT,INTPTLON",
      outSR: "4326", returnGeometry: "true", maxAllowableOffset: "0.0002", geometryPrecision: "5", f: "geojson",
    });
    const data = await this.json(`${this.TIGER}/Tracts_Blocks/MapServer/0/query?${params}`);
    return (data.features || []).filter((f) => f.geometry).map((f) => ({
      geoid: String(f.properties.GEOID),
      name: String(f.properties.BASENAME),
      land: Number(f.properties.AREALAND) / 1e6,
      lat: Number(f.properties.INTPTLAT),
      lon: Number(f.properties.INTPTLON),
      rings: f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates.flat(),
    })).sort((a, b) => a.geoid.localeCompare(b.geoid));
  },

  /* ACS 5-year numbers for every tract, from the newest year the Census API has (live updates):
     it tries last year's set first and steps back to firstYear. Returns null without a key. */
  async census(state, county, key, firstYear) {
    if (!key) return null;
    const store = typeof sessionStorage === "undefined" ? null : sessionStorage;
    const newest = new Date().getFullYear() - 1;
    const known = Number(store && store.getItem("heat-map-acs-year")) || 0;
    const years = [];
    for (let y = newest; y >= firstYear; y -= 1) if (!known || y <= known) years.push(y);
    for (const year of years) {
      const params = new URLSearchParams();
      params.append("get", ["NAME", ...this.VARS].join(","));
      params.append("for", "tract:*");
      params.append("in", `state:${state}`);
      params.append("in", `county:${county}`);
      params.append("key", key);
      try {
        const response = await fetch(`${this.CENSUS}/${year}/acs/acs5?${params}`);
        if (!response.ok) continue;
        const rows = await response.json();
        if (!Array.isArray(rows) || !Array.isArray(rows[0])) continue;
        if (store) store.setItem("heat-map-acs-year", String(year));
        return { year, rows: this.censusRows(rows) };
      } catch (err) {
        continue;  // not out yet, or the key was refused: try the year before
      }
    }
    return null;
  },

  censusRows(rows) {
    const head = rows[0];
    const at = Object.fromEntries(head.map((name, i) => [name, i]));
    const out = new Map();
    for (const r of rows.slice(1)) {
      const v = (name) => {
        const x = Number(r[at[name]]);
        return r[at[name]] !== null && Number.isFinite(x) && x >= 0 ? x : null;
      };
      const sum = (names) => names.reduce((total, name) => (total === null || v(name) === null ? null : total + v(name)), 0);
      out.set(`${r[at.state]}${r[at.county]}${r[at.tract]}`, {
        pop: v("B01003_001E"),
        pop65: sum(this.VARS.slice(1, 13)),
        under5: sum(["B01001_003E", "B01001_027E"]),
        povUniverse: v("B17001_001E"), povBelow: v("B17001_002E"),
        households: v("B11007_001E"), alone65: v("B11007_003E"),
        vehHouseholds: v("B08201_001E"), noCar: v("B08201_002E"),
      });
    }
    return out;
  },

  /* The notebook's tract_profile: each tract's people and shares. Tracts with no people or no
     land are left out (null), as there. */
  profile(tracts, census) {
    if (!census) return null;
    const share = (a, b) => (a === null || b === null || b === 0 ? null : a / b);
    return tracts.map((t) => {
      const c = census.rows.get(t.geoid);
      if (!c || !(c.pop > 0) || !(t.land > 0)) return null;
      return {
        ...c,
        density: c.pop / t.land,
        share65: share(c.pop65, c.pop),
        sharePoverty: share(c.povBelow, c.povUniverse),
        shareAlone: share(c.alone65, c.households),
        shareNoCar: share(c.noCar, c.vehHouseholds),
      };
    });
  },

  /* Search box and center from the tracts' inside points (the notebook used tract_profile's). */
  extent(tracts, profile) {
    let picked = profile ? tracts.filter((t, i) => profile[i]) : [];
    if (!picked.length) picked = tracts.filter((t) => t.land > 0);
    if (!picked.length) picked = tracts;
    const lons = picked.map((t) => t.lon), lats = picked.map((t) => t.lat);
    const sum = (list) => list.reduce((t, x) => t + x, 0);
    return {
      bbox: [Math.min(...lons) - 0.1, Math.min(...lats) - 0.1, Math.max(...lons) + 0.1, Math.max(...lats) + 0.1],
      center: [sum(lons) / lons.length, sum(lats) / lats.length],
    };
  },

  /* Every Landsat picture over the box in the date window (Landsat 7 is skipped: its pictures have
     empty stripes after 2003). */
  async scenes(bbox, window) {
    const params = new URLSearchParams({
      collections: "landsat-c2-l2", bbox: bbox.map((x) => x.toFixed(6)).join(","), datetime: `${window[0]}/${window[1]}`, limit: "200",
    });
    let url = `${this.STAC}?${params}`;
    const items = [];
    for (let page = 0; url && page < 5; page += 1) {
      const data = await this.json(url);
      items.push(...(data.features || []));
      const next = (data.links || []).find((link) => link.rel === "next" && (!link.method || link.method === "GET"));
      url = next ? next.href : null;
    }
    return items.filter((item) => item.properties.platform !== "landsat-7").map((item) => {
      const p = item.properties, a = item.assets;
      const heat = a.lwir11 || a.lwir;  // Landsat 4 and 5 call the heat band lwir
      if (!heat || !a.qa_pixel || !a.red || !a.nir08) return null;
      return {
        id: item.id, date: p.datetime.slice(0, 10), platform: p.platform, cloud: Number(p["eo:cloud_cover"]),
        path: Number(p["landsat:wrs_path"]), row: Number(p["landsat:wrs_row"]), bbox: item.bbox,
        hrefs: { st: heat.href, qa: a.qa_pixel.href, red: a.red.href, nir: a.nir08.href },
      };
    }).filter(Boolean);
  },

  /* The notebook's pick: the satellite tile whose center is nearest the county's, then within it
     the picture nearest the worst day (heat waves) or the clearest (summers), at most 20% cloud. */
  pickScene(scenes, center, peak) {
    if (!scenes.length) return null;
    const off = (s) => Math.abs((s.bbox[0] + s.bbox[2]) / 2 - center[0]) + Math.abs((s.bbox[1] + s.bbox[3]) / 2 - center[1]);
    const best = scenes.reduce((a, b) => (off(b) < off(a) ? b : a));
    const day = (d) => Number(d.slice(5, 7)) * 31 + Number(d.slice(8, 10));
    const fromPeak = (s) => (peak ? Math.abs(day(s.date) - day(peak)) : 0);
    const clear = scenes.filter((s) => s.path === best.path && s.row === best.row && s.cloud <= this.MAX_CLOUD);
    clear.sort((a, b) => fromPeak(a) - fromPeak(b) || a.cloud - b.cloud);
    return clear[0] ? { ...clear[0], fromPeak: fromPeak(clear[0]) } : null;
  },

  /* One grid of equal squares over the county (equal-area Albers, EPSG:5070 like the notebook),
     with each square's tract: 0 outside every tract, k + 1 for tract k. The grid stops at the
     picture's edge (box = the picture's bounding box), so a county with far-off islands (Honolulu)
     or bigger than one picture keeps small squares; the notebook's counties fit inside theirs. */
  grid(tracts, center, state, box) {
    const proj = this.OUTSIDE_CONUS.includes(state)
      ? HeatMapGeo.albers(center[1] - 3, center[1] + 3, center[1] - 5, center[0])
      : HeatMapGeo.albers(29.5, 45.5, 23, -96);
    const shapes = tracts.map((t) => t.rings.map((ring) => ring.map(([lon, lat]) => proj.forward(lon, lat))));
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const rings of shapes) {
      for (const ring of rings) {
        for (const [x, y] of ring) {
          if (x < west) west = x;
          if (x > east) east = x;
          if (y < south) south = y;
          if (y > north) north = y;
        }
      }
    }
    if (box) {
      let bw = Infinity, bs = Infinity, be = -Infinity, bn = -Infinity;
      for (let i = 0; i <= 8; i += 1) {
        const lon = box[0] + ((box[2] - box[0]) * i) / 8, lat = box[1] + ((box[3] - box[1]) * i) / 8;
        for (const [x, y] of [proj.forward(lon, box[1]), proj.forward(lon, box[3]), proj.forward(box[0], lat), proj.forward(box[2], lat)]) {
          bw = Math.min(bw, x);
          be = Math.max(be, x);
          bs = Math.min(bs, y);
          bn = Math.max(bn, y);
        }
      }
      if (bw > west || be < east || bs > south || bn < north) {
        west = Math.max(west, bw);
        east = Math.min(east, be);
        south = Math.max(south, bs);
        north = Math.min(north, bn);
      }
      if (west >= east || south >= north) throw this.fail("noScene");
    }
    let res = this.GRID_RES;
    const size = (r) => [Math.round((east - west) / r) + 1, Math.round((north - south) / r) + 1];
    while (size(res)[0] * size(res)[1] > this.MAX_CELLS) res += this.GRID_RES;
    const [width, height] = size(res);
    const cells = new Int32Array(width * height);
    shapes.forEach((rings, k) => this.fill(rings, k + 1, cells, width, height, west, north, res));
    return { proj, res, width, height, west, north, east, south, cells, shapes };
  },

  /* A square belongs to a tract when its center is inside the outline (even-odd rule, holes
     included), which is how rasterio's rasterize decides. */
  fill(rings, value, cells, width, height, west, north, res) {
    const edges = [];
    let top = Infinity, bottom = -Infinity;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 1) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const x0 = (p[0] - west) / res, y0 = (north - p[1]) / res, x1 = (q[0] - west) / res, y1 = (north - q[1]) / res;
        if (y0 === y1) continue;
        edges.push(x0, y0, x1, y1);
        top = Math.min(top, y0, y1);
        bottom = Math.max(bottom, y0, y1);
      }
    }
    const first = Math.max(0, Math.ceil(top - 0.5)), last = Math.min(height - 1, Math.floor(bottom - 0.5));
    const xs = [];
    for (let r = first; r <= last; r += 1) {
      const y = r + 0.5;
      xs.length = 0;
      for (let i = 0; i < edges.length; i += 4) {
        const x0 = edges[i], y0 = edges[i + 1], x1 = edges[i + 2], y1 = edges[i + 3];
        if ((y0 <= y && y < y1) || (y1 <= y && y < y0)) xs.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const from = Math.max(0, Math.ceil(xs[i] - 0.5)), to = Math.min(width - 1, Math.ceil(xs[i + 1] - 0.5) - 1);
        for (let c = from; c <= to; c += 1) cells[r * width + c] = value;
      }
    }
  },

  /* Where one level of the picture is read for each grid square: the pixel nearest the square's
     center, the tiles that holds and how many bytes they are. */
  plan(file, index, E, N) {
    const level = file.levels[index];
    const tileOf = new Int32Array(E.length), at = new Int32Array(E.length), need = new Set();
    for (let j = 0; j < E.length; j += 1) {
      const col = Math.floor((E[j] - file.originX) / level.pixelX), row = Math.floor((file.originY - N[j]) / level.pixelY);
      if (col < 0 || row < 0 || col >= level.width || row >= level.height) {
        tileOf[j] = -1;
        continue;
      }
      const k = Math.floor(row / level.tileH) * level.across + Math.floor(col / level.tileW);
      tileOf[j] = k;
      at[j] = (row % level.tileH) * level.tileW + (col % level.tileW);
      need.add(k);
    }
    const tiles = [...need].sort((a, b) => a - b);
    return { index, tileOf, at, tiles, bytes: tiles.reduce((t, k) => t + (level.counts[k] || 0), 0) };
  },

  /* How much picture to download: full detail (30 m pixels, read the way the notebook did) when
     the four layers fit the budget, else the sharpest preview that fits (60 m, 120 m...). Each
     file's tile index gives the exact sizes before anything is downloaded. */
  BUDGET: 26214400,        // 25 MB
  BUDGET_SAVER: 8388608,   // 8 MB when the browser asks to save data
  plans(files, res, E, N) {
    const saver = typeof navigator !== "undefined" && navigator.connection && navigator.connection.saveData;
    const budget = saver ? this.BUDGET_SAVER : this.BUDGET;
    let coarsest = 0;
    for (let k = 1; k < files[0].levels.length; k += 1) if (files[0].levels[k].pixelX <= res + 1e-6) coarsest = k;
    let plans = null;
    for (let index = 0; index <= coarsest; index += 1) {
      plans = files.map((file) => this.plan(file, Math.min(index, file.levels.length - 1), E, N));
      if (plans.reduce((t, p) => t + p.bytes, 0) <= budget) break;
    }
    return plans;
  },

  /* The four layers the notebook read (surface temperature, quality, red, near infrared) at every
     grid square inside a tract. onShare(0..1) reports progress. */
  async sample(scene, grid, onShare) {
    const token = (await this.json(this.TOKEN)).token;
    const names = ["st", "qa", "red", "nir"];
    const files = await Promise.all(names.map((name) => HeatMapTiff.open(`${scene.hrefs[name]}?${token}`)));
    const epsg = files[0].epsg;
    if (!epsg || !(Math.floor(epsg / 100) === 326 || Math.floor(epsg / 100) === 327)) throw this.fail("picture", "Unexpected map for the picture.");
    let count = 0;
    for (let i = 0; i < grid.cells.length; i += 1) if (grid.cells[i]) count += 1;
    const inside = new Int32Array(count);
    for (let i = 0, j = 0; i < grid.cells.length; i += 1) if (grid.cells[i]) inside[j++] = i;
    const utm = HeatMapGeo.utm(epsg);
    const E = new Float64Array(count), N = new Float64Array(count);
    for (let j = 0; j < count; j += 1) {
      const i = inside[j], r = Math.floor(i / grid.width), c = i - r * grid.width;
      const [lon, lat] = grid.proj.inverse(grid.west + (c + 0.5) * grid.res, grid.north - (r + 0.5) * grid.res);
      const [x, y] = utm.forward(lon, lat);
      E[j] = x;
      N[j] = y;
    }
    const plans = this.plans(files, grid.res, E, N);
    const total = plans.reduce((t, p) => t + p.tiles.length, 0) || 1;
    let done = 0;
    const tick = () => {
      done += 1;
      if (onShare) onShare(done / total);
    };
    const values = await Promise.all(plans.map(async (plan, b) => {
      const tiles = await HeatMapTiff.read(files[b], plan.index, plan.tiles, tick);
      const out = new Uint16Array(count);
      for (let j = 0; j < count; j += 1) {
        const tile = plan.tileOf[j] >= 0 ? tiles.get(plan.tileOf[j]) : null;
        if (tile) out[j] = tile[plan.at[j]];
      }
      return out;
    }));
    const level = files[0].levels[plans[0].index];
    const bytes = plans.reduce((t, p) => t + p.bytes, 0);
    return { inside, st: values[0], qa: values[1], red: values[2], nir: values[3], pixel: level.pixelX, bytes, epsg };
  },

  /* The notebook's Phase 3. Each square: clouds and water flagged from the quality layer, the rest
     turned into °F and greenness (NDVI), then compared with the average of the county's clear land.
     Each tract: the average of its clear squares, when at least half of its land was clear. */
  measure(grid, bands, tracts) {
    const { inside, st, qa, red, nir } = bands;
    const n = inside.length, T = tracts.length;
    const temp = new Float32Array(n).fill(NaN), ndvi = new Float32Array(n).fill(NaN);
    const land = new Int32Array(T), clear = new Int32Array(T), cells = new Int32Array(T), blank = new Int32Array(T);
    const tempSum = new Float64Array(T), ndviSum = new Float64Array(T), ndviCount = new Int32Array(T);
    let sum = 0, clean = 0, water = 0, cloudy = 0, empty = 0;
    for (let j = 0; j < n; j += 1) {
      const s = st[j], q = qa[j];
      cells[grid.cells[inside[j]] - 1] += 1;
      if (!(s > 0 && (q & 1) === 0)) {  // has_data: a temperature, and not fill
        empty += 1;
        blank[grid.cells[inside[j]] - 1] += 1;
        continue;
      }
      if ((q >> 7) & 1) {  // water
        water += 1;
        continue;
      }
      const k = grid.cells[inside[j]] - 1;
      land[k] += 1;
      if ((q >> 1) & 31) {  // cloud edge, thin cloud, cloud, cloud shadow or snow
        cloudy += 1;
        continue;
      }
      const f = ((s * 0.00341802 + 149.0 - 273.15) * 9) / 5 + 32;
      temp[j] = f;
      sum += f;
      clean += 1;
      clear[k] += 1;
      tempSum[k] += f;
      const r = red[j] * 0.0000275 - 0.2, ni = nir[j] * 0.0000275 - 0.2;
      if (ni + r > 0) {
        const v = (ni - r) / (ni + r);
        ndvi[j] = v;
        ndviSum[k] += v;
        ndviCount[k] += 1;
      }
    }
    if (!clean) throw this.fail("noClear");
    const mean = sum / clean;
    // "outside": none of the tract's squares are in the picture (beyond its edge, or cut off the grid).
    const perTract = tracts.map((t, k) => (land[k] > 0 && clear[k] / land[k] >= this.MIN_CLEAR ? {
      anomaly: tempSum[k] / clear[k] - mean,
      temp: tempSum[k] / clear[k],
      ndvi: ndviCount[k] ? ndviSum[k] / ndviCount[k] : null,
      clear: clear[k], land: land[k],
    } : { anomaly: null, clear: clear[k], land: land[k], outside: t.land > 0 && blank[k] === cells[k] }));
    return { mean, perTract, temp, ndvi, counts: { cells: n, clean, water, cloudy, empty } };
  },

  /* Spark's ntile(4): sorted low to high (no value first), split into four groups as evenly as
     possible, the first groups taking one extra row. */
  ntile(rows, value, field) {
    const missing = (x) => x === null || x === undefined || Number.isNaN(x);
    const order = rows.slice().sort((a, b) => {
      const x = value(a), y = value(b);
      if (missing(x)) return missing(y) ? 0 : -1;
      if (missing(y)) return 1;
      return x - y;
    });
    const base = Math.floor(order.length / 4), extra = order.length % 4;
    let i = 0;
    for (let q = 1; q <= 4; q += 1) {
      const size = base + (q <= extra ? 1 : 0);
      for (let s = 0; s < size; s += 1) order[i++][field] = q;
    }
  },

  /* The notebook's Phase 4: quarters within the county and the exposure groups, plus the numbers
     the page reports. */
  summarize(tracts, profile, perTract) {
    const rows = tracts.map((t, k) => ({
      k, tract: t, heat: perTract[k].anomaly === null ? null : perTract[k], people: profile ? profile[k] : null,
      outside: perTract[k].anomaly === null && Boolean(perTract[k].outside),
    }));
    const ranked = rows.filter((r) => r.heat && (profile ? r.people : r.tract.land > 0));
    this.ntile(ranked, (r) => r.heat.anomaly, "heatQ");
    this.ntile(ranked, (r) => r.heat.ndvi, "greenQ");
    if (profile) {
      this.ntile(ranked, (r) => r.people.density, "densityQ");
      this.ntile(ranked, (r) => r.people.shareAlone, "aloneQ");
      this.ntile(ranked, (r) => r.people.sharePoverty, "povertyQ");
      this.ntile(ranked, (r) => r.people.shareNoCar, "noCarQ");
      for (const r of ranked) {
        r.group = r.heatQ !== 4 ? "none"
          : (r.aloneQ === 4 || r.povertyQ === 4 || r.noCarQ === 4) ? "vulnerable"
            : r.densityQ === 4 ? "crowded" : "hot";
      }
    }
    const mean = (list) => (list.length ? list.reduce((t, x) => t + x, 0) / list.length : null);
    const total = (list, pick) => list.reduce((t, r) => t + (pick(r) || 0), 0);
    const hottest = ranked.filter((r) => r.heatQ === 4);
    const pairs = ranked.filter((r) => r.heat.ndvi !== null);
    const least = mean(ranked.filter((r) => r.greenQ === 1).map((r) => r.heat.anomaly));
    const most = mean(ranked.filter((r) => r.greenQ === 4).map((r) => r.heat.anomaly));
    const shown = rows.filter((r) => r.tract.land > 0 && (!profile || r.people));
    const stats = {
      tracts: tracts.length,
      measured: ranked.length,
      withLand: shown.length,
      outside: shown.filter((r) => r.outside).length,
      tooFew: ranked.length < 8,  // quarters of fewer tracts than this say little
      hottest: hottest.length,
      cutoff: hottest.length ? Math.min(...hottest.map((r) => r.heat.anomaly)) : null,
      top: ranked.length ? ranked.reduce((a, b) => (b.heat.anomaly > a.heat.anomaly ? b : a)) : null,
      greenGap: least !== null && most !== null ? least - most : null,
      greenCorr: this.corr(pairs.map((r) => r.heat.anomaly), pairs.map((r) => r.heat.ndvi)),
    };
    if (profile) {
      const vulnerable = ranked.filter((r) => r.group === "vulnerable");
      Object.assign(stats, {
        vulnerable: vulnerable.length,
        vulnerablePeople: total(vulnerable, (r) => r.people.pop),
        aloneHottest: total(hottest, (r) => r.people.alone65) / (total(ranked, (r) => r.people.alone65) || 1),
        householdsHottest: total(hottest, (r) => r.people.households) / (total(ranked, (r) => r.people.households) || 1),
        reach: vulnerable.slice().sort((a, b) => b.heat.anomaly - a.heat.anomaly).slice(0, 10),
      });
    }
    return { rows, ranked, stats };
  },

  corr(xs, ys) {
    const n = xs.length;
    if (n < 3) return null;
    const mx = xs.reduce((t, x) => t + x, 0) / n, my = ys.reduce((t, y) => t + y, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i += 1) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) ** 2;
      syy += (ys[i] - my) ** 2;
    }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
  },

  /* Everything for one map. request: { state, county, window: [start, end], peak, key, firstYear }.
     onStep(step, share) reports progress: "tracts", "search", "read" (share 0..1), "measure". */
  async run(request, onStep = () => {}) {
    onStep("tracts");
    const [tracts, census] = await Promise.all([
      this.tracts(request.state, request.county),
      this.census(request.state, request.county, request.key, request.firstYear || 2024).catch(() => null),
    ]);
    if (!tracts.length) throw this.fail("noTracts");
    const profile = this.profile(tracts, census);
    const { bbox, center } = this.extent(tracts, profile);
    onStep("search");
    const scenes = await this.scenes(bbox, request.window);
    const scene = this.pickScene(scenes, center, request.peak);
    if (!scene) throw Object.assign(this.fail("noScene"), { found: scenes.length });
    const grid = this.grid(tracts, center, request.state, scene.bbox);
    onStep("read", 0);
    const bands = await this.sample(scene, grid, (share) => onStep("read", share));
    onStep("measure");
    const heat = this.measure(grid, bands, tracts);
    const summary = this.summarize(tracts, profile, heat.perTract);
    return { request, tracts, census, profile, scene, grid, inside: bands.inside, pixel: bands.pixel, bytes: bands.bytes,
      heat, summary, found: scenes.length };
  },
};

const HeatMapMaker = {
  runId: 0,
  countyToken: 0,
  result: null,
  layer: "heat",
  squares: false,
  pinned: false,

  init(id, options = {}) {
    const root = document.getElementById(id);
    if (!root || root.dataset.heatMapReady) return;
    root.dataset.heatMapReady = "1";
    this.root = root;
    this.options = options;
    this.text = options.text || {};
    this.fillSummers("");
    this.fillQuick();
    this.bindEvents();
    root.hidden = false;
    this.say(this.t("status_start"));
  },

  $(name) {
    return document.getElementById(`h-${name}`);
  },

  /* Words from heat_map_content.py, with {name} filled in. */
  t(key, vars = {}) {
    const template = this.text[key] || key;
    return template.replace(/\{(\w+)\}/g, (whole, name) => (vars[name] !== undefined ? String(vars[name]) : whole));
  },

  bindEvents() {
    this.$("state").addEventListener("change", (e) => this.loadCounties(e.target.value));
    this.$("county").addEventListener("change", () => this.fillSummers(this.$("state").value + this.$("county").value));
    this.$("form").addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit();
    });
    this.$("quick").addEventListener("click", (e) => {
      const button = e.target.closest("button[data-preset]");
      if (button) this.preset(this.options.presets[Number(button.dataset.preset)]);
    });
    this.$("layers").addEventListener("change", (e) => {
      if (e.target.name !== "h-layer") return;
      this.layer = e.target.value;
      this.paint();
    });
    this.$("squares").addEventListener("change", (e) => {
      this.squares = e.target.checked;
      this.paint();
    });
    const plot = this.$("plot");
    plot.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "touch" && !this.pinned) this.point(e);
    });
    plot.addEventListener("pointerdown", (e) => {
      this.pinned = e.pointerType === "touch";
      this.point(e);
    });
    plot.addEventListener("pointerleave", () => {
      if (!this.pinned) this.hideTip();
    });
    document.addEventListener("pointerdown", (e) => {
      if (this.pinned && !plot.contains(e.target)) {
        this.pinned = false;
        this.hideTip();
      }
    });
    this.$("all").addEventListener("toggle", () => {
      if (this.$("all").open && this.result && !this.result.tableBuilt) this.buildTable();
    });
    this.$("csv").addEventListener("click", () => this.download());
  },

  /* Summers to choose from: the newest finished summer (from October on) back to the first Landsat
     8 summer, and the heat waves of the counties the project studied. */
  fillSummers(countyKey) {
    const select = this.$("summer");
    const keep = select.value;
    select.textContent = "";
    for (const ev of this.options.events || []) {
      if (ev.state + ev.county === countyKey) select.append(new Option(ev.label, `event:${ev.id}`));
    }
    const now = new Date();
    const newest = now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
    for (let year = newest; year >= (this.options.firstSummer || 2013); year -= 1) {
      select.append(new Option(this.t("summer_option", { year }), String(year)));
    }
    if ([...select.options].some((o) => o.value === keep)) select.value = keep;
  },

  fillQuick() {
    const box = this.$("quick");
    box.textContent = "";
    (this.options.presets || []).forEach((preset, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "t-btn t-btn--small";
      button.dataset.preset = String(i);
      button.textContent = preset.label;
      box.append(button);
    });
  },

  async loadCounties(state, pick) {
    const select = this.$("county");
    const token = ++this.countyToken;
    select.disabled = true;
    select.textContent = "";
    select.append(new Option(state ? this.t("county_loading") : this.t("county_first"), ""));
    if (!state) return;
    try {
      const list = await HeatMapEngine.counties(state);
      if (token !== this.countyToken) return;
      select.textContent = "";
      select.append(new Option(this.t("county_pick"), ""));
      for (const c of list) select.append(new Option(c.name, c.county));
      select.disabled = false;
      if (pick) select.value = pick;
      this.fillSummers(state + select.value);
    } catch (err) {
      if (token !== this.countyToken) return;
      select.textContent = "";
      select.append(new Option(this.t("county_first"), ""));
      this.say(this.t("status_counties_failed"), "error");
    }
  },

  async preset(preset) {
    if (!preset) return;
    this.$("state").value = preset.state;
    await this.loadCounties(preset.state, preset.county);
    this.$("summer").value = preset.event ? `event:${preset.event}` : String(preset.summer);
    this.submit();
  },

  submit() {
    const state = this.$("state").value, county = this.$("county").value, summer = this.$("summer").value;
    if (!state || !county) {
      this.say(this.t("status_pick"), "error");
      return;
    }
    const event = summer.startsWith("event:") ? (this.options.events || []).find((e) => `event:${e.id}` === summer) : null;
    const stateName = this.$("state").selectedOptions[0].textContent;
    const countyName = this.$("county").selectedOptions[0].textContent;
    const label = {
      place: `${countyName}, ${stateName}`,
      county: countyName,
      when: event ? event.label : this.t("summer_option", { year: summer }),
      window: event ? event.window : [`${summer}-06-01`, `${summer}-08-31`],
      event,
    };
    this.run({
      state, county, window: label.window, peak: event ? event.peak : "",
      key: this.options.censusKey || "", firstYear: this.options.firstCensusYear || 2024,
    }, label);
  },

  async run(request, label) {
    const id = ++this.runId;
    this.busy(true);
    this.$("result").classList.add("is-stale");
    try {
      const result = await HeatMapEngine.run(request, (step, share) => {
        if (id === this.runId) this.progress(step, share, label);
      });
      if (id !== this.runId) return;
      this.result = { ...result, label, tableBuilt: false };
      this.show();
      this.say(this.t(result.census ? "done" : "done_no_census"), result.census ? "done" : "error");
    } catch (err) {
      if (id !== this.runId) return;
      const keys = { network: "err_network", noScene: "err_noScene", noTracts: "err_noTracts", noClear: "err_noClear", picture: "err_picture" };
      this.say(this.t(keys[err.code] || "err_other", { detail: err.message, when: label.when, place: label.place }), "error");
    } finally {
      if (id === this.runId) {
        this.busy(false);
        this.$("result").classList.remove("is-stale");
      }
    }
  },

  progress(step, share, label) {
    if (step === "tracts") this.say(this.t("step_tracts", { place: label.place }));
    if (step === "search") this.say(this.t("step_search", { when: label.when }));
    if (step === "read") this.say(this.t("step_read", { percent: Math.round((share || 0) * 100) }));
    if (step === "measure") this.say(this.t("step_measure"));
  },

  say(message, kind = "") {
    const status = this.$("status");
    status.textContent = message;
    status.dataset.kind = kind;
  },

  busy(on) {
    this.root.classList.toggle("is-busy", on);
    this.$("make").disabled = on;
    for (const button of this.$("quick").querySelectorAll("button")) button.disabled = on;
  },

  /* Formatting */
  deg(v) {
    return `${v < 0 ? "\u2212" : "+"}${Math.abs(v).toFixed(1)}\u00b0F`;
  },
  versus(v) {
    return this.t(v < 0 ? "below_average" : "above_average", { deg: `${Math.abs(v).toFixed(1)}\u00b0F` });
  },
  pct(v) {
    return `${Math.round(v * 100)}%`;
  },
  num(v) {
    return v === null || v === undefined ? "\u2013" : Math.round(v).toLocaleString("en-US");
  },
  longDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  },

  /* What each "Color the tracts by" choice shows (quarters within the county, as in the notebook). */
  layers() {
    const C = this.options.colors;
    const share = (pick) => (r) => (r.people ? pick(r.people) : null);
    return {
      heat: { kind: "quarter", field: "heatQ", value: (r) => (r.heat ? r.heat.anomaly : null), colors: C.heat, format: (v) => this.deg(v), title: "legend_heat", low: "q_coolest", high: "q_hottest" },
      green: { kind: "quarter", field: "greenQ", value: (r) => (r.heat ? r.heat.ndvi : null), colors: C.green, format: (v) => v.toFixed(2), title: "legend_green", low: "q_least_green", high: "q_most_green" },
      group: { kind: "group", colors: C.group, title: "legend_group", people: true },
      alone: { kind: "quarter", field: "aloneQ", value: share((p) => p.shareAlone), colors: C.people, format: (v) => this.pct(v), title: "legend_alone", low: "q_lowest", high: "q_highest", people: true },
      poverty: { kind: "quarter", field: "povertyQ", value: share((p) => p.sharePoverty), colors: C.people, format: (v) => this.pct(v), title: "legend_poverty", low: "q_lowest", high: "q_highest", people: true },
      nocar: { kind: "quarter", field: "noCarQ", value: share((p) => p.shareNoCar), colors: C.people, format: (v) => this.pct(v), title: "legend_nocar", low: "q_lowest", high: "q_highest", people: true },
    };
  },

  colorFor(row, layer) {
    if (!row.heatQ) return row.heat || !(row.tract.land > 0) || (this.result.profile && !row.people) ? "#ffffff" : "url(#h-hatch)";
    if (layer.kind === "group") return layer.colors[row.group];
    return layer.colors[row[layer.field] - 1];
  },

  /* A tract is "unmeasured" when the picture had too little clear ground there; "empty" when no one
     lives there (or it is all water). */
  status(row) {
    if (row.heatQ) return "ranked";
    if (!(row.tract.land > 0) || (this.result.profile && !row.people)) return "empty";
    return "unmeasured";
  },

  show() {
    const r = this.result;
    const s = r.summary.stats;
    this.$("result").hidden = false;
    this.$("title").textContent = this.t("result_title", { place: r.label.place, when: r.label.when });
    const satellite = r.scene.platform.replace("landsat-", "");
    this.$("sub").textContent = this.t("result_sub", { n: satellite, date: this.longDate(r.scene.date), cloud: r.scene.cloud.toFixed(1) });
    const peopleOk = Boolean(r.profile);
    for (const input of this.$("layers").querySelectorAll("input[name='h-layer']")) {
      const needsPeople = this.layers()[input.value].people;
      input.disabled = needsPeople && !peopleOk;
    }
    if (this.layers()[this.layer].people && !peopleOk) {
      this.layer = "heat";
      this.$("layers").querySelector("input[value='heat']").checked = true;
    }
    this.$("squares-label").textContent = this.t("squares", { res: r.grid.res });
    this.drawMap();
    this.drawSquares();
    this.paint();
    this.facts(s);
    this.reach(s);
    this.notes();
    this.$("all").open = false;
    this.$("table").textContent = "";
    this.hideTip();
  },

  drawMap() {
    const { grid } = this.result;
    const ns = "http://www.w3.org/2000/svg";
    const width = (grid.width * grid.res) / 1000, height = (grid.height * grid.res) / 1000;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${width.toFixed(3)} ${height.toFixed(3)}`);
    svg.setAttribute("class", "h-svg");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", this.t("map_label", { place: this.result.label.place, when: this.result.label.when }));
    const defs = document.createElementNS(ns, "defs");
    const pattern = document.createElementNS(ns, "pattern");
    const step = Math.max(width, height) / 160;
    pattern.setAttribute("id", "h-hatch");
    pattern.setAttribute("patternUnits", "userSpaceOnUse");
    pattern.setAttribute("width", step.toFixed(3));
    pattern.setAttribute("height", step.toFixed(3));
    pattern.setAttribute("patternTransform", "rotate(45)");
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("width", step.toFixed(3));
    bg.setAttribute("height", step.toFixed(3));
    bg.setAttribute("fill", "#ffffff");
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", "0");
    line.setAttribute("y1", "0");
    line.setAttribute("x2", "0");
    line.setAttribute("y2", step.toFixed(3));
    line.setAttribute("stroke", "#8c8c8c");
    line.setAttribute("stroke-width", (step / 3).toFixed(3));
    pattern.append(bg, line);
    defs.append(pattern);
    const group = document.createElementNS(ns, "g");
    group.setAttribute("class", "h-tracts");
    grid.shapes.forEach((rings, k) => {
      const d = rings.map((ring) => `M${ring.map(([x, y]) => `${((x - grid.west) / 1000).toFixed(2)} ${((grid.north - y) / 1000).toFixed(2)}`).join("L")}Z`).join("");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      path.dataset.k = String(k);
      group.append(path);
    });
    svg.append(defs, group);
    const plot = this.$("plot");
    const old = plot.querySelector("svg");
    if (old) old.remove();
    plot.append(svg);
    plot.style.setProperty("--ratio", (width / height).toFixed(4));
    this.paths = [...group.children];
    this.hovered = null;
  },

  /* Every grid square colored by how far it ran above or below the county average: blue below,
     gray at the average, red above (a diverging scale, limits set from the county's own range). */
  drawSquares() {
    const { grid, inside, heat } = this.result;
    const canvas = this.$("canvas");
    canvas.width = grid.width;
    canvas.height = grid.height;
    const cells = new Float32Array(grid.width * grid.height).fill(NaN);
    const values = [];
    for (let j = 0; j < inside.length; j += 1) {
      const f = heat.temp[j];
      if (!Number.isNaN(f)) {
        cells[inside[j]] = f - heat.mean;
        if (j % 5 === 0) values.push(f - heat.mean);
      }
    }
    values.sort((a, b) => a - b);
    const at = (p) => values[Math.min(values.length - 1, Math.floor(p * values.length))] || 0;
    const limit = Math.max(5, Math.ceil(Math.max(Math.abs(at(0.02)), Math.abs(at(0.98))) / 5) * 5);
    const lut = this.diverging(this.options.colors.diverging);
    const context = canvas.getContext("2d");
    const image = context.createImageData(grid.width, grid.height);
    for (let i = 0; i < cells.length; i += 1) {
      const v = cells[i];
      if (Number.isNaN(v)) continue;
      const index = Math.round(Math.max(0, Math.min(1, (v + limit) / (2 * limit))) * 255) * 3;
      image.data[i * 4] = lut[index];
      image.data[i * 4 + 1] = lut[index + 1];
      image.data[i * 4 + 2] = lut[index + 2];
      image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    this.result.cells = cells;
    this.result.limit = limit;
  },

  /* 256 colors blended evenly (in OKLab, so the steps look even) through the given stops. */
  diverging(stops) {
    const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
    const lab = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
    };
    const rgb = ([L, A, B]) => {
      const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
      const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
      const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
      return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => Math.round(Math.max(0, Math.min(1, toGamma(c))) * 255));
    };
    const labs = stops.map(lab);
    const lut = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i += 1) {
      const t = (i / 255) * (labs.length - 1);
      const k = Math.min(labs.length - 2, Math.floor(t)), f = t - k;
      const mixed = labs[k].map((v, n) => v + (labs[k + 1][n] - v) * f);
      lut.set(rgb(mixed), i * 3);
    }
    return lut;
  },

  paint() {
    if (!this.result) return;
    const layer = this.layers()[this.layer];
    const rows = this.result.summary.rows;
    this.paths.forEach((path, k) => {
      path.style.fill = this.squares ? "none" : this.colorFor(rows[k], layer);
    });
    this.$("canvas").hidden = !this.squares;
    this.$("plot").classList.toggle("is-squares", this.squares);
    this.$("layers").classList.toggle("is-off", this.squares);
    this.legend(layer);
    if (this.tipFor !== undefined) this.hideTip();
  },

  legend(layer) {
    const box = this.$("legend");
    box.textContent = "";
    const title = document.createElement("p");
    title.className = "h-legend__title";
    const list = document.createElement("ul");
    list.className = "h-legend__list";
    const item = (color, words, extra = "") => {
      const li = document.createElement("li");
      const swatch = document.createElement("span");
      swatch.className = `h-swatch${extra}`;
      if (color) swatch.style.background = color;
      const label = document.createElement("span");
      label.textContent = words;
      li.append(swatch, label);
      list.append(li);
    };
    const rows = this.result.summary.rows;
    if (this.squares) {
      title.textContent = this.t("legend_squares");
      const bar = document.createElement("div");
      bar.className = "h-legend__bar";
      bar.style.background = `linear-gradient(to right, ${this.options.colors.diverging.join(", ")})`;
      const ticks = document.createElement("div");
      ticks.className = "h-legend__ticks";
      for (const words of [this.deg(-this.result.limit), this.t("county_average"), this.deg(this.result.limit)]) {
        const tick = document.createElement("span");
        tick.textContent = words;
        ticks.append(tick);
      }
      box.append(title, bar, ticks);
      item(null, this.t("legend_blank_squares"), " h-swatch--empty");
      box.append(list);
      return;
    }
    title.textContent = this.t(layer.title);
    if (layer.kind === "group") {
      for (const name of ["vulnerable", "crowded", "hot", "none"]) {
        const count = rows.filter((r) => r.group === name).length;
        item(layer.colors[name], this.t("tract_count", { label: this.t(`group_${name}`), n: count }));
      }
    } else {
      for (let q = 4; q >= 1; q -= 1) {
        const values = rows.filter((r) => r[layer.field] === q).map(layer.value).filter((v) => v !== null && !Number.isNaN(v));
        const range = values.length ? this.t("range", { low: layer.format(Math.min(...values)), high: layer.format(Math.max(...values)) }) : "";
        const name = q === 4 ? this.t(layer.high) : q === 1 ? this.t(layer.low) : this.t(`q_${q}`);
        item(layer.colors[q - 1], range ? `${name}: ${range}` : name);
      }
    }
    if (rows.some((r) => this.status(r) === "unmeasured")) item(null, this.t("legend_unmeasured"), " h-swatch--hatch");
    if (rows.some((r) => this.status(r) === "empty")) item(null, this.t("legend_empty"), " h-swatch--empty");
    box.append(title, list);
  },

  /* The tooltip: the shown value first, then the tract and who lives there. */
  point(e) {
    if (!this.result) return;
    const plot = this.$("plot");
    const rect = plot.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const { grid } = this.result;
    let k = -1, lines = null;
    if (this.squares) {
      const c = Math.floor((x / rect.width) * grid.width), r = Math.floor((y / rect.height) * grid.height);
      if (c < 0 || r < 0 || c >= grid.width || r >= grid.height) return this.hideTip();
      const i = r * grid.width + c;
      k = grid.cells[i] - 1;
      if (k < 0) return this.hideTip();
      const v = this.result.cells[i];
      lines = [Number.isNaN(v) ? this.t("tip_blank_square") : this.versus(v), this.t("tract_name", { name: this.result.tracts[k].name })];
    } else {
      const path = e.target.closest ? e.target.closest("path[data-k]") : null;
      if (!path) return this.hideTip();
      k = Number(path.dataset.k);
      lines = this.tipLines(this.result.summary.rows[k]);
    }
    this.highlight(k);
    const tip = this.$("tip");
    tip.textContent = "";
    lines.forEach((words, n) => {
      const p = document.createElement(n === 0 ? "strong" : "span");
      p.textContent = words;
      tip.append(p);
    });
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = x + 14 + w > rect.width ? Math.max(0, x - 14 - w) : x + 14;
    const top = y + 14 + h > rect.height ? Math.max(0, y - 14 - h) : y + 14;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    this.tipFor = k;
  },

  tipLines(row) {
    const status = this.status(row);
    const name = this.t("tract_name", { name: row.tract.name });
    if (status === "empty") return [this.t("tip_empty"), name];
    if (status === "unmeasured") return [this.t(row.outside ? "tip_outside" : "tip_unmeasured"), name, ...this.peopleLines(row)];
    const layer = this.layers()[this.layer];
    let first;
    if (this.layer === "heat") first = this.versus(row.heat.anomaly);
    else if (this.layer === "green") first = row.heat.ndvi === null ? this.t("tip_no_green") : this.t("tip_green", { v: row.heat.ndvi.toFixed(2) });
    else if (this.layer === "group") first = this.t(`group_${row.group}`);
    else {
      const v = layer.value(row);
      first = v === null ? this.t("tip_no_share") : this.t(`tip_${this.layer}`, { v: this.pct(v) });
    }
    const second = this.layer === "heat" ? name : `${name} \u00b7 ${this.versus(row.heat.anomaly)}`;
    return [first, second, ...this.peopleLines(row)];
  },

  peopleLines(row) {
    if (!row.people) return [];
    const p = row.people;
    return [this.t("tip_people", { people: this.num(p.pop), alone: this.num(p.alone65), nocar: this.num(p.noCar) })];
  },

  highlight(k) {
    if (this.hovered !== null && this.hovered !== undefined && this.paths[this.hovered]) this.paths[this.hovered].classList.remove("is-hover");
    this.hovered = k;
    if (k >= 0 && this.paths[k]) {
      this.paths[k].classList.add("is-hover");
      this.paths[k].parentNode.append(this.paths[k]);  // drawn last, so its outline shows on top
    }
  },

  hideTip() {
    this.$("tip").hidden = true;
    if (this.paths) this.highlight(-1);
    this.tipFor = undefined;
  },

  facts(s) {
    const list = this.$("facts");
    list.textContent = "";
    const add = (words) => {
      const li = document.createElement("li");
      li.textContent = words;
      list.append(li);
    };
    if (s.outside) add(this.t("fact_outside", { n: this.num(s.outside) }));
    if (s.tooFew) {
      add(this.t("fact_too_few", { n: this.num(s.measured) }));
      return;
    }
    if (s.hottest) {
      const top = s.top.heat.anomaly;
      add(this.t("fact_hottest", { n: this.num(s.hottest), cutoff: this.versus(s.cutoff), name: s.top.tract.name,
        top: `${top < 0 ? "\u2212" : ""}${Math.abs(top).toFixed(1)}\u00b0F` }));
    }
    if (s.greenGap !== null && !Number.isNaN(s.greenGap)) {
      add(this.t(s.greenGap >= 0 ? "fact_green" : "fact_green_reverse", { gap: Math.abs(s.greenGap).toFixed(1) }));
    }
    if (this.result.profile && s.hottest) {
      add(this.t("fact_vulnerable", { v: this.num(s.vulnerable), n: this.num(s.hottest), people: this.num(s.vulnerablePeople) }));
      add(this.t("fact_alone", { a: (100 * s.aloneHottest).toFixed(1), h: (100 * s.householdsHottest).toFixed(1) }));
    }
    if (s.measured < s.withLand - s.outside) add(this.t("fact_measured", { m: this.num(s.measured), t: this.num(s.withLand - s.outside) }));
  },

  table(head, rows) {
    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const tr = document.createElement("tr");
    for (const words of head) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = words;
      tr.append(th);
    }
    thead.append(tr);
    const tbody = document.createElement("tbody");
    for (const cells of rows) {
      const row = document.createElement("tr");
      cells.forEach((words, i) => {
        const cell = document.createElement(i === 0 ? "th" : "td");
        if (i === 0) cell.scope = "row";
        cell.textContent = words;
        row.append(cell);
      });
      tbody.append(row);
    }
    table.append(thead, tbody);
    return table;
  },

  reach(s) {
    const box = this.$("reach");
    box.textContent = "";
    const section = box.closest("section");
    if (!this.result.profile || !s.reach.length) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    box.append(this.table(
      [this.t("col_tract"), this.t("col_heat"), this.t("col_alone"), this.t("col_nocar"), this.t("col_under5"), this.t("col_poverty")],
      s.reach.map((r) => [r.tract.name, this.deg(r.heat.anomaly), this.num(r.people.alone65), this.num(r.people.noCar),
        this.num(r.people.under5), this.num(r.people.povBelow)]),
    ));
  },

  /* Every tract, hottest first (the table view of the map). */
  tableRows() {
    const rows = this.result.summary.rows.slice();
    const value = (r) => (r.heat ? r.heat.anomaly : -Infinity);
    rows.sort((a, b) => value(b) - value(a));
    return rows;
  },

  buildTable() {
    const box = this.$("table");
    box.textContent = "";
    const peopleOk = Boolean(this.result.profile);
    const head = [this.t("col_tract"), this.t("col_heat"), this.t("col_green")];
    if (peopleOk) head.push(this.t("col_people"), this.t("col_alone"), this.t("col_nocar"), this.t("col_poverty"), this.t("col_group"));
    box.append(this.table(head, this.tableRows().map((r) => {
      const status = this.status(r);
      const cells = [r.tract.name,
        r.heat ? this.deg(r.heat.anomaly) : this.t(status === "empty" ? "cell_empty" : r.outside ? "cell_outside" : "cell_unmeasured"),
        r.heat && r.heat.ndvi !== null ? r.heat.ndvi.toFixed(2) : "\u2013"];
      if (peopleOk) {
        const p = r.people;
        cells.push(this.num(p && p.pop), this.num(p && p.alone65), this.num(p && p.noCar), this.num(p && p.povBelow),
          r.group ? this.t(`group_${r.group}`) : "\u2013");
      }
      return cells;
    })));
    this.result.tableBuilt = true;
  },

  download() {
    if (!this.result) return;
    const r = this.result;
    const head = ["geoid", "tract", "degrees_vs_county_average", "surface_temp_f", "ndvi", "heat_quarter", "clear_share",
      "people", "older_adults_living_alone_households", "households_without_car", "people_in_poverty", "children_under_5", "exposure_group"];
    const quote = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [head.join(",")];
    for (const row of this.tableRows()) {
      const h = row.heat, p = row.people;
      const per = r.heat.perTract[row.k];
      lines.push([row.tract.geoid, row.tract.name, h ? h.anomaly.toFixed(2) : "", h ? h.temp.toFixed(2) : "",
        h && h.ndvi !== null ? h.ndvi.toFixed(3) : "", row.heatQ || "", per.land ? (per.clear / per.land).toFixed(2) : "",
        p ? p.pop : "", p ? (p.alone65 ?? "") : "", p ? (p.noCar ?? "") : "", p ? (p.povBelow ?? "") : "", p ? (p.under5 ?? "") : "",
        row.group ? this.t(`group_${row.group}`) : ""].map(quote).join(","));
    }
    const blob = new Blob([`${lines.join("\n")}\n`], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    const slug = `${r.label.county}-${r.label.event ? r.label.event.id : r.request.window[0].slice(0, 4)}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    link.download = `heat-map-${slug}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  },

  notes() {
    const r = this.result;
    const box = this.$("notes");
    box.textContent = "";
    const add = (words) => {
      const p = document.createElement("p");
      p.textContent = words;
      box.append(p);
    };
    add(r.label.event
      ? this.t("note_picture_event", { days: r.scene.fromPeak, peak: this.longDate(r.label.event.peak) })
      : this.t("note_picture_summer"));
    const mb = (r.bytes / 1048576).toFixed(1);
    add(r.pixel < 31 ? this.t("note_detail_full", { res: r.grid.res, mb }) : this.t("note_detail_preview", { pixel: Math.round(r.pixel), res: r.grid.res, mb }));
    add(r.census ? this.t("note_census", { from: r.census.year - 4, to: r.census.year }) : this.t("note_census_missing"));
    add(this.t("note_ground"));
  },
};

if (typeof module !== "undefined" && module.exports) module.exports = { HeatMapGeo, HeatMapTiff, HeatMapEngine, HeatMapMaker };
