/*
 * Zine Maker (Studio): build a zine page by page, see it in reading order and as the printed sheets,
 * and download a PDF that's ready to print and fold. Plain JavaScript, no libraries; uses
 * studio-core.js. Everything stays in the visitor's browser: the zine is kept in IndexedDB
 * (StudioStore) as they work, and can be saved to and opened from a project file.
 *
 * Modules
 *   StudioZine        the tool, tied to #t-zine (StudioZine.init("t-zine"))
 *   StudioZineLayout  the kinds of zine: page size, where each page goes on the printed sheets,
 *                     reading order, and the printing and folding steps
 *   StudioZineDraw    draws pages and whole sheets on a canvas (screen and PDF use the same code)
 *
 * Page order on the printed sheets (pages counted from 1; the project keeps them from 0)
 *   8 page mini zine, one landscape sheet in 4 x 2 boxes, top row upside down:
 *       [5] [4] [3] [2]      <- upside down
 *       [6] [7] [8] [1]      8 = back cover, 1 = front cover; cut between the middle boxes
 *   Folded booklet (N pages, N/4 landscape sheets, double sided, flip on short edge):
 *       sheet s (from 0): front = N-2s | 2s+1, back = 2s+2 | N-2s-1
 *   Quarter size booklet: the same half sheets, two to a portrait sheet (top and bottom),
 *       double sided, flip on long edge, then cut across the middle and piled in order.
 *   Accordion: 4 tall panels, or 8 panels in two rows that are cut apart and taped end to end.
 */

const StudioZineLayout = {
  FORMATS: {
    mini: { counts: [8], hint: "One sheet of paper, one cut, folded into a little 8 page book." },
    booklet: {
      counts: [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48],
      hint: "Sheets folded in half and stapled on the fold. Pages come in fours.",
    },
    quarter: {
      counts: [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48],
      hint: "Pocket size: each sheet is cut in half, then the pieces are folded and stapled. Pages come in fours.",
    },
    accordion: { counts: [4, 8], hint: "A strip of panels folded back and forth like a fan." },
  },
  TICK: 18, // points: the short fold marks at the edges of booklet sheets

  /* The printed sheet { w, h } in points: landscape, except quarter size booklets. */
  sheet(project) {
    return StudioPaper.size(project.paper, project.format !== "quarter");
  },

  /* One page of the finished zine { w, h } in points. */
  pageSize(project) {
    const { w, h } = this.sheet(project);
    switch (project.format) {
      case "booklet": return { w: w / 2, h };
      case "quarter": return { w: w / 2, h: h / 2 };
      case "accordion": return project.count === 8 ? { w: w / 4, h: h / 2 } : { w: w / 4, h };
      default: return { w: w / 4, h: h / 2 };
    }
  },

  /* The allowed page count closest to `count` for a kind of zine. */
  nearestCount(format, count) {
    const counts = (this.FORMATS[format] || this.FORMATS.mini).counts;
    if (counts.includes(count)) return count;
    return counts.reduce((best, c) => (Math.abs(c - count) < Math.abs(best - count) ? c : best), counts[0]);
  },

  sheetsNeeded(project) {
    if (project.format === "booklet") return project.count / 4;
    if (project.format === "quarter") return Math.ceil(project.count / 8);
    return 1;
  },

  twoSided(project) {
    return project.format === "booklet" || project.format === "quarter";
  },

  /*
   * Every side of paper to print, in order: { label, w, h, slots, guides }.
   *   slot: { page (index from 0), x, y, w, h (points), rotate (0 or 180) }
   *   guide: { kind: "fold" | "cut", x1, y1, x2, y2 }
   */
  sides(project) {
    const { w: W, h: H } = this.sheet(project);
    const N = project.count;
    const T = this.TICK;
    const fold = (x1, y1, x2, y2) => ({ kind: "fold", x1, y1, x2, y2 });
    const cut = (x1, y1, x2, y2) => ({ kind: "cut", x1, y1, x2, y2 });

    if (project.format === "booklet") {
      const out = [];
      for (let s = 0; s < N / 4; s++) {
        const ticks = [fold(W / 2, 0, W / 2, T), fold(W / 2, H - T, W / 2, H)];
        out.push({
          label: `Sheet ${s + 1}, front`, w: W, h: H, guides: ticks,
          slots: [
            { page: N - 2 * s - 1, x: 0, y: 0, w: W / 2, h: H, rotate: 0 },
            { page: 2 * s, x: W / 2, y: 0, w: W / 2, h: H, rotate: 0 },
          ],
        });
        out.push({
          label: `Sheet ${s + 1}, back`, w: W, h: H, guides: ticks,
          slots: [
            { page: 2 * s + 1, x: 0, y: 0, w: W / 2, h: H, rotate: 0 },
            { page: N - 2 * s - 2, x: W / 2, y: 0, w: W / 2, h: H, rotate: 0 },
          ],
        });
      }
      return out;
    }

    if (project.format === "quarter") {
      const halves = N / 4;
      const out = [];
      for (let p = 0; p < Math.ceil(halves / 2); p++) {
        const front = [];
        const back = [];
        const frontGuides = [cut(0, H / 2, W, H / 2)];
        const backGuides = [];
        for (let half = 0; half < 2; half++) {
          const s = 2 * p + half;
          if (s >= halves) continue;
          const y = (half * H) / 2;
          front.push({ page: N - 2 * s - 1, x: 0, y, w: W / 2, h: H / 2, rotate: 0 },
            { page: 2 * s, x: W / 2, y, w: W / 2, h: H / 2, rotate: 0 });
          back.push({ page: 2 * s + 1, x: 0, y, w: W / 2, h: H / 2, rotate: 0 },
            { page: N - 2 * s - 2, x: W / 2, y, w: W / 2, h: H / 2, rotate: 0 });
          const ticks = [fold(W / 2, y, W / 2, y + T), fold(W / 2, y + H / 2 - T, W / 2, y + H / 2)];
          frontGuides.push(...ticks);
          backGuides.push(...ticks);
        }
        out.push({ label: `Sheet ${p + 1}, front`, w: W, h: H, slots: front, guides: frontGuides });
        out.push({ label: `Sheet ${p + 1}, back`, w: W, h: H, slots: back, guides: backGuides });
      }
      return out;
    }

    if (project.format === "accordion") {
      const rows = N === 8 ? 2 : 1;
      const cw = W / 4;
      const ch = H / rows;
      const slots = [];
      const guides = [];
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < 4; i++) slots.push({ page: r * 4 + i, x: i * cw, y: r * ch, w: cw, h: ch, rotate: 0 });
        for (let i = 1; i < 4; i++) guides.push(fold(i * cw, r * ch, i * cw, (r + 1) * ch));
      }
      if (rows === 2) guides.push(cut(0, ch, W, ch));
      return [{ label: "The sheet", w: W, h: H, slots, guides }];
    }

    // 8 page mini zine
    const cw = W / 4;
    const ch = H / 2;
    const top = [4, 3, 2, 1];    // pages 5, 4, 3, 2, upside down
    const bottom = [5, 6, 7, 0]; // pages 6, 7, 8 (back cover), 1 (front cover)
    return [{
      label: "The sheet", w: W, h: H,
      slots: [
        ...top.map((page, i) => ({ page, x: i * cw, y: 0, w: cw, h: ch, rotate: 180 })),
        ...bottom.map((page, i) => ({ page, x: i * cw, y: ch, w: cw, h: ch, rotate: 0 })),
      ],
      guides: [
        fold(cw, 0, cw, H), fold(2 * cw, 0, 2 * cw, H), fold(3 * cw, 0, 3 * cw, H),
        fold(0, ch, cw, ch), fold(3 * cw, ch, W, ch),
        cut(cw, ch, 3 * cw, ch),
      ],
    }];
  },

  /* Reading order: pairs of facing pages [left, right] (null = nothing there); accordions are one strip. */
  spreads(project) {
    const N = project.count;
    if (project.format === "accordion") return [Array.from({ length: N }, (_, i) => i)];
    const out = [[null, 0]];
    for (let i = 1; i < N - 1; i += 2) out.push([i, i + 1]);
    out.push([N - 1, null]);
    return out;
  },

  label(project, i) {
    if (project.format === "accordion") return `Panel ${i + 1}`;
    if (i === 0) return "Front cover";
    if (i === project.count - 1) return "Back cover";
    return `Page ${i + 1}`;
  },

  spreadLabel(project, spread) {
    if (project.format === "accordion") return `All ${project.count} panels, unfolded`;
    const [a, b] = spread;
    if (a === null) return "Front cover";
    if (b === null) return "Back cover";
    return `Pages ${a + 1} and ${b + 1}`;
  },

  /* A page size for people: inches for Letter and Tabloid, millimeters for A4 and A3. */
  sizeText(project) {
    const { w, h } = this.pageSize(project);
    const metric = project.paper === "a4" || project.paper === "a3";
    if (metric) return `${Math.round((w / 72) * 25.4)} × ${Math.round((h / 72) * 25.4)} mm`;
    const inch = (v) => String(Math.round((v / 72) * 100) / 100);
    return `${inch(w)} × ${inch(h)} in`;
  },

  /* The printing and folding steps for this zine. */
  steps(project) {
    const sheets = this.sheetsNeeded(project);
    const cutLine = project.cuts ? "the dashed line" : "the middle crease";
    const foldLines = project.folds ? "the dotted lines" : "the creases";
    const print1 = "Print on one side of the paper at 100% (“actual size”), not “fit to page”.";
    switch (project.format) {
      case "booklet":
        return [
          "Print on both sides of the paper at 100% (“actual size”). Choose “flip on short edge”.",
          sheets > 1 ? "Pile the sheets in order, sheet 1 on top, with the covers facing up."
            : "Lay the sheet down with the covers facing up.",
          sheets > 1 ? "Fold the pile in half so sheet 1 wraps around the outside."
            : "Fold it in half so the front cover is on the outside.",
          "Staple twice along the fold, or sew it.",
        ];
      case "quarter":
        return [
          "Print on both sides of the paper at 100% (“actual size”). Choose “flip on long edge”.",
          `Cut each sheet in half along ${project.cuts ? "the dashed line" : "the middle"}.`,
          sheets > 1 || project.count > 4
            ? "Pile the pieces in order: the top half of sheet 1 on top, then its bottom half, then the top half of sheet 2, and so on. The covers face up."
            : "Keep the top half with the covers facing up.",
          "Fold the pile in half so the first piece wraps around the outside.",
          "Staple along the fold.",
        ];
      case "accordion":
        return project.count === 8
          ? [
            print1,
            `Cut along ${project.cuts ? "the dashed line" : "the middle"} to make two strips.`,
            "Tape the end of the first strip (panel 4) to the start of the second strip (panel 5). Put the tape on the back.",
            `Fold back and forth along ${foldLines}, like a fan, with panel 1 on top.`,
          ]
          : [print1, `Fold back and forth along ${foldLines}, like a fan, with panel 1 on top.`];
      default:
        return [
          print1,
          "Fold the sheet in half the long way with the printing outside, then unfold it.",
          "Fold it in half the short way, then in half again, so the creases make 8 boxes. Unfold it.",
          `Fold it in half the short way. Starting at the fold, cut along ${cutLine} to the next crease.`,
          "Open it up and fold it in half the long way again.",
          "Push the two ends toward the middle so the cut opens up, then fold the pages flat into a little book with the front cover on the outside.",
        ];
    }
  },

  sheetsText(project) {
    const n = this.sheetsNeeded(project);
    const s = n === 1 ? "1 sheet" : `${n} sheets`;
    if (project.format === "quarter") return `Uses ${s} of paper, printed on both sides, then cut in half.`;
    if (project.format === "booklet") return `Uses ${s} of paper, printed on both sides.`;
    return `Uses ${s} of paper, printed on one side.`;
  },
};

