/**
 * Generates test PDFs for manual/performance testing into fixtures/generated/:
 *   library/   500 small PDFs with varied names (incl. accents, duplicates by content)
 *   big-300-pages.pdf
 *   corrupt.pdf, not-a-pdf.pdf, landscape-rotated.pdf
 *   form.pdf, form-rotated.pdf: fillable (text, multi-line, checkbox, radio, drop-down, comb,
 *     formatted number, calculated total, reset button, signature)
 *
 * Usage: bun scripts/make-fixtures.ts [count]
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

interface PageSpec {
  text: string;
  width?: number;
  height?: number;
  rotate?: number;
}

function pdf(pages: PageSpec[]): Uint8Array {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((p, i) => {
    const w = p.width ?? 612;
    const h = p.height ?? 792;
    // ASCII only inside the PDF so string length == byte length for offsets.
    const safe = p.text
      .normalize("NFKD")
      .replace(/[^\x20-\x7e]/g, "")
      .replace(/[()\\]/g, "");
    const hue = (i * 37) % 360;
    const [r, g, b] = [Math.abs(Math.sin(hue)), Math.abs(Math.cos(hue)), 0.6].map((v) => v.toFixed(2));
    const content = [
      `${r} ${g} ${b} rg 0 ${h - 120} ${w} 120 re f`,
      `0 0 0 rg BT /F1 28 Tf 48 ${h - 80} Td (${safe}) Tj ET`,
      `BT /F1 14 Tf 48 ${h - 160} Td (Page ${i + 1} of ${pages.length}) Tj ET`,
      ...Array.from(
        { length: 20 },
        (_, k) => `0.8 g 48 ${h - 200 - k * 24} ${w - 96 - ((k * 53) % 200)} 10 re f`,
      ),
    ].join("\n");
    const rotate = p.rotate ? ` /Rotate ${p.rotate}` : "";
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}]${rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });

  return assemble(objects);
}

/** Serializes numbered objects (object 1 is the catalog) with a valid xref table. */
function assemble(objects: readonly string[]): Uint8Array {
  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const stream = (dict: string, content: string) =>
  `<< ${dict} /Length ${content.length} >>\nstream\n${content}\nendstream`;

/** A one-page AcroForm with every supported field type (optionally on a rotated page). */
function formPdf(rotate = 0): Uint8Array {
  const label = (x: number, y: number, size: number, text: string) =>
    `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`;
  const content = [
    label(72, 740, 18, "Form test"),
    label(72, 696, 11, "Name"),
    label(72, 655, 11, "Notes"),
    label(72, 553, 11, "I agree"),
    label(72, 503, 11, "Size"),
    label(218, 503, 9, "S"),
    label(278, 503, 9, "M"),
    label(338, 503, 9, "L"),
    label(72, 446, 11, "Country"),
    label(72, 400, 11, "ZIP (comb)"),
    label(72, 360, 11, "Price"),
    label(72, 320, 11, "Quantity"),
    label(72, 280, 11, "Total (price + qty)"),
    label(72, 200, 11, "Signature"),
  ].join("\n");
  /** A circle of radius r centered in the 14x14 box, as four Bezier curves. */
  const circle = (r: number, c = 7) => {
    const k = (r * 0.5523).toFixed(3);
    const [p, m] = [
      (n: number | string) => (c + Number(n)).toFixed(3),
      (n: number | string) => (c - Number(n)).toFixed(3),
    ];
    return [
      `${p(r)} ${c} m`,
      `${p(r)} ${p(k)} ${p(k)} ${p(r)} ${c} ${p(r)} c`,
      `${m(k)} ${p(r)} ${m(r)} ${p(k)} ${m(r)} ${c} c`,
      `${m(r)} ${m(k)} ${m(k)} ${m(r)} ${c} ${m(r)} c`,
      `${p(k)} ${m(r)} ${p(r)} ${m(k)} ${p(r)} ${c} c`,
    ].join(" ");
  };
  const box = "/Type /XObject /Subtype /Form /BBox [0 0 14 14]";
  const widget = (extra: string) => `<< /Type /Annot /Subtype /Widget /F 4 /P 4 0 R ${extra} >>`;
  const radio = (i: number, name: string) =>
    widget(
      `/Parent 11 0 R /Rect [${200 + i * 60} 500 ${214 + i * 60} 514] /AS /Off /AP << /N << /${name} 16 0 R /Off 17 0 R >> >>`,
    );
  /** A JavaScript action (in a PDF string, parentheses and backslashes are escaped). */
  const js = (code: string) => `<< /S /JavaScript /JS (${code.replace(/[()\\]/g, (c) => `\\${c}`)}) >>`;
  const field = (extra: string) => widget(`/DA (/Helv 11 Tf 0 g) /MK << /BC [0.6 0.6 0.6] >> ${extra}`);
  return assemble([
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 7 0 R 8 0 R 11 0 R 15 0 R 18 0 R 19 0 R 20 0 R 21 0 R 22 0 R 24 0 R] /CO [21 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 3 0 R >> >> >> >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Name /Helv >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate ${rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R /Annots [6 0 R 7 0 R 8 0 R 12 0 R 13 0 R 14 0 R 15 0 R 18 0 R 19 0 R 20 0 R 21 0 R 22 0 R 24 0 R] >>`,
    stream("", content),
    widget("/FT /Tx /T (name) /Rect [200 690 450 712] /DA (/Helv 11 Tf 0 g) /MK << /BC [0.6 0.6 0.6] >>"),
    widget(
      "/FT /Tx /Ff 4096 /T (notes) /Rect [200 590 450 670] /DA (/Helv 10 Tf 0 g) /MK << /BC [0.6 0.6 0.6] >>",
    ),
    widget(
      "/FT /Btn /T (agree) /Rect [200 550 214 564] /V /Off /AS /Off /AP << /N << /Yes 9 0 R /Off 10 0 R >> >>",
    ),
    stream(box, "0 G 1 w 0.5 0.5 13 13 re S 2 w 3 7 m 6 4 l 11 11 l S"),
    stream(box, "0 G 1 w 0.5 0.5 13 13 re S"),
    "<< /FT /Btn /Ff 49152 /T (size) /V /Off /Kids [12 0 R 13 0 R 14 0 R] >>",
    radio(0, "S"),
    radio(1, "M"),
    radio(2, "L"),
    widget(
      "/FT /Ch /Ff 131072 /T (country) /Rect [200 440 400 462] /DA (/Helv 11 Tf 0 g) /Opt [[(fr) (France)] [(de) (Germany)] [(nl) (Netherlands)]] /MK << /BC [0.6 0.6 0.6] >>",
    ),
    stream(box, `0 G 1 w ${circle(6.5)} S 0 g ${circle(3)} f`),
    stream(box, `0 G 1 w ${circle(6.5)} S`),
    // 18: comb field with 5 boxes.
    field("/FT /Tx /Ff 29360128 /MaxLen 5 /T (zip) /Rect [200 392 300 414]"),
    // 19-21: formatted price, quantity, calculated read-only total.
    field(
      `/FT /Tx /T (price) /Rect [200 352 320 374] /AA << /F ${js('AFNumber_Format(2, 0, 0, 0, "$", true);')} /K ${js('AFNumber_Keystroke(2, 0, 0, 0, "$", true);')} >>`,
    ),
    field(
      `/FT /Tx /T (qty) /Rect [200 312 320 334] /AA << /K ${js('AFNumber_Keystroke(0, 0, 0, 0, "", true);')} >>`,
    ),
    field(
      `/FT /Tx /Ff 1 /T (total) /Rect [200 272 320 294] /AA << /C ${js('AFSimple_Calculate("SUM", new Array ("price", "qty"));')} /F ${js('AFNumber_Format(2, 0, 0, 0, "$", true);')} >>`,
    ),
    // 22-23: a "Reset form" push button and its appearance.
    widget(
      "/FT /Btn /Ff 65536 /T (reset) /Rect [340 272 420 294] /A << /S /ResetForm >> /AP << /N 23 0 R >> /MK << /CA (Reset) >>",
    ),
    stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 80 22] /Resources << /Font << /F1 3 0 R >> >>",
      "0.9 g 0 0 80 22 re f 0.5 G 0.5 0.5 79 21 re S 0 g BT /F1 11 Tf 22 7 Td (Reset) Tj ET",
    ),
    // 24: signature field.
    widget("/FT /Sig /T (signature) /Rect [200 180 420 230] /MK << /BC [0.6 0.6 0.6] >>"),
  ]);
}

const WORDS = [
  "Invoice",
  "Report",
  "Contract",
  "Résumé",
  "Notes",
  "Manual",
  "Statement",
  "Receipt",
  "Thesis",
  "Lease",
  "Ticket",
  "Plan",
];
const count = Number(process.argv[2] ?? 500);
const root = path.resolve(import.meta.dirname, "../fixtures/generated");
rmSync(root, { recursive: true, force: true });
mkdirSync(path.join(root, "library"), { recursive: true });

for (let i = 0; i < count; i++) {
  const word = WORDS[i % WORDS.length] ?? "Doc";
  const name = `${word} ${2000 + (i % 25)} #${String(i + 1).padStart(3, "0")}`;
  const pages = Array.from({ length: 1 + (i % 4) }, () => ({ text: name }));
  writeFileSync(path.join(root, "library", `${name}.pdf`), pdf(pages));
}
// Same content as #001 under another name: should be reported as a duplicate.
writeFileSync(
  path.join(root, "library", "zz duplicate of first.pdf"),
  pdf([{ text: `${WORDS[0] ?? ""} 2000 #001` }]),
);

writeFileSync(
  path.join(root, "big-300-pages.pdf"),
  pdf(Array.from({ length: 300 }, (_, i) => ({ text: `Big document, chapter ${Math.floor(i / 10) + 1}` }))),
);
writeFileSync(
  path.join(root, "landscape-rotated.pdf"),
  pdf([
    { text: "Landscape", width: 842, height: 595 },
    { text: "Rotated 90", rotate: 90 },
    { text: "Rotated 180", rotate: 180 },
    { text: "Rotated 270", rotate: 270 },
  ]),
);
writeFileSync(path.join(root, "form.pdf"), formPdf());
writeFileSync(path.join(root, "form-rotated.pdf"), formPdf(90));
writeFileSync(path.join(root, "corrupt.pdf"), "%PDF-1.7\nthis file is truncated garbage");
writeFileSync(path.join(root, "not-a-pdf.pdf"), "hello, I am a text file");
console.log(`Wrote ${count + 1} library PDFs and edge-case files to ${root}`);
