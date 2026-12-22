/*
 * Handwritten Notes (divyaduraisamy.org/studio/notes/): cards and notes written in my handwriting
 * fonts, ready to print several to a sheet. Plain JavaScript, no libraries; builds on studio-core.js.
 *
 *   StudioNotes          the tool: controls, preview and downloads (started with StudioNotes.init("t-notes"))
 *   StudioNotesCards     card sizes for Letter and A4 sheets, and where copies go on a sheet
 *   StudioNotesText      measures words and wraps them into lines, giving each word its wobble
 *   StudioNotesDraw      draws one face of a card: the paper (lines, dots, grid) and the words, or a
 *                        postcard's back (address lines and a stamp box)
 *   StudioNotesRandom    seeded random numbers, so the preview and the downloads wobble the same way
 *
 * Every word is drawn with a single fillText call, so Divya's Handwriting can swap in its second
 * version of a letter (OpenType contextual alternates) and double letters never look the same.
 * Sizes are in points (72 per inch) until drawing, so the layout is the same at every resolution.
 * Cards start blank; a blank card still prints (lined or dotted cards are for writing by hand).
 * Page 2 of the PDF (a folded card's inside, a postcard's back) is printed on the back of page 1.
 *
 * Hooks: #t-notes and the t-notes-* ids in notes.html; #t-notes-fonts is filled from the page's font
 * list (StudioFonts.list({ site: false })), so a handwriting font added later shows up on its own.
 */