const StudioZineDraw = {
  SAFE: 14.4,   // points (0.2 in): words stay at least this far from the page's edges
  BORDER: 14.4, // points: the white border around pictures, when it's on

  hasContent(page) {
    return !!(page && (page.image || (page.text && page.text.trim()) || (page.background || "#ffffff").toLowerCase() !== "#ffffff"));
  },

  /* Where a picture goes on a page (inside the white border when it's on). */
  pictureBox(project, box, k) {
    const inset = project.border ? this.BORDER * k : 0;
    return { x: box.x + inset, y: box.y + inset, w: box.w - 2 * inset, h: box.h - 2 * inset };
  },

  /* The drawn size of a picture in its box (same sums as StudioCanvas.drawInBox). */
  pictureSize(pic, box, image) {
    const r = (((Math.round((image.rotate || 0) / 90) * 90) % 360) + 360) % 360;
    const sideways = r === 90 || r === 270;
    const pw = sideways ? pic.height : pic.width;
    const ph = sideways ? pic.width : pic.height;
    const base = image.fit === "fit" ? Math.min(box.w / pw, box.h / ph) : Math.max(box.w / pw, box.h / ph);
    const s = base * Math.max(0.05, image.zoom || 1);
    return { w: pw * s, h: ph * s };
  },

  /*
   * One page drawn into box (pixels); k = pixels per point. screen: also draw the on-screen hint
   * on empty pages (never printed). Returns false when the words don't all fit.
   */
  page(ctx, zine, index, box, k, { screen = false } = {}) {
    const page = zine.project.pages[index];
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.fillStyle = (page && page.background) || "#ffffff";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    let fits = true;
    if (page) {
      const item = page.image && zine.images.get(page.image.id);
      if (item && page.image.fit === "pattern") {
        this.pattern(ctx, item.pic, this.pictureBox(zine.project, box, k), page.image);
      } else if (item) {
        StudioCanvas.drawInBox(ctx, item.pic, this.pictureBox(zine.project, box, k), {
          mode: page.image.fit, zoom: page.image.zoom, panX: page.image.panX, panY: page.image.panY, rotate: page.image.rotate,
        });
      }
      fits = this.words(ctx, page, box, k);
      if (zine.project.numbers) this.number(ctx, zine.project, index, box, k);
      if (screen && !this.hasContent(page)) this.hint(ctx, box);
    }
    ctx.restore();
    return fits;
  },

  /* A picture repeated across the page: `across` copies per row, every other row shifted half a
     copy (like bricks), with a little space around each. */
  pattern(ctx, pic, area, image) {
    const r = (((Math.round((image.rotate || 0) / 90) * 90) % 360) + 360) % 360;
    const sideways = r === 90 || r === 270;
    const pw = sideways ? pic.height : pic.width;
    const ph = sideways ? pic.width : pic.height;
    const across = Math.max(1, Math.min(10, Math.round(image.across || 3)));
    const cellW = area.w / across;
    const drawnW = cellW * 0.84;
    const drawnH = (drawnW * ph) / pw;
    const cellH = drawnH / 0.84;
    const s = drawnW / pw;
    const rows = Math.ceil(area.h / cellH) + 1;
    const top = area.y + (area.h - rows * cellH) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
    ctx.imageSmoothingQuality = "high";
    for (let row = -1; row <= rows; row++) {
      const shift = Math.abs(row) % 2 === 1 ? cellW / 2 : 0;
      for (let col = -1; col <= across; col++) {
        ctx.save();
        ctx.translate(area.x + (col + 0.5) * cellW + shift, top + (row + 0.5) * cellH);
        ctx.rotate((r * Math.PI) / 180);
        ctx.drawImage(pic.image || pic, (-pic.width * s) / 2, (-pic.height * s) / 2, pic.width * s, pic.height * s);
        ctx.restore();
      }
    }
    ctx.restore();
  },

  words(ctx, page, box, k) {
    const text = String(page.text || "").replace(/\s+$/, "");
    if (!text.trim()) return true;
    const size = page.size * k;
    const margin = this.SAFE * k;
    const maxWidth = Math.max(4, box.w - 2 * margin);
    ctx.font = StudioFonts.css(page.font, size);
    const lines = this.wrap(ctx, text, maxWidth);
    const lineHeight = size * 1.25;
    const blockHeight = lines.length * lineHeight;
    const room = box.h - 2 * margin;
    let top = box.y + (box.h - blockHeight) / 2;
    if (page.place === "top") top = box.y + margin;
    if (page.place === "bottom") top = box.y + box.h - margin - blockHeight;
    const align = page.align === "left" || page.align === "right" ? page.align : "center";
    const x = align === "left" ? box.x + margin : align === "right" ? box.x + box.w - margin : box.x + box.w / 2;
    if (page.box) {
      const pad = size * 0.45;
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const bw = widest + 2 * pad;
      const bx = align === "left" ? x - pad : align === "right" ? x - bw + pad : x - bw / 2;
      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, top - pad * 0.6, bw, blockHeight + pad * 1.2, pad);
      else ctx.rect(bx, top - pad * 0.6, bw, blockHeight + pad * 1.2);
      ctx.fill();
    }
    ctx.fillStyle = page.color || "#111111";
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    lines.forEach((line, i) => ctx.fillText(line, x, top + lineHeight * (i + 0.5)));
    return blockHeight <= room + 0.5;
  },

  /* Lines that fit maxWidth: breaks at spaces, keeps the writer's own line breaks, splits long words. */
  wrap(ctx, text, maxWidth) {
    const lines = [];
    const fits = (s) => ctx.measureText(s).width <= maxWidth;
    const pushLong = (word) => {
      let chunk = "";
      for (const ch of word) {
        if (chunk && !fits(chunk + ch)) { lines.push(chunk); chunk = ch; } else chunk += ch;
      }
      return chunk;
    };
    for (const para of String(text).split(/\r?\n/)) {
      const words = para.split(/[ \t]+/).filter(Boolean);
      if (!words.length) { lines.push(""); continue; }
      let line = "";
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (fits(test)) { line = test; continue; }
        if (line) lines.push(line);
        line = fits(word) ? word : pushLong(word);
      }
      lines.push(line);
    }
    return lines;
  },

  number(ctx, project, index, box, k) {
    const inside = project.format === "accordion" || (index > 0 && index < project.count - 1);
    if (!inside) return;
    ctx.font = StudioFonts.css("Rubik", 8 * k);
    ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(String(index + 1), box.x + box.w / 2, box.y + box.h - this.SAFE * k * 0.5);
  },

  hint(ctx, box) {
    const size = Math.max(10, Math.min(box.w, box.h) * 0.06);
    ctx.font = `400 ${size}px "Rubik", sans-serif`;
    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Add a picture or words", box.x + box.w / 2, box.y + box.h / 2);
  },

  /* A whole printed side; k = pixels per point. */
  side(ctx, zine, side, k, { screen = false, guides = true } = {}) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, side.w * k, side.h * k);
    for (const slot of side.slots) {
      const box = { x: slot.x * k, y: slot.y * k, w: slot.w * k, h: slot.h * k };
      if (slot.rotate === 180) {
        ctx.save();
        ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
        ctx.rotate(Math.PI);
        this.page(ctx, zine, slot.page, { x: -box.w / 2, y: -box.h / 2, w: box.w, h: box.h }, k, { screen });
        ctx.restore();
      } else {
        this.page(ctx, zine, slot.page, box, k, { screen });
      }
    }
    if (guides) this.guides(ctx, zine.project, side, k);
  },

  guides(ctx, project, side, k) {
    ctx.save();
    ctx.lineCap = "round";
    for (const g of side.guides) {
      if ((g.kind === "fold" && !project.folds) || (g.kind === "cut" && !project.cuts)) continue;
      const fold = g.kind === "fold";
      ctx.strokeStyle = fold ? "rgba(0, 0, 0, 0.45)" : "rgba(0, 0, 0, 0.8)";
      ctx.lineWidth = Math.max(1, (fold ? 0.5 : 0.6) * k);
      ctx.setLineDash(fold ? [0.01, 2.5 * k] : [4 * k, 3 * k]);
      ctx.beginPath();
      ctx.moveTo(g.x1 * k, g.y1 * k);
      ctx.lineTo(g.x2 * k, g.y2 * k);
      ctx.stroke();
    }
    ctx.restore();
  },
};

