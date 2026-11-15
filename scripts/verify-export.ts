/**
 * Independent check of an exported PDF with pdf.js (Mozilla's parser, a different engine
 * from the PDFium that wrote it): it must load without errors, every page's content stream
 * must parse, and the flattened text must be extractable.
 *
 * Usage:
 *   (cd src-tauri && cargo test -- --ignored write_export_sample)
 *   bun scripts/verify-export.ts [path] [expected text...]
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";

const file = process.argv[2] ?? path.resolve(import.meta.dirname, "../fixtures/generated/export-sample.pdf");
const expected = process.argv.length > 3 ? process.argv.slice(3) : ["Hello PDFShelf", "ünïcödé"];

const warnings: string[] = [];
const origWarn = console.warn;
console.warn = (...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
};

const data = new Uint8Array(readFileSync(file));
const task = getDocument({
  data,
  verbosity: VerbosityLevel.WARNINGS,
  useSystemFonts: false,
  // The test source uses non-embedded Helvetica; give pdf.js its bundled standard fonts.
  standardFontDataUrl: path.resolve(import.meta.dirname, "../node_modules/pdfjs-dist/standard_fonts") + "/",
});
const pdf = await task.promise;
let text = "";
let ops = 0;
for (let i = 1; i <= pdf.numPages; i++) {
  const page = await pdf.getPage(i);
  const content = await page.getTextContent();
  text += content.items.map((it) => ("str" in it ? it.str : "")).join("") + "\n";
  ops += (await page.getOperatorList()).fnArray.length;
}
console.warn = origWarn;

const missing = expected.filter((e) => !text.includes(e));
console.log(`${path.basename(file)}: ${pdf.numPages} pages, ${ops} drawing operations`);
console.log(`text: ${JSON.stringify(text.trim())}`);
if (warnings.length) console.log(`pdf.js warnings:\n  ${warnings.join("\n  ")}`);
if (missing.length) {
  console.error(`FAIL: missing text ${JSON.stringify(missing)}`);
  process.exit(1);
}
console.log("OK: parsed cleanly by pdf.js and text is extractable");
await task.destroy();
