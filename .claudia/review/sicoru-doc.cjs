// Sicoru document house style: helpers for docx-js. Copy verbatim; do not restyle.
const fs = require("fs");
const d = require("docx");
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun, Header, Footer,
  AlignmentType, BorderStyle, WidthType, ShadingType, LevelFormat, PageNumber, TabStopType,
  TableLayoutType, VerticalAlign } = d;

const C = { navy: "000654", cyan: "00A7DE", mid: "0060A3", ink: "1E2433", grey: "5B6475",
  line: "D5DEEA", band: "F2F7FC", callout: "EAF6FC", white: "FFFFFF", amber: "B26B00", red: "B3261E", green: "1E7B4A" };
const F = { head: "Montserrat", body: "Inter" };
const PAGE_W = 11906, MARGIN = 1134, CONTENT_W = PAGE_W - 2 * MARGIN; // A4, 2 cm margins

const run = (text, o = {}) => new TextRun({ text, font: F.body, size: 21, color: C.ink, ...o });
// Inline markup: **bold** segments
const rich = (s, o = {}) => s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(p =>
  p.startsWith("**") ? run(p.slice(2, -2), { bold: true, color: C.navy, ...o }) : run(p, o));

const P = (s, o = {}) => new Paragraph({ children: typeof s === "string" ? rich(s) : s,
  spacing: { after: 120, line: 276, lineRule: "auto" }, ...o });
const H1 = t => new Paragraph({ keepNext: true, spacing: { before: 360, after: 160 },
  border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: C.cyan, space: 4 } },
  children: [new TextRun({ text: t, font: F.head, bold: true, size: 32, color: C.navy })] });
const H2 = t => new Paragraph({ keepNext: true, spacing: { before: 240, after: 100 },
  children: [new TextRun({ text: t, font: F.head, bold: true, size: 25, color: C.mid })] });
const H3 = t => new Paragraph({ keepNext: true, spacing: { before: 180, after: 80 },
  children: [new TextRun({ text: t, font: F.body, bold: true, size: 22, color: C.navy })] });
const bullet = (s, level = 0) => new Paragraph({ numbering: { reference: "bullets", level },
  spacing: { after: 60, line: 264, lineRule: "auto" }, children: rich(s) });
const numbered = (s, ref = "numbers") => new Paragraph({ numbering: { reference: ref, level: 0 },
  spacing: { after: 80, line: 264, lineRule: "auto" }, children: rich(s) });

const cellBorders = { top: { style: BorderStyle.SINGLE, size: 4, color: C.line },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: C.line },
  left: { style: BorderStyle.SINGLE, size: 4, color: C.line },
  right: { style: BorderStyle.SINGLE, size: 4, color: C.line } };

// table(headers, rows, widthsInPercentOfContent) - rows are arrays of strings (may contain **bold**)
function table(headers, rows, pct) {
  const widths = pct.map(p => Math.round(CONTENT_W * p / 100));
  widths[widths.length - 1] += CONTENT_W - widths.reduce((a, b) => a + b, 0);
  const mk = (txt, i, head, band) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA }, borders: cellBorders,
    shading: { type: ShadingType.CLEAR, color: "auto", fill: head ? C.navy : band ? C.band : C.white },
    margins: { top: 80, bottom: 80, left: 110, right: 110 }, verticalAlign: VerticalAlign.TOP,
    children: [new Paragraph({ spacing: { after: 0, line: 252, lineRule: "auto" }, children: head
      ? [new TextRun({ text: txt, font: F.body, bold: true, size: 18, color: C.white })]
      : rich(txt, { size: 18 }) })] });
  return new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: widths,
    layout: TableLayoutType.FIXED,
    rows: [new TableRow({ tableHeader: true, children: headers.map((h, i) => mk(h, i, true)) }),
      ...rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => mk(c, i, false, ri % 2 === 1)) }))] });
}

