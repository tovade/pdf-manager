/**
 * Builds the Linux bundles (.deb, .rpm, AppImage) from any OS with Docker, in an Ubuntu 22.04
 * container (its older glibc lets the bundles run on more distros). Tauri can't cross-compile
 * to Linux, so this is how Linux builds are made from Windows or macOS.
 *
 * Builds the *committed* HEAD of this checkout (uncommitted changes are not included) and
 * writes the bundles to src-tauri/target/linux-bundle/. The toolchain and Cargo cache live in
 * the Docker volumes `pdfshelf-linux-home` and `pdfshelf-linux-build`; remove them with
 * `docker volume rm` to reclaim the space. The first run downloads a few GB.
 *
 * Usage: bun scripts/build-linux.ts
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const IMAGE = "ubuntu:22.04";

function main(): void {
  const root = path.resolve(import.meta.dirname, "..");
  const outDir = path.join(root, "src-tauri/target/linux-bundle");

  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
    throw new Error("Docker isn't running. Start Docker Desktop (or the Docker daemon) and try again.");
  }

  const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root })
    .toString()
    .trim();
  if (dirty) console.warn("warning: uncommitted changes are not included, the build uses the committed HEAD");

  mkdirSync(outDir, { recursive: true });
  const result = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-v",
      `${root}:/src:ro`,
      "-v",
      `${outDir}:/out`,
      "-v",
      "pdfshelf-linux-home:/root",
      "-v",
      "pdfshelf-linux-build:/build",
      IMAGE,
      "bash",
      "-c",
      // Strip CRLF in case git checked the script out with Windows line endings.
      "tr -d '\\r' < /src/scripts/linux/build-in-container.sh > /tmp/build.sh && bash /tmp/build.sh",
    ],
    { stdio: "inherit" },
  );
  if (result.status !== 0) throw new Error(`Linux build failed (exit ${String(result.status)})`);
  console.log(`\nLinux bundles -> ${outDir}`);
}

try {
  main();
} catch (err: unknown) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