const StudioZine = {
  root: null,
  els: {},
  project: null,
  images: new Map(), // image id → { blob, pic }
  selected: 0,
  view: "edit",
  fontsReady: new Set(),
  fontsLoading: new Set(),
  frame: 0,
  saveTimer: 0,
  drag: null,
  editK: 1,
  STORE: "zine-project",
  IMAGE: "zine-image-",
  FILE_TAG: "divyaduraisamy studio zine",

  async init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    this.find();
    StudioPaper.fillSelect(this.els.paper, ["letter", "a4", "tabloid", "a3"]);
    StudioFonts.fillSelect(this.els.font, { selected: "Neat Handwriting" });
    this.project = this.fresh();
    this.bindEvents();
    this.syncControls();
    this.renderAll();
    const restored = await this.restore();
    this.syncControls();
    this.renderAll();
    if (restored) StudioUI.say(this.els.status, "Welcome back. Your zine was saved in this browser.");
  },

  find() {
    const $ = (sel) => this.root.querySelector(sel);
    this.els = {
      title: $("#t-zine-title"), formatHint: $("#t-zine-format-hint"), paper: $("#t-zine-paper"), count: $("#t-zine-count"),
      sizeHint: $("#t-zine-size-hint"), border: $("#t-zine-border"), numbers: $("#t-zine-numbers"),
      pageTitle: $("#t-zine-page-title"), drop: $("#t-zine-drop"), fileLabel: $("#t-zine-file-label"),
      picture: $("#t-zine-picture"), zoom: $("#t-zine-zoom"), zoomOut: $("#t-zine-zoom-out"),
      zoomField: $("#t-zine-zoom-field"), panRow: $("#t-zine-pan-row"), dragHint: $("#t-zine-drag-hint"),
      acrossField: $("#t-zine-across-field"), across: $("#t-zine-across"), acrossOut: $("#t-zine-across-out"),
      blank: $("#t-zine-blank"), blankText: $("#t-zine-blank-text"), blankList: $("#t-zine-blank-list"),
      panX: $("#t-zine-panx"), panY: $("#t-zine-pany"), rotate: $("#t-zine-rotate"), removePicture: $("#t-zine-remove-picture"),
      text: $("#t-zine-text"), textWarn: $("#t-zine-text-warn"), font: $("#t-zine-font"), size: $("#t-zine-size"),
      sizeOut: $("#t-zine-size-out"), box: $("#t-zine-box"), color: $("#t-zine-color"), bg: $("#t-zine-bg"),
      earlier: $("#t-zine-earlier"), later: $("#t-zine-later"), clear: $("#t-zine-clear"),
      folds: $("#t-zine-folds"), cuts: $("#t-zine-cuts"), pdf: $("#t-zine-pdf"), pdfTop: $("#t-zine-pdf-top"),
      sheetsHint: $("#t-zine-sheets-hint"), steps: $("#t-zine-steps"), saved: $("#t-zine-saved"),
      saveFile: $("#t-zine-save-file"), openFile: $("#t-zine-open-file"), reset: $("#t-zine-reset"),
      tabs: Array.from(this.root.querySelectorAll('[role="tab"]')), editFrame: $("#t-zine-editframe"),
      canvas: $("#t-zine-canvas"), strip: $("#t-zine-strip"), spreads: $("#t-zine-spreads"), sheets: $("#t-zine-sheets"),
      status: $("#t-zine-status"),
    };
  },

  /* ---------- The zine's data ---------- */

  fresh() {
    return {
      version: 1, title: "", format: "mini", paper: StudioPaper.guess(), count: 8,
      border: true, numbers: false, folds: true, cuts: true, quality: 300,
      pages: Array.from({ length: 8 }, () => this.blankPage()),
    };
  },

  /* An empty page; `like` passes on its word style (font, size, colors) so new pages match. */
  blankPage(like = null) {
    const page = {
      image: null, text: "", font: "Neat Handwriting", size: 18, color: "#111111",
      align: "center", place: "middle", box: false, background: "#ffffff",
    };
    if (like) for (const key of ["font", "size", "color", "align", "place", "box"]) page[key] = like[key];
    return page;
  },

  /* A saved or opened project, checked and completed (anything odd falls back to the default). */
  clean(data) {
    const base = this.fresh();
    const p = data && typeof data === "object" ? data : {};
    const out = { ...base };
    out.title = typeof p.title === "string" ? p.title.slice(0, 80) : "";
    out.format = StudioZineLayout.FORMATS[p.format] ? p.format : "mini";
    out.paper = StudioPaper.sizes[p.paper] ? p.paper : base.paper;
    out.count = StudioZineLayout.nearestCount(out.format, Number(p.count) || 8);
    for (const key of ["border", "numbers", "folds", "cuts"]) if (typeof p[key] === "boolean") out[key] = p[key];
    out.quality = Number(p.quality) === 200 ? 200 : 300;
    const pages = Array.isArray(p.pages) ? p.pages : [];
    out.pages = Array.from({ length: out.count }, (_, i) => this.cleanPage(pages[i]));
    return out;
  },

  cleanPage(data) {
    const page = this.blankPage();
    if (!data || typeof data !== "object") return page;
    const color = (v, d) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
    page.text = typeof data.text === "string" ? data.text.slice(0, 4000) : "";
    page.font = typeof data.font === "string" && data.font ? data.font : page.font;
    page.size = Math.min(120, Math.max(6, Number(data.size) || page.size));
    page.color = color(data.color, page.color);
    page.background = color(data.background, page.background);
    page.align = ["left", "center", "right"].includes(data.align) ? data.align : page.align;
    page.place = ["top", "middle", "bottom"].includes(data.place) ? data.place : page.place;
    page.box = data.box === true;
    const img = data.image;
    if (img && typeof img === "object" && typeof img.id === "string") {
      const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
      page.image = {
        id: img.id, fit: ["fit", "pattern"].includes(img.fit) ? img.fit : "fill", zoom: num(img.zoom, 1, 3, 1),
        across: Math.round(num(img.across, 1, 10, 3)),
        panX: num(img.panX, -1, 1, 0), panY: num(img.panY, -1, 1, 0), rotate: [0, 90, 180, 270].includes(img.rotate) ? img.rotate : 0,
      };
    }
    return page;
  },

  page() {
    return this.project.pages[this.selected];
  },

  hasAnyContent() {
    return !!this.project.title || this.project.pages.some((p) => StudioZineDraw.hasContent(p));
  },

  usedImageIds() {
    return new Set(this.project.pages.filter((p) => p.image).map((p) => p.image.id));
  },

  /* ---------- Saving in the browser ---------- */

  async restore() {
    const saved = await StudioStore.get(this.STORE);
    if (!saved) return false;
    this.project = this.clean(saved);
    for (const id of this.usedImageIds()) {
      const blob = await StudioStore.get(this.IMAGE + id);
      if (blob) {
        try { await this.adopt(id, blob); } catch (e) { /* treated as missing below */ }
      }
    }
    for (const page of this.project.pages) if (page.image && !this.images.has(page.image.id)) page.image = null;
    return this.hasAnyContent();
  },

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 600);
  },

  async save() {
    const ok = await StudioStore.set(this.STORE, this.project);
    this.els.saved.textContent = ok
      ? "Your zine is saved in this browser as you go."
      : "This browser won't keep your zine (private browsing can stop it). Use “Save project file” to keep your work.";
  },

  /* Pictures no page uses any more are let go, here and in the browser's storage. */
  tidyImages() {
    const used = this.usedImageIds();
    for (const [id, item] of this.images) {
      if (used.has(id)) continue;
      if (item.pic.image && item.pic.image.close) item.pic.image.close();
      this.images.delete(id);
      StudioStore.remove(this.IMAGE + id);
    }
  },

  /* ---------- Pictures ---------- */

  async adopt(id, blob) {
    const pic = await StudioFiles.loadBlob(blob, id);
    this.images.set(id, { blob, pic });
  },

  /* A picture file, made a sensible size (2400 px on its longest side), kept and stored. */
  async importFile(file) {
    const pic = await StudioFiles.loadImage(file);
    const canvas = StudioCanvas.fromImage(pic, 2400);
    if (pic.image && pic.image.close) pic.image.close();
    const maybeClear = /png|webp|gif|avif/i.test(file.type || "");
    const clear = maybeClear && StudioImage.hasTransparency(StudioCanvas.pixels(canvas));
    const blob = clear ? await StudioCanvas.toBlob(canvas, "image/png") : await StudioCanvas.toBlob(canvas, "image/jpeg", 0.92);
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await this.adopt(id, blob);
    await StudioStore.set(this.IMAGE + id, blob);
    return id;
  },

  /* The first picture goes on page `start`; more fill the next pages that have no picture. */
  async addPictures(files, start) {
    const pages = this.project.pages;
    const targets = [start];
    for (let i = start + 1; i < pages.length && targets.length < files.length; i++) if (!pages[i].image) targets.push(i);
    let placed = 0;
    let failed = "";
    for (let f = 0; f < Math.min(files.length, targets.length); f++) {
      StudioUI.say(this.els.status, files.length > 1 ? `Adding picture ${f + 1} of ${files.length}…` : "Adding your picture…");
      try {
        const id = await this.importFile(files[f]);
        pages[targets[f]].image = { id, fit: "fill", zoom: 1, panX: 0, panY: 0, rotate: 0, across: 3 };
        placed += 1;
      } catch (e) {
        failed = e.message;
      }
    }
    this.tidyImages();
    this.syncControls();
    this.changed();
    const left = files.length - targets.length;
    let message = placed === 1 ? `Added a picture to the ${StudioZineLayout.label(this.project, targets[0]).toLowerCase()}.`
      : placed > 1 ? `Added ${placed} pictures.` : "";
    if (left > 0) message += ` ${left === 1 ? "1 picture didn't" : `${left} pictures didn't`} fit. Add more pages to use ${left === 1 ? "it" : "them"}.`;
    if (failed) message += ` ${failed}`;
    StudioUI.say(this.els.status, message.trim(), failed && !placed ? "error" : "");
  },

  /* ---------- Changing the zine ---------- */

  changed() {
    // A short timer rather than an animation frame, so it also redraws in a hidden tab.
    if (!this.frame) this.frame = setTimeout(() => { this.frame = 0; this.renderAll(); }, 16);
    this.scheduleSave();
  },

  /* Change the number of pages. Growing adds blank pages before the back cover; shrinking asks
     first if pages with something on them would go. Returns false if the visitor says no. */
  resize(n) {
    const pages = this.project.pages;
    const old = pages.length;
    if (n === old) return true;
    const accordion = this.project.format === "accordion";
    if (n > old) {
      const back = accordion ? null : pages.pop();
      const like = pages[pages.length - 1] || null;
      while (pages.length < (accordion ? n : n - 1)) pages.push(this.blankPage(like));
      if (back) pages.push(back);
    } else {
      const going = accordion ? pages.slice(n) : pages.slice(n - 1, old - 1);
      const full = going.filter((p) => StudioZineDraw.hasContent(p)).length;
      if (full && !window.confirm(`${full === 1 ? "1 page" : `${full} pages`} with pictures or words will be removed. Go ahead?`)) return false;
      if (accordion) pages.splice(n);
      else { const back = pages.pop(); pages.splice(n - 1); pages.push(back); }
    }
    this.project.count = n;
    if (this.selected >= n) this.selected = n - 1;
    this.tidyImages();
    return true;
  },

  setFormat(format) {
    const before = this.project.format;
    const target = StudioZineLayout.nearestCount(format, this.project.count);
    this.project.format = format;
    if (!this.resize(target)) {
      this.project.format = before;
      this.syncControls();
      return;
    }
    this.syncControls();
    this.changed();
  },

  move(step) {
    const i = this.selected;
    const j = i + step;
    const pages = this.project.pages;
    if (j < 0 || j >= pages.length) return;
    [pages[i], pages[j]] = [pages[j], pages[i]];
    this.selected = j;
    this.syncControls();
    this.changed();
    StudioUI.say(this.els.status, `Moved to ${StudioZineLayout.label(this.project, j).toLowerCase()}.`);
  },

  select(i) {
    this.selected = Math.max(0, Math.min(this.project.count - 1, i));
    this.syncControls();
    this.renderEditor();
    this.renderStrip();
  },

  /* ---------- Events ---------- */

  bindEvents() {
    const e = this.els;
    const pageSet = (fn) => () => { fn(this.page()); this.changed(); };
    const imageSet = (fn) => () => { const p = this.page(); if (p.image) { fn(p.image); this.changed(); } };

    e.title.addEventListener("input", () => { this.project.title = e.title.value; this.scheduleSave(); });
    this.root.querySelectorAll('input[name="t-zine-format"]').forEach((r) => r.addEventListener("change", () => { if (r.checked) this.setFormat(r.value); }));
    e.paper.addEventListener("change", () => { this.project.paper = e.paper.value; this.syncControls(); this.changed(); });
    e.count.addEventListener("change", () => {
      if (!this.resize(Number(e.count.value))) e.count.value = String(this.project.count);
      this.syncControls();
      this.changed();
    });
    for (const key of ["border", "numbers", "folds", "cuts"]) {
      e[key].addEventListener("change", () => { this.project[key] = e[key].checked; this.syncControls(); this.changed(); });
    }
    this.root.querySelectorAll('input[name="t-zine-quality"]').forEach((r) => r.addEventListener("change", () => {
      if (r.checked) { this.project.quality = Number(r.value); this.scheduleSave(); }
    }));

    StudioFiles.dropZone(e.drop, { multiple: true, onFiles: (files) => this.addPictures(files, this.selected) });
    StudioSamples.attach(e.drop, { multiple: true, onFiles: (files) => this.addPictures(files, this.selected) });
    StudioFiles.dropZone(e.editFrame, { multiple: true, paste: false, onFiles: (files) => this.addPictures(files, this.selected) });

    this.root.querySelectorAll('input[name="t-zine-fit"]').forEach((r) => r.addEventListener("change", () => {
      const img = this.page().image;
      if (!img || !r.checked) return;
      img.fit = r.value;
      img.panX = 0;
      img.panY = 0;
      if (!img.across) img.across = 3;
      this.syncControls();
      this.changed();
    }));
    e.across.addEventListener("input", imageSet((img) => { img.across = Number(e.across.value); }));
    StudioUI.range(e.across, e.acrossOut, (v) => `${v} across`);
    e.blankList.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-page]");
      if (!btn) return;
      this.setView("edit");
      this.select(Number(btn.dataset.page));
      const title = this.els.pageTitle;
      title.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      title.focus({ preventScroll: true });
    });
    e.zoom.addEventListener("input", imageSet((img) => { img.zoom = Number(e.zoom.value); }));
    StudioUI.range(e.zoom, e.zoomOut, (v) => `${Math.round(v * 100)}%`);
    e.panX.addEventListener("input", imageSet((img) => { img.panX = Number(e.panX.value); }));
    e.panY.addEventListener("input", imageSet((img) => { img.panY = Number(e.panY.value); }));
    e.rotate.addEventListener("click", imageSet((img) => { img.rotate = (img.rotate + 90) % 360; img.panX = 0; img.panY = 0; }));
    e.removePicture.addEventListener("click", () => {
      this.page().image = null;
      this.tidyImages();
      this.syncControls();
      this.changed();
      StudioUI.say(this.els.status, "Picture removed.");
    });

    e.text.addEventListener("input", pageSet((p) => { p.text = e.text.value; }));
    e.font.addEventListener("change", pageSet((p) => { p.font = e.font.value; }));
    e.size.addEventListener("input", pageSet((p) => { p.size = Number(e.size.value); }));
    StudioUI.range(e.size, e.sizeOut, (v) => `${v} pt`);
    this.root.querySelectorAll('input[name="t-zine-align"]').forEach((r) => r.addEventListener("change", pageSet((p) => { if (r.checked) p.align = r.value; })));
    this.root.querySelectorAll('input[name="t-zine-place"]').forEach((r) => r.addEventListener("change", pageSet((p) => { if (r.checked) p.place = r.value; })));
    e.box.addEventListener("change", pageSet((p) => { p.box = e.box.checked; }));
    e.color.addEventListener("input", pageSet((p) => { p.color = e.color.value; }));
    e.bg.addEventListener("input", pageSet((p) => { p.background = e.bg.value; }));
    e.earlier.addEventListener("click", () => this.move(-1));
    e.later.addEventListener("click", () => this.move(1));
    e.clear.addEventListener("click", () => {
      const p = this.page();
      if (StudioZineDraw.hasContent(p) && !window.confirm("Clear everything on this page?")) return;
      this.project.pages[this.selected] = this.blankPage(p);
      this.tidyImages();
      this.syncControls();
      this.changed();
    });

    const pdf = (button) => () => StudioUI.busy(button, this.els.status, () => this.downloadPDF(), "Making your PDF…");
    e.pdf.addEventListener("click", pdf(e.pdf));
    e.pdfTop.addEventListener("click", pdf(e.pdfTop));
    e.saveFile.addEventListener("click", () => StudioUI.busy(e.saveFile, this.els.status, () => this.saveFile(), "Saving…"));
    e.openFile.addEventListener("change", async () => {
      const file = e.openFile.files && e.openFile.files[0];
      e.openFile.value = "";
      if (!file) return;
      try { await this.openFile(file); } catch (err) { StudioUI.say(this.els.status, err.message, "error"); }
    });
    e.reset.addEventListener("click", () => this.startOver());

    e.tabs.forEach((tab) => {
      tab.addEventListener("click", () => this.setView(tab.dataset.view));
      tab.addEventListener("keydown", (ev) => {
        const i = e.tabs.indexOf(tab);
        const next = ev.key === "ArrowRight" ? i + 1 : ev.key === "ArrowLeft" ? i - 1 : ev.key === "Home" ? 0 : ev.key === "End" ? e.tabs.length - 1 : null;
        if (next === null) return;
        ev.preventDefault();
        const t = e.tabs[(next + e.tabs.length) % e.tabs.length];
        t.focus();
        this.setView(t.dataset.view);
      });
    });

    e.strip.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".t-zine-thumb");
      if (btn) this.select(Number(btn.dataset.index));
    });
    e.strip.addEventListener("dragover", (ev) => {
      const btn = ev.target.closest(".t-zine-thumb");
      if (!btn) return;
      ev.preventDefault();
      btn.classList.add("is-over");
    });
    e.strip.addEventListener("dragleave", (ev) => {
      const btn = ev.target.closest(".t-zine-thumb");
      if (btn) btn.classList.remove("is-over");
    });
    e.strip.addEventListener("drop", (ev) => {
      const btn = ev.target.closest(".t-zine-thumb");
      if (!btn) return;
      ev.preventDefault();
      btn.classList.remove("is-over");
      const files = Array.from(ev.dataTransfer.files || []).filter((f) => StudioFiles.accepts(f, "image/*"));
      if (!files.length) return;
      this.selected = Number(btn.dataset.index);
      this.addPictures(files, this.selected);
    });

    e.canvas.addEventListener("pointerdown", (ev) => this.dragStart(ev));
    e.canvas.addEventListener("pointermove", (ev) => this.dragMove(ev));
    e.canvas.addEventListener("pointerup", (ev) => this.dragEnd(ev));
    e.canvas.addEventListener("pointercancel", (ev) => this.dragEnd(ev));

    window.addEventListener("resize", StudioUI.debounce(() => this.renderAll(), 150));
  },

  setView(view) {
    this.view = view;
    this.els.tabs.forEach((tab) => {
      const on = tab.dataset.view === view;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
    });
    this.renderAll();
  },

  /* Drag the picture around on the big page. */
  dragStart(ev) {
    const page = this.page();
    const item = page.image && this.images.get(page.image.id);
    if (!item || page.image.fit === "pattern") return;
    const { w, h } = StudioZineLayout.pageSize(this.project);
    const k = this.editK;
    const area = StudioZineDraw.pictureBox(this.project, { x: 0, y: 0, w: w * k, h: h * k }, k);
    const size = StudioZineDraw.pictureSize(item.pic, area, page.image);
    const rect = this.els.canvas.getBoundingClientRect();
    this.drag = {
      id: ev.pointerId, x: ev.clientX, y: ev.clientY, panX: page.image.panX, panY: page.image.panY,
      rangeX: Math.abs(size.w - area.w) / 2, rangeY: Math.abs(size.h - area.h) / 2,
      ratio: this.els.canvas.width / Math.max(1, rect.width),
    };
    this.els.canvas.setPointerCapture(ev.pointerId);
    this.els.canvas.classList.add("is-dragging");
    ev.preventDefault();
  },

  dragMove(ev) {
    const d = this.drag;
    if (!d || ev.pointerId !== d.id) return;
    const img = this.page().image;
    if (!img) return;
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    if (d.rangeX > 0.5) img.panX = clamp(d.panX + ((ev.clientX - d.x) * d.ratio) / d.rangeX);
    if (d.rangeY > 0.5) img.panY = clamp(d.panY + ((ev.clientY - d.y) * d.ratio) / d.rangeY);
    this.els.panX.value = String(img.panX);
    this.els.panY.value = String(img.panY);
    this.changed();
  },

  dragEnd(ev) {
    if (!this.drag || ev.pointerId !== this.drag.id) return;
    this.drag = null;
    this.els.canvas.classList.remove("is-dragging");
  },

  /* ---------- Controls follow the data ---------- */

  syncControls() {
    const e = this.els;
    const p = this.project;
    const page = this.page();
    e.title.value = p.title;
    this.root.querySelectorAll('input[name="t-zine-format"]').forEach((r) => { r.checked = r.value === p.format; });
    e.formatHint.textContent = StudioZineLayout.FORMATS[p.format].hint;
    e.paper.value = p.paper;
    const counts = StudioZineLayout.FORMATS[p.format].counts;
    const unit = p.format === "accordion" ? "panels" : "pages";
    e.count.innerHTML = counts.map((n) => `<option value="${n}"${n === p.count ? " selected" : ""}>${n} ${unit}</option>`).join("");
    e.count.disabled = counts.length === 1;
    this.root.querySelector('label[for="t-zine-count"]').textContent = p.format === "accordion" ? "Panels" : "Pages";
    e.sizeHint.textContent = `Each ${p.format === "accordion" ? "panel" : "page"} is ${StudioZineLayout.sizeText(p)}.`;
    e.border.checked = p.border;
    e.numbers.checked = p.numbers;
    e.folds.checked = p.folds;
    e.cuts.checked = p.cuts;
    this.root.querySelectorAll('input[name="t-zine-quality"]').forEach((r) => { r.checked = Number(r.value) === p.quality; });
    e.sheetsHint.textContent = StudioZineLayout.sheetsText(p);
    e.steps.innerHTML = StudioZineLayout.steps(p).map((s) => `<li>${StudioUI.escape(s)}</li>`).join("");

    // This page
    const label = StudioZineLayout.label(p, this.selected);
    e.pageTitle.textContent = label;
    const img = page.image;
    e.picture.hidden = !img;
    e.fileLabel.textContent = img ? "Replace picture" : "Choose a picture";
    if (img) {
      this.root.querySelectorAll('input[name="t-zine-fit"]').forEach((r) => { r.checked = r.value === img.fit; });
      const pattern = img.fit === "pattern";
      e.acrossField.hidden = !pattern;
      e.zoomField.hidden = pattern;
      e.panRow.hidden = pattern;
      e.dragHint.hidden = pattern;
      e.across.value = String(img.across || 3);
      e.acrossOut.textContent = `${img.across || 3} across`;
      e.zoom.value = String(img.zoom);
      e.zoomOut.textContent = `${Math.round(img.zoom * 100)}%`;
      e.panX.value = String(img.panX);
      e.panY.value = String(img.panY);
    }
    if (document.activeElement !== e.text) e.text.value = page.text;
    if (!Array.from(e.font.options).some((o) => o.value === page.font)) {
      e.font.insertAdjacentHTML("beforeend", `<option value="${StudioUI.escape(page.font)}">${StudioUI.escape(page.font)}</option>`);
    }
    e.font.value = page.font;
    e.size.value = String(page.size);
    e.sizeOut.textContent = `${page.size} pt`;
    this.root.querySelectorAll('input[name="t-zine-align"]').forEach((r) => { r.checked = r.value === page.align; });
    this.root.querySelectorAll('input[name="t-zine-place"]').forEach((r) => { r.checked = r.value === page.place; });
    e.box.checked = page.box;
    e.color.value = page.color;
    e.bg.value = page.background;
    e.earlier.disabled = this.selected === 0;
    e.later.disabled = this.selected === p.count - 1;
  },

  /* ---------- Drawing on screen ---------- */

  /* Start loading the fonts the pages use; redraw once each one is ready. */
  loadFonts() {
    const families = new Set(this.project.pages.filter((p) => p.text && p.text.trim()).map((p) => p.font));
    if (this.project.numbers) families.add("Rubik");
    for (const family of families) {
      if (this.fontsReady.has(family) || this.fontsLoading.has(family)) continue;
      this.fontsLoading.add(family);
      StudioFonts.ready(family).then(() => {
        this.fontsReady.add(family);
        this.fontsLoading.delete(family);
        this.changed();
      });
    }
  },

  /* The note above the download button: which pages are blank, with a button to edit each. */
  renderBlanks() {
    const p = this.project;
    const blank = p.pages.map((pg, i) => i).filter((i) => !StudioZineDraw.hasContent(p.pages[i]));
    this.els.blank.hidden = !blank.length;
    if (!blank.length) return;
    if (blank.length === p.count) {
      this.els.blankText.textContent = "Every page is blank so far. Add pictures or words to the pages above.";
      this.els.blankList.innerHTML = "";
      return;
    }
    this.els.blankText.textContent = this.blankSentence(blank);
    const shown = blank.slice(0, 10);
    this.els.blankList.innerHTML = shown.map((i) => {
      const label = StudioZineLayout.label(p, i).toLowerCase();
      return `<button type="button" class="t-btn t-btn--small" data-page="${i}">Edit ${/cover/.test(label) ? "the " : ""}${StudioUI.escape(label)}</button>`;
    }).join("") + (blank.length > shown.length ? `<span class="t-hint">and ${blank.length - shown.length} more</span>` : "");
  },

  /* "Page 3 and the back cover are blank. They'll print empty, with just a page number." */
  blankSentence(blank) {
    const p = this.project;
    const name = (i) => {
      const label = StudioZineLayout.label(p, i);
      return /cover/i.test(label) ? `the ${label.toLowerCase()}` : label.toLowerCase();
    };
    const names = blank.map(name);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    const numbered = p.numbers && blank.some((i) => p.format === "accordion" || (i > 0 && i < p.count - 1));
    const sentence = `${list.charAt(0).toUpperCase()}${list.slice(1)} ${names.length === 1 ? "is" : "are"} blank.`;
    return `${sentence} ${names.length === 1 ? "It" : "They"}’ll print empty${numbered ? ", with just the page number" : ""}.`;
  },

  renderAll() {
    this.loadFonts();
    this.renderBlanks();
    if (this.view === "edit") {
      this.renderEditor();
      this.renderStrip();
    } else if (this.view === "read") {
      this.renderSpreads();
    } else {
      this.renderSheets();
    }
  },

  dpr() {
    return Math.min(2, window.devicePixelRatio || 1);
  },

  sizeCanvas(canvas, cssW, cssH) {
    const dpr = this.dpr();
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${Math.round(cssW)}px`;
    canvas.style.height = `${Math.round(cssH)}px`;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return ctx;
  },

  renderEditor() {
    const { w, h } = StudioZineLayout.pageSize(this.project);
    const frame = this.els.editFrame;
    const room = Math.max(200, (frame.clientWidth || 600) - 48);
    const tall = Math.max(240, Math.min(window.innerHeight * 0.62, 760));
    const scale = Math.min(room / w, tall / h);
    const c = this.els.canvas;
    const ctx = this.sizeCanvas(c, w * scale, h * scale);
    const k = c.width / w;
    this.editK = k;
    const fits = StudioZineDraw.page(ctx, this, this.selected, { x: 0, y: 0, w: c.width, h: c.height }, k, { screen: true });
    // Where words stay (screen only): a faint dashed line at the safe margin.
    const m = StudioZineDraw.SAFE * k;
    ctx.save();
    ctx.strokeStyle = "rgba(0, 0, 0, 0.18)";
    ctx.lineWidth = Math.max(1, this.dpr());
    ctx.setLineDash([4 * this.dpr(), 4 * this.dpr()]);
    ctx.strokeRect(m, m, c.width - 2 * m, c.height - 2 * m);
    ctx.restore();
    const label = StudioZineLayout.label(this.project, this.selected);
    c.setAttribute("aria-label", `Preview of the ${label.toLowerCase()}`);
    c.classList.toggle("is-movable", !!this.page().image);
    this.els.textWarn.textContent = fits ? "" : "The words don't all fit on this page. Try a smaller size or fewer words.";
  },

  renderStrip() {
    const p = this.project;
    const list = this.els.strip;
    if (list.children.length !== p.count) {
      list.innerHTML = Array.from({ length: p.count }, (_, i) =>
        `<li><button type="button" class="t-zine-thumb" data-index="${i}" aria-pressed="false"><canvas aria-hidden="true"></canvas><span></span></button></li>`).join("");
    }
    const { w, h } = StudioZineLayout.pageSize(p);
    const cssH = 104;
    const cssW = (w / h) * cssH;
    list.querySelectorAll(".t-zine-thumb").forEach((btn, i) => {
      const label = StudioZineLayout.label(p, i);
      btn.setAttribute("aria-pressed", String(i === this.selected));
      const empty = !StudioZineDraw.hasContent(p.pages[i]);
      btn.classList.toggle("is-blank", empty);
      btn.setAttribute("aria-label", `${label}${empty ? " (blank)" : ""}`);
      btn.querySelector("span").textContent = label;
      const canvas = btn.querySelector("canvas");
      const ctx = this.sizeCanvas(canvas, cssW, cssH);
      StudioZineDraw.page(ctx, this, i, { x: 0, y: 0, w: canvas.width, h: canvas.height }, canvas.width / w);
    });
  },

  renderSpreads() {
    const p = this.project;
    const { w, h } = StudioZineLayout.pageSize(p);
    const box = this.els.spreads;
    const room = Math.max(240, box.clientWidth || 640);
    box.innerHTML = "";
    for (const spread of StudioZineLayout.spreads(p)) {
      const count = p.format === "accordion" ? spread.length : spread.filter((x) => x !== null).length;
      const cssH = Math.min(p.format === "accordion" ? 320 : 260, (room / (count * w)) * h);
      const figure = document.createElement("figure");
      const canvas = document.createElement("canvas");
      canvas.setAttribute("role", "img");
      const caption = StudioZineLayout.spreadLabel(p, spread);
      canvas.setAttribute("aria-label", caption);
      const ctx = this.sizeCanvas(canvas, (w / h) * cssH * count, cssH);
      const k = canvas.height / h;
      spread.filter((x) => x !== null).forEach((index, n) => {
        StudioZineDraw.page(ctx, this, index, { x: n * w * k, y: 0, w: w * k, h: canvas.height }, k);
      });
      if (count > 1) {
        // The fold between facing pages.
        ctx.save();
        ctx.strokeStyle = "rgba(0, 0, 0, 0.18)";
        ctx.lineWidth = 1;
        for (let n = 1; n < count; n++) {
          ctx.beginPath();
          ctx.moveTo(n * w * k, 0);
          ctx.lineTo(n * w * k, canvas.height);
          ctx.stroke();
        }
        ctx.restore();
      }
      figure.appendChild(canvas);
      figure.insertAdjacentHTML("beforeend", `<figcaption>${StudioUI.escape(caption)}</figcaption>`);
      box.appendChild(figure);
    }
  },

  renderSheets() {
    const p = this.project;
    const box = this.els.sheets;
    const room = Math.max(240, Math.min(980, box.clientWidth || 720));
    box.innerHTML = "";
    for (const side of StudioZineLayout.sides(p)) {
      const figure = document.createElement("figure");
      const canvas = document.createElement("canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `${side.label}, as it prints`);
      const ctx = this.sizeCanvas(canvas, room, (room / side.w) * side.h);
      StudioZineDraw.side(ctx, this, side, canvas.width / side.w, { screen: true });
      figure.appendChild(canvas);
      figure.insertAdjacentHTML("beforeend", `<figcaption>${StudioUI.escape(side.label)}</figcaption>`);
      box.appendChild(figure);
    }
  },

  /* ---------- Files ---------- */

  async downloadPDF() {
    const p = this.project;
    const families = new Set(p.pages.filter((pg) => pg.text && pg.text.trim()).map((pg) => pg.font));
    if (p.numbers) families.add("Rubik");
    for (const family of families) await StudioFonts.ready(family);
    const sides = StudioZineLayout.sides(p);
    const pdf = StudioPDF.create({ title: p.title || "Zine" });
    for (let i = 0; i < sides.length; i++) {
      const side = sides[i];
      if (sides.length > 1) StudioUI.say(this.els.status, `Making page ${i + 1} of ${sides.length}…`);
      await StudioUI.nextFrame();
      const inches = (side.w / 72) * (side.h / 72);
      const dpi = Math.min(p.quality, Math.floor(Math.sqrt(StudioCanvas.MAX_PIXELS / inches)));
      const canvas = StudioCanvas.make((side.w / 72) * dpi, (side.h / 72) * dpi);
      StudioZineDraw.side(canvas.getContext("2d"), this, side, canvas.width / side.w, { guides: false });
      const marks = StudioPDF.marks(side.h);
      for (const g of side.guides) {
        if ((g.kind === "fold" && !p.folds) || (g.kind === "cut" && !p.cuts)) continue;
        marks.line(g.x1, g.y1, g.x2, g.y2, g.kind === "fold"
          ? { width: 0.6, dash: [0, 2.6], color: [0.5, 0.5, 0.5] }
          : { width: 0.6, dash: [4, 3], color: [0.15, 0.15, 0.15] });
      }
      await pdf.addPage({ width: side.w, height: side.h, images: [{ canvas, x: 0, y: 0, w: side.w, h: side.h, format: "jpeg", quality: 0.92 }], marks });
      canvas.width = 1;
      canvas.height = 1;
    }
    const blob = await pdf.blob();
    StudioDownload.save(blob, `${StudioFiles.baseName(p.title || "zine")}.pdf`);
    const how = StudioZineLayout.twoSided(p)
      ? `Print it on both sides, ${p.format === "quarter" ? "flip on long edge" : "flip on short edge"}, at 100%.`
      : "Print it on one side at 100%.";
    const blank = p.pages.map((pg, i) => i).filter((i) => !StudioZineDraw.hasContent(p.pages[i]));
    const note = blank.length ? ` ${this.blankSentence(blank)}` : "";
    StudioUI.say(this.els.status, `Your PDF is ready (${sides.length === 1 ? "1 page" : `${sides.length} pages`}). ${how}${note}`, "done");
  },

  dataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  },

  async saveFile() {
    const images = {};
    for (const id of this.usedImageIds()) {
      const item = this.images.get(id);
      if (item) images[id] = await this.dataURL(item.blob);
    }
    const data = { app: this.FILE_TAG, version: 1, saved: new Date().toISOString(), project: this.project, images };
    StudioDownload.text(JSON.stringify(data), `${StudioFiles.baseName(this.project.title || "zine")}.zine.json`, "application/json");
    StudioUI.say(this.els.status, "Project file saved. Open it here any time to keep working.", "done");
  },

  async openFile(file) {
    let data = null;
    try { data = JSON.parse(await file.text()); } catch (e) { data = null; }
    if (!data || data.app !== this.FILE_TAG || !data.project) throw new Error("That file isn't a Zine Maker project file.");
    if (this.hasAnyContent() && !window.confirm("Open this project? It replaces the zine you're working on now.")) return;
    StudioUI.say(this.els.status, "Opening your project…");
    const blobs = new Map();
    for (const [id, url] of Object.entries(data.images || {})) {
      if (typeof url !== "string" || !url.startsWith("data:image/")) continue;
      try { blobs.set(id, await (await fetch(url)).blob()); } catch (e) { /* that picture is left out */ }
    }
    await this.forget();
    this.project = this.clean(data.project);
    for (const [id, blob] of blobs) {
      try {
        await this.adopt(id, blob);
        await StudioStore.set(this.IMAGE + id, blob);
      } catch (e) { /* left out */ }
    }
    for (const page of this.project.pages) if (page.image && !this.images.has(page.image.id)) page.image = null;
    this.selected = 0;
    this.syncControls();
    this.changed();
    StudioUI.say(this.els.status, `Opened “${this.project.title || "your zine"}”.`, "done");
  },

  /* Remove the zine from memory and from the browser's storage. */
  async forget() {
    for (const [id, item] of this.images) {
      if (item.pic.image && item.pic.image.close) item.pic.image.close();
      await StudioStore.remove(this.IMAGE + id);
    }
    this.images.clear();
    await StudioStore.remove(this.STORE);
  },

  async startOver() {
    if (this.hasAnyContent() && !window.confirm("Start a new zine? This clears the one you're working on. Save a project file first if you want to keep it.")) return;
    await this.forget();
    this.project = this.fresh();
    this.selected = 0;
    this.syncControls();
    this.changed();
    StudioUI.say(this.els.status, "Starting fresh.");
  },
};