// callout(label, text): light-cyan box, cyan left bar
function callout(label, text) {
  return new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: [CONTENT_W],
    rows: [new TableRow({ children: [new TableCell({ width: { size: CONTENT_W, type: WidthType.DXA },
      shading: { type: ShadingType.CLEAR, color: "auto", fill: C.callout },
      borders: { left: { style: BorderStyle.SINGLE, size: 36, color: C.cyan },
        top: { style: BorderStyle.NONE, size: 0, color: C.white }, bottom: { style: BorderStyle.NONE, size: 0, color: C.white },
        right: { style: BorderStyle.NONE, size: 0, color: C.white } },
      margins: { top: 120, bottom: 120, left: 200, right: 200 },
      children: [new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: label.toUpperCase(),
        font: F.head, bold: true, size: 16, color: C.mid, characterSpacing: 20 })] }),
        new Paragraph({ spacing: { after: 0, line: 264, lineRule: "auto" }, children: rich(text) })] })] })] });
}
const gap = () => new Paragraph({ spacing: { after: 60 }, children: [] });

// Title block at the top of page 1 (no separate cover page, no page breaks)
function titleBlock({ kicker, title, subtitle, meta }) {
  const out = [];
  out.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: kicker.toUpperCase(),
    font: F.head, bold: true, size: 17, color: C.cyan, characterSpacing: 40 })] }));
  out.push(new Paragraph({ spacing: { after: 100 }, children: [new TextRun({ text: title,
    font: F.head, bold: true, size: 48, color: C.navy })] }));
  if (subtitle) out.push(new Paragraph({ spacing: { after: 120 }, children: [run(subtitle, { size: 24, color: C.grey })] }));
  out.push(new Paragraph({ spacing: { after: 360 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: C.line, space: 8 } },
    children: [run(meta, { size: 18, color: C.grey })] }));
  return out;
}

function build({ shortTitle, logoPath, classification = "Confidential", children, out }) {
  // Logo sits top right in the header on every page. Auto line spacing only: an exact line height clips it.
  const logo = logoPath && fs.existsSync(logoPath)
    ? [new TextRun({ text: "\t" }), new ImageRun({ type: "png", data: fs.readFileSync(logoPath), transformation: { width: 96, height: 45 } })] : [];
  const doc = new Document({
    creator: "Sicoru", title: shortTitle,
    styles: { default: { document: { run: { font: F.body, size: 21, color: C.ink } } },
      paragraphStyles: [{ id: "SicoruFooter", name: "Sicoru Footer", run: { font: F.body, size: 15, color: C.grey } }] },
    numbering: { config: [
      { reference: "bullets", levels: [
        { level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 360, hanging: 260 } }, run: { color: C.cyan } } },
        { level: 1, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 720, hanging: 260 } }, run: { color: C.mid } } }] },
      { reference: "numbers", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.",
          alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 300 } },
          run: { bold: true, color: C.navy } } }] }] },
    sections: [{
      properties: { page: { size: { width: PAGE_W, height: 16838 },
        margin: { top: 1531, bottom: MARGIN, left: MARGIN, right: MARGIN, header: 510, footer: 560 } } },
      headers: { default: new Header({ children: [new Paragraph({ spacing: { after: 0 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 6 } },
        tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
        children: [new TextRun({ text: "Sicoru", font: F.head, bold: true, size: 17, color: C.mid }),
          new TextRun({ text: "  |  ", font: F.body, size: 17, color: C.line }),
          new TextRun({ text: shortTitle, font: F.body, size: 16, color: C.grey }), ...logo] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ style: "SicoruFooter",
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 6 } },
        tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
        children: [new TextRun({ text: `Gracenet Limited trading as Sicoru  ·  ${classification}`, font: F.body, size: 15, color: C.grey }),
          new TextRun({ text: "\tPage ", font: F.body, size: 15, color: C.grey }), new TextRun({ children: [PageNumber.CURRENT], font: F.body, size: 15, color: C.grey }), new TextRun({ text: " of ", font: F.body, size: 15, color: C.grey }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font: F.body, size: 15, color: C.grey })] })] }) },
      children }] });
  return Packer.toBuffer(doc).then(b => fs.writeFileSync(out, b));
}

module.exports = { C, F, CONTENT_W, run, rich, P, H1, H2, H3, bullet, numbered, table, callout, gap, titleBlock, build };
