/**
 * Generates test PDFs for manual/performance testing into fixtures/generated/:
 *   library/   500 small PDFs with varied names (incl. accents, duplicates by content)
 *   big-300-pages.pdf
 *   corrupt.pdf, not-a-pdf.pdf, landscape-rotated.pdf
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
writeFileSync(path.join(root, "corrupt.pdf"), "%PDF-1.7\nthis file is truncated garbage");
writeFileSync(path.join(root, "not-a-pdf.pdf"), "hello, I am a text file");
console.log(`Wrote ${count + 1} library PDFs and edge-case files to ${root}`);
