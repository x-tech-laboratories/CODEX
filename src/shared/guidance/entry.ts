// The guidance type: what the user wants the assistant to follow, registered with the entries. Its kind says whether it
// is an instruction or a convention, and its target whether it is for general use, for linking or for one plugin;
// where it applies is its place in the tree, never an attribute: at its parent and everything beneath it, everywhere
// when directly under Global.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { register_entry_type } from "../entries/types.ts";
import { general_target, guidance_kinds, guidance_type, linking_target } from "./model.ts";

// ── Type ─────────────────────────────────────────────────────────────────────

export const guidance_attributes = z.strictObject({
  kind: z.enum(guidance_kinds).default("instruction"),
  target: z
    .string()
    .trim()
    .refine((target) => target === general_target || target === linking_target || /^plugin:\S+$/.test(target), "the target is general, linking, or plugin: and a source such as plugin:x-tasks")
    .default(general_target),
});

register_entry_type({
  name: guidance_type,
  description:
    "How the user wants the assistant to work (kind instruction), or how things are named, formatted and organised, which the user follows too (kind convention); for general use, for linking information together (target linking) or with one source app or tool plugin (target plugin:<source>). It applies at the node it sits under and everything beneath that node, and everywhere when directly under Global. set_guidance writes the guidance of one place whole.",
  attributes: guidance_attributes,
});
