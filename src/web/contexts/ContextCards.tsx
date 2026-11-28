// A context's items as cards in a grid, one per item or one per kind, kept where the user put them.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { CardGrid } from "@x-tech-laboratories/x-app/web/react/card_grid";

import type { CardPlace, ContextDetail, ContextItem } from "../../shared/contexts/model.ts";
import { calls, succeeds } from "../api.ts";
import { kind_order, look_of } from "./kinds.tsx";
import { ItemCard, ItemRow } from "./ContextItems.tsx";

// ── Cards ────────────────────────────────────────────────────────────────────

// The items as cards in a grid, kept where they were put; a move shows at once and is saved behind it.
export function ItemCards({ context }: { context: ContextDetail }) {
  const [places, on_places_change] = use_places(context);
  return (
    <CardGrid
      items={context.items}
      id_of={(item) => item.id}
      name_of={(item) => item.title}
      render_card={(item) => <ItemCard context_id={context.id} item={item} />}
      label="Items"
      places={places}
      on_places_change={on_places_change}
      default_size={{ w: 4, h: 4 }}
      min_size={{ w: 2, h: 3 }}
    />
  );
}

// The card places shown, and a change kept with the places of cards not on this grid, so the two card views each keep
// their own arrangement.
function use_places(context: ContextDetail): [CardPlace[], (next: CardPlace[]) => void] {
  const [places, set_places] = useState<CardPlace[]>(context.card_places);
  useEffect(() => set_places(context.card_places), [context.card_places]);
  return [
    places,
    (next) => {
      const moved = new Set(next.map((place) => place.id));
      const all = [...places.filter((place) => !moved.has(place.id)), ...next];
      set_places(all);
      void succeeds(() => calls().set_card_places(context.id, all));
    },
  ];
}

// The id of a kind's card in the grouped view, apart from any item's.
export function kind_card_id(kind: string): string {
  return `kind:${kind}`;
}

// One kind's card: its name and count, then its items as rows.
function KindCard({ context_id, kind, items }: { context_id: string; kind: string; items: ContextItem[] }) {
  return (
    <div className="kind-card">
      <div className="item-card-kind muted small">
        <Icon icon={look_of(kind).icon} /> {look_of(kind).plural} · {items.length}
      </div>
      <ul className="item-list">
        {items.map((item) => (
          <ItemRow key={item.id} context_id={context_id} item={item} />
        ))}
      </ul>
    </div>
  );
}

// The items as a card per kind, such as one holding every task, moved and resized like single cards.
export function KindCards({ context }: { context: ContextDetail }) {
  const [places, on_places_change] = use_places(context);
  return (
    <CardGrid
      items={group_by_kind(context.items)}
      id_of={([kind]) => kind_card_id(kind)}
      name_of={([kind]) => look_of(kind).plural}
      render_card={([kind, items]) => <KindCard context_id={context.id} kind={kind} items={items} />}
      label="Kinds"
      places={places}
      on_places_change={on_places_change}
      default_size={{ w: 6, h: 8 }}
      min_size={{ w: 3, h: 4 }}
    />
  );
}

// The items in groups by kind, tasks first.
export function group_by_kind(items: ContextItem[]): [string, ContextItem[]][] {
  const groups = new Map<string, ContextItem[]>();
  for (const item of items) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);
  const rank = (kind: string) => (kind_order.includes(kind) ? kind_order.indexOf(kind) : kind_order.length);
  return [...groups.entries()].sort(([first], [second]) => rank(first) - rank(second) || first.localeCompare(second));
}
