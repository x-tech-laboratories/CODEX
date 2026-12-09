// What an entity adds to its node page: the kind of thing it is and the other names it goes by, and where to see it
// among its links.

// ── Imports ──────────────────────────────────────────────────────────────────

import { Chip, Chips } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select } from "@x-tech-laboratories/x-app/web/react/controls";

import type { Entry } from "../../shared/entries/model.ts";
import { entity_kinds, entity_type, type EntityKind } from "../../shared/graph/model.ts";
import { register_node_type } from "../contexts/node_types.tsx";
import { graph_href } from "./GraphPage.tsx";
import { type_name } from "./look.ts";
import { group_of } from "../../shared/entries/model.ts";

// ── Widget ───────────────────────────────────────────────────────────────────

function other_names(entry: Entry): string[] {
  const others = group_of(entry.attributes, entity_type).other_names;
  return Array.isArray(others) ? others.map(String) : [];
}

function kind_name(entry: Entry): string {
  return type_name({ type: entity_type, kind: String(group_of(entry.attributes, entity_type).kind ?? "other") });
}

function EntityParts({ entry }: { entry: Entry }) {
  const names = other_names(entry);
  return (
    <div className="node-type-parts">
      <span>{kind_name(entry)}</span>
      {names.length > 0 && (
        <Chips inline>
          {names.map((name) => (
            <Chip key={name}>{name}</Chip>
          ))}
        </Chips>
      )}
      <a href={graph_href(entry.id)}>Open in the Graph</a>
    </div>
  );
}

register_node_type(entity_type, {
  widget: ({ entry }) => <EntityParts entry={entry} />,
  initial: () => ({ kind: "person" }),
  form: ({ attributes, on_change }) => (
    <Select<EntityKind> label="Kind" options={entity_kinds.map((each) => [each, type_name({ type: entity_type, kind: each })])} value={(attributes.kind as EntityKind) ?? "person"} on_change={(kind) => on_change({ ...attributes, kind })} />
  ),
  columns: [
    { id: "kind", label: "Kind", value: kind_name },
    { id: "other_names", label: "Other names", value: (entry) => other_names(entry).join(", ") },
  ],
});