const StudioNotes = {
  DPI: 300,     // PDF pages and the PNG
  root: null,
  els: null,
  fonts: [],
  seed: 1,
  token: 0,
  pending: false,
  warning: "",

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced === "true") return;
    root.dataset.enhanced = "true";
    this.root = root;
    const $ = (sel) => root.querySelector(sel);
    this.els = {
      typeHint: $("#t-notes-type-hint"),
      backField: $("#t-notes-back-field"),
      back: $("#t-notes-back"),
      lineField: $("#t-notes-line-field"),
      lineColor: $("#t-notes-line-color"),
      fonts: $("#t-notes-fonts"),
      message: $("#t-notes-message"),
      messageLabel: $("#t-notes-message-label"),
      size: $("#t-notes-size"),
      sizeLabel: $("#t-notes-size-label"),
      inside: $("#t-notes-inside"),
      insideSize: $("#t-notes-inside-size"),
      spacing: $("#t-notes-spacing"),
      inkField: $("#t-notes-ink-field"),
      inkColor: $("#t-notes-ink-color"),
      wobble: $("#t-notes-wobble"),
      shuffle: $("#t-notes-shuffle"),
      paper: $("#t-notes-paper"),
      printHint: $("#t-notes-print-hint"),
      pdf: $("#t-notes-pdf"),
      png: $("#t-notes-png"),
      frame: $("#t-notes-frame"),
      front: $("#t-notes-front"),
      frontCaption: $("#t-notes-front-caption"),
      insideFigure: $("#t-notes-inside-figure"),
      insideCanvas: $("#t-notes-inside-canvas"),
      insideCaption: $("#t-notes-inside-caption"),
      sheet1: $("#t-notes-sheet-1"),
      sheet1Caption: $("#t-notes-sheet-1-caption"),
      sheet2: $("#t-notes-sheet-2"),
      sheet2Figure: $("#t-notes-sheet-2-figure"),
      sheet2Caption: $("#t-notes-sheet-2-caption"),
      status: $("#t-notes-status"),
    };
    StudioPaper.fillSelect(this.els.paper, ["letter", "a4"]);
    this.fillFonts();
    this.bindEvents();
    this.schedule();
  },

  /* One choice per handwriting font, each name written in its own font. */
  fillFonts() {
    this.fonts = StudioFonts.list({ site: false });
    const box = this.els.fonts;
    if (!this.fonts.length) {
      const note = document.createElement("p");
      note.className = "t-hint";
      note.textContent = "The handwriting fonts didn't load, so a plain font is used for now.";
      box.append(note);
      return;
    }
    this.fonts.forEach((font, i) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "t-notes-font";
      input.id = `t-notes-font-${i + 1}`;
      input.value = font.family;
      input.checked = i === 0;
      const span = document.createElement("span");
      span.textContent = font.label;
      span.style.fontFamily = `${JSON.stringify(font.family)}, "Rubik", sans-serif`;
      label.append(input, span);
      box.append(label);
    });
    Promise.all(this.fonts.map((f) => StudioFonts.ready(f.family))).then(() => {
      StudioNotesText.forget();
      this.schedule();
    });
  },

  bindEvents() {
    this.root.addEventListener("input", () => this.schedule());
    this.root.addEventListener("change", () => this.schedule());
    const show = (input, format) => StudioUI.range(input, this.root.querySelector(`output[for="${input.id}"]`), format);
    show(this.els.size, (v) => `${v} pt`);
    show(this.els.insideSize, (v) => `${v} pt`);
    show(this.els.spacing, (v) => String(Math.round(v * 100) / 100));
    show(this.els.wobble, (v) => `${v}%`);
    this.els.shuffle.addEventListener("click", () => {
      this.seed = Math.floor(Math.random() * 2147483646) + 1;
      this.schedule();
      this.say("Shuffled the wobble.");
    });
    this.els.pdf.addEventListener("click", () => this.downloadPdf());
    this.els.png.addEventListener("click", () => this.downloadPng());
    if ("ResizeObserver" in window) {
      let width = 0;
      const resized = StudioUI.debounce(() => {
        const w = this.els.frame.clientWidth;
        if (w !== width) {
          width = w;
          this.schedule();
        }
      }, 100);
      new ResizeObserver(resized).observe(this.els.frame);
    }
  },

  pick(name, fallback = "") {
    const el = this.root.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : fallback;
  },

  read() {
    const ink = this.pick("t-notes-ink", "#1f1f1f");
    return {
      type: this.pick("t-notes-type", "folded"),
      style: this.pick("t-notes-style", "plain"),
      lineColor: this.els.lineColor.value,
      family: this.pick("t-notes-font", this.fonts[0] ? this.fonts[0].family : "Rubik"),
      message: this.els.message.value,
      size: Number(this.els.size.value),
      inside: this.els.inside.value,
      insideSize: Number(this.els.insideSize.value),
      spacing: Number(this.els.spacing.value),
      align: this.pick("t-notes-align", "center"),
      ink: ink === "custom" ? this.els.inkColor.value : ink,
      wobble: Number(this.els.wobble.value) / 100,
      paper: this.els.paper.value === "a4" ? "a4" : "letter",
      back: this.els.back.checked,
      seed: this.seed,
    };
  },

  /* Show the controls that apply to this card. */
  sync(s) {
    const folded = s.type === "folded";
    const type = StudioNotesCards.types[s.type] || StudioNotesCards.types.postcard;
    this.root.querySelectorAll("[data-folded]").forEach((el) => { el.hidden = !folded; });
    this.els.messageLabel.textContent = folded ? "Front message" : "Message";
    this.els.sizeLabel.textContent = folded ? "Front size" : "Size";
    this.els.lineField.hidden = s.style === "plain";
    this.els.inkField.hidden = this.pick("t-notes-ink") !== "custom";
    this.els.typeHint.textContent = type.text[s.paper];
    this.els.backField.hidden = s.type !== "postcard";
    this.els.frontCaption.textContent = folded || this.wantsBack(s) ? "Front" : type.title;
  },

  wantsBack(s) {
    return s.type === "postcard" && s.back;
  },

  /* The handwriting font, and the plain font for the labels on a postcard's back. */
  async fontsFor(s) {
    await StudioFonts.ready(s.family);
    if (this.wantsBack(s)) await StudioFonts.ready("Rubik");
  },

  /* Redraw on the next frame (many quick changes, one redraw). */
  schedule() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.update().catch((e) => {
        console.error(e);
        this.say("Something went wrong with the preview. Please try again.", "error");
      });
    });
  },

  async update() {
    const s = this.read();
    this.sync(s);
    const token = ++this.token;
    await this.fontsFor(s);
    if (token !== this.token) return;
    const F = this.faces(s);
    this.renderPreview(s, F);
    const L = this.renderSheets(F, s);
    this.els.printHint.textContent = this.printHint(F, L);
    this.check(F);
  },

  /*
   * The faces of the card, each with its words laid out (points), and F.reverse: what page 2 prints
   * on the back of the sheet ("inside" for folded cards, "back" for postcards, or null).
   */
  faces(s) {
    const card = StudioNotesCards.size(s.type, s.paper);
    const pad = StudioNotesCards.pad(card);
    const box = { x: pad, y: pad, w: card.w - 2 * pad, h: card.h - 2 * pad };
    const face = (text, size, salt) => {
      const layout = StudioNotesText.layout(text, {
        family: s.family, size, spacing: s.spacing, align: s.align, box, seed: (s.seed + salt) | 0, wobble: s.wobble,
      });
      return {
        w: card.w, h: card.h, style: s.style, lineColor: s.lineColor, ink: s.ink, family: s.family,
        pitch: layout.pitch, first: layout.first, gridX: box.x, layout, text,
      };
    };
    const F = { card, family: s.family, front: face(s.message, s.size, 0), reverse: null };
    if (card.folded) {
      F.inside = face(s.inside, s.insideSize, 7919);
      F.insideLeft = { ...F.inside, layout: null }; // the same paper as the inside, no words
      F.cover = { w: card.w, h: card.h, style: "plain", layout: null }; // the outside back stays blank
      F.hasInside = s.inside.trim().length > 0;
      // The inside prints when it has words, or lines, dots or a grid to write on by hand.
      if (F.hasInside || s.style !== "plain") F.reverse = "inside";
    } else if (this.wantsBack(s)) {
      F.address = { w: card.w, h: card.h, postcardBack: true, layout: null };
      F.reverse = "back";
    }
    return F;
  },

  /* ---------- Preview ---------- */

  renderPreview(s, F) {
    const frame = this.els.frame;
    const css = getComputedStyle(frame);
    const avail = Math.max(160, frame.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 4);
    const folded = F.card.folded;
    const second = folded ? F.inside : F.address; // the inside, or a postcard's back
    const gap = 20;
    const each = second && avail >= 2 * 150 + gap ? (avail - gap) / 2 : avail; // side by side when they fit
    const scale = Math.min(each / F.card.w, 520 / F.card.h, 1.5);
    this.paint(this.els.front, F.front, scale);
    this.els.front.setAttribute("aria-label", this.describe(second ? "the front" : "the card", F.front.text, s.family));
    this.els.insideFigure.hidden = !second;
    if (second) {
      this.paint(this.els.insideCanvas, second, scale);
      this.els.insideCaption.textContent = folded ? "Inside" : "Back";
      this.els.insideCanvas.setAttribute("aria-label", folded
        ? this.describe("the inside", F.inside.text, s.family)
        : "Preview of the back: a line down the middle, a From line, 4 address lines and a stamp box.");
    }
  },

  paint(canvas, face, scale) {
    const k = scale * Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(face.w * k));
    const h = Math.max(1, Math.round(face.h * k));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${Math.round(face.w * scale)}px`;
    StudioNotesDraw.face(canvas.getContext("2d"), face, k);
  },

  describe(where, text, family) {
    const font = (this.fonts.find((f) => f.family === family) || { label: family }).label;
    const words = String(text).trim().replace(/\s+/g, " ");
    if (!words) return `Preview of ${where}: no words yet.`;
    return `Preview of ${where}, written in ${font}: “${words.length > 140 ? `${words.slice(0, 140)}…` : words}”`;
  },

  /* The small view of the printed sheet, and of page 2 (printed on its back) when there is one. */
  renderSheets(F, s) {
    const L = StudioNotesCards.sheet(F.card, s.paper);
    const row = this.els.sheet1.closest(".t-notes__sheet-row");
    const cssW = Math.min(170, Math.max(110, ((row && row.clientWidth) || 360) / 2 - 12));
    const scale = cssW / L.page.w;
    this.paintSheet(this.els.sheet1, F, L, "outside", scale);
    this.els.sheet2Figure.hidden = !F.reverse;
    if (F.reverse) this.paintSheet(this.els.sheet2, F, L, F.reverse, scale);
    const postcards = F.reverse === "back";
    this.els.sheet1Caption.textContent = !F.reverse ? "Page 1" : postcards ? "Page 1: the fronts" : "Page 1: the outside";
    this.els.sheet2Caption.textContent = postcards ? "Page 2: the backs" : "Page 2: the inside";
    const names = StudioNotesCards.types[s.type].names;
    this.els.sheet1.setAttribute("aria-label", `The printed sheet: ${L.count} ${L.count === 1 ? names[0] : names[1]}, with cut lines.`);
    this.els.sheet2.setAttribute("aria-label", postcards
      ? "Page 2, the backs of the postcards, with address lines."
      : "Page 2, the inside of the cards.");
    return L;
  },

  paintSheet(canvas, F, L, side, scale) {
    const k = scale * Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(L.page.w * k);
    canvas.height = Math.round(L.page.h * k);
    canvas.style.width = `${Math.round(L.page.w * scale)}px`;
    const ctx = canvas.getContext("2d");
    this.drawSheet(ctx, F, L, side, k);
    if (side === "outside") this.drawGuides(ctx, F, L, k);
  },

  /*
   * Every copy on one side of the sheet: "outside" (page 1), or "inside" / "back" (page 2, printed on
   * the back of page 1). Flipping the sheet on its long edge swaps left and right, so page 2 mirrors
   * where each copy sits. A copy turned sideways turns a quarter clockwise on page 1 and a quarter the
   * other way on page 2, so its back reads upright when the card is turned over from left to right.
   */
  drawSheet(ctx, F, L, side, k) {
    const reverse = side !== "outside";
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    L.slots.forEach((slot) => {
      const x = reverse ? L.page.w - slot.x - slot.w : slot.x;
      ctx.save();
      ctx.translate(x * k, slot.y * k);
      if (slot.turned && reverse) {
        ctx.translate(0, slot.h * k);
        ctx.rotate(-Math.PI / 2);
      } else if (slot.turned) {
        ctx.translate(slot.w * k, 0);
        ctx.rotate(Math.PI / 2);
      }
      this.drawFlat(ctx, F, side, k);
      ctx.restore();
    });
    ctx.restore();
  },

  /*
   * One copy, flat. A folded card's outside has the back cover on the left and the front on the
   * right; its inside has a blank page on the left and the message on the right, which lands behind
   * the back cover, so it reads on the right when the card opens. A postcard's back has the address.
   */
  drawFlat(ctx, F, side, k) {
    if (!F.card.folded) {
      StudioNotesDraw.face(ctx, side === "back" ? F.address : F.front, k);
      return;
    }
    StudioNotesDraw.face(ctx, side === "inside" ? F.insideLeft : F.cover, k);
    ctx.save();
    ctx.translate(F.card.w * k, 0);
    StudioNotesDraw.face(ctx, side === "inside" ? F.inside : F.front, k);
    ctx.restore();
  },

  /* Cut and fold lines on the small sheet view (the PDF gets them as lines, see marks). */
  drawGuides(ctx, F, L, k) {
    ctx.save();
    ctx.strokeStyle = "#8a8a8a";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    L.cutsX.forEach((x) => { ctx.moveTo(x * k, 0); ctx.lineTo(x * k, L.page.h * k); });
    L.cutsY.forEach((y) => { ctx.moveTo(0, y * k); ctx.lineTo(L.page.w * k, y * k); });
    ctx.stroke();
    if (F.card.folded) {
      ctx.setLineDash([1.5, 3]);
      ctx.beginPath();
      StudioNotesCards.folds(L).forEach(([x1, y1, x2, y2]) => { ctx.moveTo(x1 * k, y1 * k); ctx.lineTo(x2 * k, y2 * k); });
      ctx.stroke();
    }
    ctx.restore();
  },

  /* The same lines for the PDF: dashed to cut, dotted to fold (page 1 only). */
  marks(F, L) {
    const m = StudioPDF.marks(L.page.h);
    const cut = { width: 0.5, dash: [4, 3], color: [0.55, 0.55, 0.55] };
    L.cutsX.forEach((x) => m.line(x, 0, x, L.page.h, cut));
    L.cutsY.forEach((y) => m.line(0, y, L.page.w, y, cut));
    if (F.card.folded) {
      const fold = { width: 0.8, dash: [0.6, 2.6], color: [0.55, 0.55, 0.55] };
      StudioNotesCards.folds(L).forEach(([x1, y1, x2, y2]) => m.line(x1, y1, x2, y2, fold));
    }
    return m;
  },

  printHint(F, L) {
    const names = StudioNotesCards.types[F.card.type].names;
    let text = `${L.count} ${L.count === 1 ? names[0] : names[1]} on each sheet. Cut on the dashed lines`;
    text += F.card.folded ? " and fold on the dotted line." : ".";
    if (F.reverse === "inside") text += " The inside prints on page 2: print double sided and choose “flip on long edge”.";
    else if (F.reverse === "back") text += " The backs print on page 2: print double sided and choose “flip on long edge”.";
    else if (F.card.folded) text += " Add an inside message, or choose lined, dot grid or grid paper, to print the inside too.";
    return text;
  },

  /* Say so when the words don't fit (once, not on every key press). */
  check(F) {
    const front = F.front.layout.overflow;
    const inside = F.card.folded && F.inside.layout.overflow;
    let msg = "";
    if (front && inside) msg = "The front and inside messages don't fit. Try a smaller size or fewer words.";
    else if (inside) msg = "The inside message doesn't fit. Try a smaller size or fewer words.";
    else if (front) msg = `The ${F.card.folded ? "front " : ""}message doesn't fit on the card. Try a smaller size or fewer words.`;
    if (msg !== this.warning) {
      this.warning = msg;
      if (msg) this.say(msg, "error");
      else if (this.els.status.dataset.kind === "error") this.say("");
    }
  },

  /* ---------- Downloads ---------- */

  async downloadPdf() {
    await StudioUI.busy(this.els.pdf, this.els.status, async () => {
      const s = this.read();
      await this.fontsFor(s);
      const F = this.faces(s);
      const L = StudioNotesCards.sheet(F.card, s.paper);
      const k = this.DPI / 72;
      const pdf = StudioPDF.create({ title: "Handwritten notes" });
      const sides = F.reverse ? ["outside", F.reverse] : ["outside"];
      for (const side of sides) {
        const canvas = StudioCanvas.make(L.page.w * k, L.page.h * k);
        this.drawSheet(canvas.getContext("2d"), F, L, side, k);
        await pdf.addPage({
          width: L.page.w,
          height: L.page.h,
          images: [{ canvas, x: 0, y: 0, w: L.page.w, h: L.page.h, format: "lossless" }],
          marks: side === "outside" ? this.marks(F, L) : null,
        });
        canvas.width = 1;
        canvas.height = 1;
      }
      StudioDownload.save(await pdf.blob(), `${this.fileName(s)}.pdf`);
      this.warning = "";
      const twoSided = "Downloaded the PDF. Print it at 100% (actual size), double sided, and choose “flip on long edge”";
      this.say(F.reverse === "inside"
        ? `${twoSided} so each inside lands behind its card. Then cut on the dashed lines and fold on the dotted line.`
        : F.reverse === "back"
          ? `${twoSided} so each back lands behind its postcard. Then cut on the dashed lines.`
          : `Downloaded the PDF. Print it at 100% (actual size), then cut on the dashed lines${F.card.folded ? " and fold on the dotted line" : ""}.`, "done");
    }, "Making the PDF…");
  },

  async downloadPng() {
    await StudioUI.busy(this.els.png, this.els.status, async () => {
      const s = this.read();
      await this.fontsFor(s);
      const F = this.faces(s);
      const k = this.DPI / 72;
      // A folded card shows its inside next to the front, a postcard its back (when they print).
      const second = F.reverse === "inside" ? F.inside : F.reverse === "back" ? F.address : null;
      const gap = second ? 18 : 0;
      const canvas = StudioCanvas.make((second ? 2 * F.card.w + gap : F.card.w) * k, F.card.h * k);
      const ctx = canvas.getContext("2d");
      StudioNotesDraw.face(ctx, F.front, k);
      if (second) {
        ctx.save();
        ctx.translate((F.card.w + gap) * k, 0);
        StudioNotesDraw.face(ctx, second, k);
        ctx.restore();
      }
      StudioDownload.save(await StudioCanvas.toBlob(canvas, "image/png"), `${this.fileName(s, true)}.png`);
      this.warning = "";
      this.say(second
        ? `Downloaded a PNG of the card: the front and the ${F.reverse === "back" ? "back" : "inside"}, side by side.`
        : "Downloaded a PNG of one card.", "done");
    }, "Making the PNG…");
  },

  /* "thank-you-for-all-postcards", or just "postcards" while the card has no words. */
  fileName(s, one = false) {
    const kind = StudioNotesCards.types[s.type].names[one ? 0 : 1].replace(/ /g, "-");
    const start = s.message.trim().split(/\s+/).slice(0, 4).join(" ").toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return start ? `${start}-${kind}` : kind;
  },

  say(text, kind = "") {
    StudioUI.say(this.els.status, text, kind);
  },
};

