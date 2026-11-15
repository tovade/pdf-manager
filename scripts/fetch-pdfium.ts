/**
 * Downloads the prebuilt PDFium shared library (bblanchon/pdfium-binaries) that matches
 * the `pdfium-render` version pinned in src-tauri/Cargo.toml, for the host OS/arch
 * (or the one given via --target=win-x64|win-arm64|mac-x64|mac-arm64|linux-x64|linux-arm64).
 *
 * This is the ONLY network access in the project and it happens at dev/build time.
 * The app itself never makes network calls.
 *
 * Usage: bun scripts/fetch-pdfium.ts [--target=<platform>] [--force]
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

// Must match the pdfium-render feature `pdfium_<build>` (pdfium_latest = 8125 for pdfium-render 0.9.5).
const PDFIUM_BUILD = "8125";

type Target = "win-x64" | "win-arm64" | "mac-x64" | "mac-arm64" | "linux-x64" | "linux-arm64";

function hostTarget(): Target {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  switch (process.platform) {
    case "win32":
      return `win-${arch}`;
    case "darwin":
      return `mac-${arch}`;
    case "linux":
      return `linux-${arch}`;
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

function libPathInArchive(target: Target): { inArchive: string; fileName: string } {
  if (target.startsWith("win")) return { inArchive: "bin/pdfium.dll", fileName: "pdfium.dll" };
  if (target.startsWith("mac")) return { inArchive: "lib/libpdfium.dylib", fileName: "libpdfium.dylib" };
  return { inArchive: "lib/libpdfium.so", fileName: "libpdfium.so" };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const targetArg = args.find((a) => a.startsWith("--target="))?.split("=")[1] as Target | undefined;
  const force = args.includes("--force");
  const target = targetArg ?? hostTarget();
  const { inArchive, fileName } = libPathInArchive(target);

  const outDir = path.resolve(import.meta.dirname, "../src-tauri/resources/pdfium");
  const outFile = path.join(outDir, fileName);
  const stampFile = path.join(outDir, "VERSION");
  if (existsSync(outFile) && !force) {
    console.log(`pdfium already present at ${outFile} (use --force to re-download)`);
    return;
  }

  const url = `https://github.com/bblanchon/pdfium-binaries/releases/download/chromium%2F${PDFIUM_BUILD}/pdfium-${target}.tgz`;
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const work = mkdtempSync(path.join(tmpdir(), "pdfium-"));
  try {
    const tgz = path.join(work, "pdfium.tgz");
    writeFileSync(tgz, buf);
    // `tar` ships with Windows 10+, macOS and Linux.
    // Relative paths + cwd: GNU tar would treat "C:" in an absolute Windows path as a remote host.
    execFileSync("tar", ["-xzf", "pdfium.tgz", inArchive], { cwd: work, stdio: "inherit" });
    mkdirSync(outDir, { recursive: true });
    copyFileSync(path.join(work, inArchive), outFile);
    writeFileSync(stampFile, `chromium/${PDFIUM_BUILD} ${target}\n`);
    console.log(`pdfium ${PDFIUM_BUILD} (${target}) -> ${outFile}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
