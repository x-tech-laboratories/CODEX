// Packages extensions/firefox/ into out/extensions/codex-firefox.xpi using Node's built-in zlib (no external zip binary).

import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const source_dir = join(process.cwd(), "extensions/firefox");
const out_dir = join(process.cwd(), "out/extensions");
const out_file = join(out_dir, "codex-firefox.xpi");
const stage_dir = join(out_dir, "stage");
const version_override = process.env.CODEX_EXT_VERSION?.trim() || "";
const should_stage = process.env.CODEX_EXT_STAGE === "1";

const include_names = new Set([
  "manifest.json",
  "background.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "options.html",
  "options.js",
  "icons",
  "lib",
]);

function collect_files(dir: string): string[] {
  const results: string[] = [];
  for (const name of readdirSync(dir)) {
    if (dir === source_dir && !include_names.has(name)) continue;
    if (name.endsWith(".d.ts")) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) results.push(...collect_files(full));
    else results.push(full);
  }
  return results.sort();
}

function read_entry(file: string, rel_name: string): Buffer {
  const raw = readFileSync(file);
  if (rel_name !== "manifest.json" || !version_override) return raw;
  const manifest = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  manifest.version = version_override;
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function build_zip(files: string[]): Buffer {
  const local_parts: Buffer[] = [];
  const central_parts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const rel_name = relative(source_dir, file).replace(/\\/g, "/");
    const name_buf = Buffer.from(rel_name, "utf8");
    const raw = read_entry(file, rel_name);
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name_buf.length, 26);
    local.writeUInt16LE(0, 28);
    local_parts.push(local, name_buf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name_buf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    central_parts.push(central, name_buf);

    offset += local.length + name_buf.length + compressed.length;
  }

  const central_size = central_parts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central_size, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...local_parts, ...central_parts, end]);
}

mkdirSync(out_dir, { recursive: true });
const files = collect_files(source_dir);
if (should_stage) {
  rmSync(stage_dir, { recursive: true, force: true });
  for (const file of files) {
    const rel_name = relative(source_dir, file).replace(/\\/g, "/");
    const dest = join(stage_dir, rel_name);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, read_entry(file, rel_name));
  }
}
writeFileSync(out_file, build_zip(files));
const version_note = version_override ? ` (version ${version_override})` : "";
console.log(`Packaged ${files.length} files into ${relative(process.cwd(), out_file)}${version_note}`);