/* Card sizes (points) and how copies fill a sheet. A4 sheets get the matching A sizes where the inch sizes wouldn't fit well. */
const StudioNotesCards = {
  MM: 72 / 25.4,
  EDGE: 9, // cut lines closer than this to the paper's edge are left out (the edge is the cut)
  types: {
    folded: {
      title: "Folded card", names: ["folded card", "folded cards"], folded: true,
      letter: [306, 396], a4: [105, 148, "mm"],
      text: { letter: "4.25 × 5.5 in when folded (8.5 × 5.5 in open).", a4: "A6 when folded (105 × 148 mm), A5 open." },
    },
    postcard: {
      title: "Postcard", names: ["postcard", "postcards"],
      letter: [432, 288], a4: [148, 105, "mm"],
      text: { letter: "6 × 4 in.", a4: "A6 (148 × 105 mm)." },
    },
    notecard: {
      title: "Notecard", names: ["notecard", "notecards"],
      letter: [360, 216], a4: [360, 216],
      text: { letter: "5 × 3 in.", a4: "5 × 3 in (127 × 76 mm)." },
    },
    half: {
      title: "Half sheet", names: ["half sheet", "half sheets"],
      letter: [396, 612], a4: [148, 210, "mm"],
      text: { letter: "5.5 × 8.5 in, half a Letter sheet.", a4: "A5 (148 × 210 mm), half an A4 sheet." },
    },
  },

  /* A card's front in points, and its flat size on the sheet (a folded card opens to twice as wide). */
  size(type, paper) {
    const t = this.types[type] ? type : "postcard";
    const [a, b, unit] = this.types[t][paper === "a4" ? "a4" : "letter"];
    const f = unit === "mm" ? this.MM : 1;
    const w = a * f;
    const h = b * f;
    const folded = !!this.types[t].folded;
    return { type: t, w, h, flatW: folded ? 2 * w : w, flatH: h, folded };
  },

  /* Space between the card's edge and the words. */
  pad(card) {
    return Math.max(21.6, 0.085 * Math.min(card.w, card.h));
  },

  /*
   * As many copies as fit, in a grid in the middle of the sheet, turned sideways when more fit that
   * way (folded cards stay upright, so the inside lines up when printed double sided).
   * Returns { page, slots: [{ x, y, w, h, turned }], cutsX, cutsY, count } in points.
   */
  sheet(card, paper) {
    const page = StudioPaper.size(paper);
    const fit = (w, h) => ({ cols: Math.floor((page.w + 0.5) / w), rows: Math.floor((page.h + 0.5) / h) });
    const upright = fit(card.flatW, card.flatH);
    const sideways = card.folded ? { cols: 0, rows: 0 } : fit(card.flatH, card.flatW);
    const turned = sideways.cols * sideways.rows > upright.cols * upright.rows;
    const cols = Math.max(1, turned ? sideways.cols : upright.cols);
    const rows = Math.max(1, turned ? sideways.rows : upright.rows);
    const sw = turned ? card.flatH : card.flatW;
    const sh = turned ? card.flatW : card.flatH;
    const gx = (page.w - cols * sw) / 2;
    const gy = (page.h - rows * sh) / 2;
    const slots = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) slots.push({ x: gx + c * sw, y: gy + r * sh, w: sw, h: sh, turned });
    }
    const cutsX = [];
    const cutsY = [];
    for (let c = 0; c <= cols; c++) {
      const x = gx + c * sw;
      if (x > this.EDGE && x < page.w - this.EDGE) cutsX.push(x);
    }
    for (let r = 0; r <= rows; r++) {
      const y = gy + r * sh;
      if (y > this.EDGE && y < page.h - this.EDGE) cutsY.push(y);
    }
    return { page, slots, cutsX, cutsY, count: slots.length, turned };
  },

  /* The fold line of each folded card: down the middle of the open card. [x1, y1, x2, y2] in points. */
  folds(L) {
    return L.slots.map((s) => (s.turned
      ? [s.x, s.y + s.h / 2, s.x + s.w, s.y + s.h / 2]
      : [s.x + s.w / 2, s.y, s.x + s.w / 2, s.y + s.h]));
  },
};

