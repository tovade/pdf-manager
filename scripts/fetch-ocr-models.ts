/**
 * Downloads the text detection and recognition models used by the OCR engine (`ocrs`) into
 * src-tauri/resources/ocr/, where the app bundles them.
 *
 * Like fetch-pdfium, this runs at dev/build time only. The app itself never makes network
 * calls: OCR runs fully on the user's machine.
 *
 * Usage: bun scripts/fetch-ocr-models.ts [--force]
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

// Models published by the ocrs project (ONNX format, read by ocrs 0.14).
const BASE = "https://ocrs-models.s3-accelerate.amazonaws.com";
const MODELS = ["text-detection.onnx", "text-recognition.onnx"];

async function main(): Promise<void> {
  const force = process.argv.includes("--force");
  const outDir = path.resolve(import.meta.dirname, "../src-tauri/resources/ocr");
  mkdirSync(outDir, { recursive: true });
  for (const name of MODELS) {
    const outFile = path.join(outDir, name);
    if (existsSync(outFile) && !force) {
      console.log(`${name} already present (use --force to re-download)`);
      continue;
    }
    const url = `${BASE}/${name}`;
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    // Write under a temp name first so an interrupted download isn't mistaken for a model.
    const tmp = `${outFile}.part`;
    writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    renameSync(tmp, outFile);
    console.log(`-> ${outFile}`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
