import { mkdtemp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { files_in_folder, list_file_folders, move_file_to_folder } from "../../../src/server/collectors/files.ts";

let root = "";

afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true });
    root = "";
  }
});

describe("files collector containers and write-back", () => {
  it("lists folders, reads files in a folder, and moves files safely inside configured roots", async () => {
    root = await mkdtemp(join(tmpdir(), "codex-files-"));
    const inbox = join(root, "Inbox");
    const fun = join(root, "Fun");
    await mkdir(inbox);
    await mkdir(fun);
    const sample = join(inbox, "notes.txt");
    await writeFile(sample, "hello", "utf8");

    const folders = await list_file_folders([root], 3);
    expect(folders.map((f) => f.id)).toEqual(expect.arrayContaining([root, inbox, fun]));

    const in_inbox = await files_in_folder([root], inbox);
    expect(in_inbox).toHaveLength(1);
    expect(in_inbox[0]!.source_id).toBe(sample);

    const moved = await move_file_to_folder([root], sample, fun);
    expect(moved.source_id).toBe(join(fun, "notes.txt"));
    expect((await stat(moved.source_id)).isFile()).toBe(true);

    // Moving a file into the folder it is already in is a safe no-op.
    const same = await move_file_to_folder([root], moved.source_id, fun);
    expect(same.source_id).toBe(moved.source_id);
  });

  it("refuses path escape outside configured roots and refuses overwriting existing files", async () => {
    root = await mkdtemp(join(tmpdir(), "codex-files-guard-"));
    const allowed = join(root, "Allowed");
    const target = join(allowed, "Target");
    const outside = join(root, "Outside");
    await mkdir(target, { recursive: true });
    await mkdir(outside, { recursive: true });
    const src = join(allowed, "dup.txt");
    const dest = join(target, "dup.txt");
    await writeFile(src, "a", "utf8");
    await writeFile(dest, "b", "utf8");

    await expect(move_file_to_folder([allowed], src, outside)).rejects.toThrow(/outside/i);
    await expect(move_file_to_folder([allowed], join(outside, "x.txt"), target)).rejects.toThrow(/outside/i);
    await expect(files_in_folder([allowed], outside)).rejects.toThrow(/outside/i);
    await expect(move_file_to_folder([allowed], src, target)).rejects.toThrow(/already exists/i);
  });
});