/* Measuring and wrapping words. */
const StudioNotesText = {
  cache: new Map(),
  metricsCache: new Map(),
  ctx: null,

  context() {
    if (!this.ctx) this.ctx = StudioCanvas.make(8, 8).getContext("2d");
    return this.ctx;
  },

  /* Forget measurements (after a font finishes loading). */
  forget() {
    this.cache.clear();
    this.metricsCache.clear();
  },

  /* A word's width at 100px, in pixels. The whole word is measured at once, like it's drawn. */
  width(family, word) {
    const key = `${family}\u0000${word}`;
    let w = this.cache.get(key);
    if (w === undefined) {
      const ctx = this.context();
      ctx.font = StudioFonts.css(family, 100);
      w = ctx.measureText(word).width;
      if (this.cache.size > 4000) this.cache.clear();
      this.cache.set(key, w);
    }
    return w;
  },

  /* How far the letters reach above and below the line, as a share of the size. */
  metrics(family) {
    let m = this.metricsCache.get(family);
    if (!m) {
      const ctx = this.context();
      ctx.font = StudioFonts.css(family, 100);
      const t = ctx.measureText("Hdlbkgjpqy");
      const asc = (t.actualBoundingBoxAscent || 72) / 100;
      const desc = (t.actualBoundingBoxDescent || 22) / 100;
      m = { asc: Math.min(1.2, Math.max(0.5, asc)), desc: Math.min(0.6, Math.max(0.1, desc)) };
      this.metricsCache.set(family, m);
    }
    return m;
  },

  /*
   * Wrap a message into lines inside box (points). Each word gets its wobble from the seed and its
   * place in the message, so editing the end leaves the start alone.
   * Returns { lines: [{ baseline, words: [{ text, x, w, size, rot, dy }] }], pitch, first, overflow }.
   * Left aligned words start at the top; centered words sit in the middle of the card.
   */
  layout(text, { family, size, spacing, align, box, seed, wobble }) {
    const pitch = size * spacing;
    const m = this.metrics(family);
    const space = Math.max((this.width(family, " ") / 100) * size, size * 0.22);
    const wob = (k, i) => StudioNotesRandom.signed(seed, i, k) * wobble;
    const rows = [];
    let index = 0;
    let tooWide = false;
    String(text).replace(/\r/g, "").split("\n").forEach((para) => {
      let line = [];
      let x = 0;
      para.split(/[ \t]+/).filter(Boolean).forEach((word) => {
        const i = index++;
        const scale = 1 + wob(0, i) * 0.07;
        const w = (this.width(family, word) / 100) * size * scale;
        const gap = space * (1 + wob(3, i) * 0.25);
        if (line.length && x + gap + w > box.w) {
          rows.push(line);
          line = [];
          x = 0;
        }
        const at = line.length ? x + gap : 0;
        line.push({ text: word, x: at, w, size: size * scale, rot: (wob(1, i) * 4.5 * Math.PI) / 180, dy: wob(2, i) * 0.07 * size });
        x = at + w;
        if (w > box.w + 0.5) tooWide = true;
      });
      rows.push(line);
    });
    const n = rows.length;
    const blockH = (n - 1) * pitch + (m.asc + m.desc) * size;
    const top = box.y + m.asc * size;
    const first = align === "center" ? Math.max(top, box.y + (box.h - blockH) / 2 + m.asc * size) : top;
    const lines = rows.map((words, li) => {
      const width = words.length ? words[words.length - 1].x + words[words.length - 1].w : 0;
      const shift = align === "center" ? (box.w - width) / 2 : 0;
      const slope = Math.tan((wob(4, 100000 + li) * 0.9 * Math.PI) / 180);
      return {
        baseline: first + li * pitch,
        words: words.map((wd) => ({ ...wd, x: box.x + shift + wd.x, dy: wd.dy + slope * (wd.x + wd.w / 2 - width / 2) })),
      };
    });
    const overflow = tooWide || first + (n - 1) * pitch + m.desc * size > box.y + box.h + 0.5;
    return { lines, pitch, first, overflow };
  },
};

/* Drawing a face of a card at the context's current origin, k pixels per point. */
const StudioNotesDraw = {
  INSET: 14.4, // lines, dots and grids stop 0.2 in from the card's edge (printers can't reach the edge)

  GRAY: "#a6a6a6",       // the postcard back's lines, light like the cut lines
  LABEL: "#9a9a9a",
  FAINT: "#c4c4c4",
  LABEL_FONT: "Rubik, Helvetica, Arial, sans-serif",

  /* face: { w, h, style, lineColor, pitch, first, gridX, layout, ink, family }, or { w, h, postcardBack: true } */
  face(ctx, face, k) {
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, face.w * k, face.h * k);
    ctx.beginPath();
    ctx.rect(0, 0, face.w * k, face.h * k);
    ctx.clip();
    if (face.postcardBack) this.postcardBack(ctx, face, k);
    if (face.style && face.style !== "plain") this.paper(ctx, face, k);
    if (face.layout) this.words(ctx, face, k);
    ctx.restore();
  },

  /*
   * A postcard's back, in light gray: a line down the middle, a "From" line at the top of the left
   * half, a stamp box (0.85 × 1 in) in the top right corner and 4 address lines under it.
   */
  postcardBack(ctx, { w, h }, k) {
    const m = StudioNotesCards.pad({ w, h });
    const mid = w / 2;
    const stamp = { w: 61.2, h: 72 };
    const P = (v) => v * k;
    ctx.save();
    ctx.strokeStyle = this.GRAY;
    ctx.lineWidth = Math.max(1, 0.6 * k);
    ctx.font = `${P(8.5)}px ${this.LABEL_FONT}`;
    const from = "From";
    const fromY = m + 9;
    const fromW = ctx.measureText(from).width / k;
    ctx.beginPath();
    ctx.moveTo(P(mid), P(m));
    ctx.lineTo(P(mid), P(h - m));
    ctx.moveTo(P(m + fromW + 5), P(fromY));
    ctx.lineTo(P(mid - 16), P(fromY));
    ctx.rect(P(w - m - stamp.w), P(m), P(stamp.w), P(stamp.h));
    const bottom = h - m - 4;
    const step = Math.min(32, (bottom - (m + stamp.h + 22)) / 3);
    for (let i = 0; i < 4; i++) {
      const y = bottom - (3 - i) * step;
      ctx.moveTo(P(mid + 16), P(y));
      ctx.lineTo(P(w - m), P(y));
    }
    ctx.stroke();
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = this.LABEL;
    ctx.fillText(from, P(m), P(fromY));
    ctx.fillStyle = this.FAINT;
    ctx.textAlign = "center";
    ctx.font = `${P(7.5)}px ${this.LABEL_FONT}`;
    ctx.fillText("stamp", P(w - m - stamp.w / 2), P(m + stamp.h / 2 + 2.6));
    ctx.restore();
  },

  /* Lined, dot grid or grid paper. Rows sit on the words' baselines, one line spacing apart. */
  paper(ctx, { w, h, style, lineColor, pitch, first, gridX }, k) {
    const x0 = this.INSET;
    const x1 = w - this.INSET;
    const y0 = this.INSET;
    const y1 = h - this.INSET;
    if (!(pitch > 2) || x1 <= x0 || y1 <= y0) return;
    const rows = [];
    for (let y = first - Math.floor((first - y0) / pitch) * pitch; y <= y1 + 0.01; y += pitch) rows.push(y);
    const cols = [];
    for (let x = gridX - Math.floor((gridX - x0) / pitch) * pitch; x <= x1 + 0.01; x += pitch) cols.push(x);
    ctx.save();
    ctx.strokeStyle = lineColor;
    ctx.fillStyle = lineColor;
    if (style === "lined") {
      ctx.lineWidth = Math.max(1, 0.6 * k);
      ctx.beginPath();
      rows.forEach((y) => {
        ctx.moveTo(x0 * k, y * k);
        ctx.lineTo(x1 * k, y * k);
      });
      ctx.stroke();
    } else if (style === "grid" && rows.length && cols.length) {
      ctx.lineWidth = Math.max(1, 0.45 * k);
      const top = rows[0];
      const bottom = rows[rows.length - 1];
      const left = cols[0];
      const right = cols[cols.length - 1];
      ctx.beginPath();
      rows.forEach((y) => {
        ctx.moveTo(left * k, y * k);
        ctx.lineTo(right * k, y * k);
      });
      cols.forEach((x) => {
        ctx.moveTo(x * k, top * k);
        ctx.lineTo(x * k, bottom * k);
      });
      ctx.stroke();
    } else if (style === "dots") {
      const r = Math.max(0.8, 0.55 * k);
      ctx.beginPath();
      rows.forEach((y) => cols.forEach((x) => {
        ctx.moveTo(x * k + r, y * k);
        ctx.arc(x * k, y * k, r, 0, Math.PI * 2);
      }));
      ctx.fill();
    }
    ctx.restore();
  },

  /* Each word with one fillText call, turned and moved by its wobble. */
  words(ctx, { layout, ink, family }, k) {
    ctx.fillStyle = ink;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    layout.lines.forEach((line) => line.words.forEach((wd) => {
      ctx.save();
      ctx.translate((wd.x + wd.w / 2) * k, (line.baseline + wd.dy) * k);
      if (wd.rot) ctx.rotate(wd.rot);
      ctx.font = StudioFonts.css(family, wd.size * k);
      ctx.fillText(wd.text, (-wd.w / 2) * k, 0);
      ctx.restore();
    }));
  },
};

/* Random numbers that depend only on a seed, a word's place and what they're for. */
const StudioNotesRandom = {
  /* A number from −1 to 1. */
  signed(seed, i, k) {
    let h = (Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca77)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    h = (h ^ (h >>> 16)) >>> 0;
    return (h / 4294967295) * 2 - 1;
  },
};
