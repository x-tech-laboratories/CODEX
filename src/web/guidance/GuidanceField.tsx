// The guidance of one place, edited where it takes effect: a context's guidance on its page, and each tool plugin's or
// source app's in its row under Plugins. Each is Markdown saved through set_guidance a moment after typing stops and
// when the field is left, into the same guidance entries the Guidance page edits, with a link to it there.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef } from "react";
import { SettingRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { RichText } from "@x-tech-laboratories/x-app/web/react/rich_text";
import { Loaded } from "@x-tech-laboratories/x-app/web/react/states";

import { guidance_route, longest_guidance, plugin_target, type GuidanceEntryKind } from "../../shared/guidance/model.ts";
import { calls, succeeds, use_data } from "../api.ts";

// ── Field ────────────────────────────────────────────────────────────────────

const save_delay_ms = 800;

export const guidance_hint = `How this app works and how you want it used, in your own words, up to ${longest_guidance.toLocaleString("en")} characters. The assistant's specialist for it is given it whole, after what the plugin or server says of itself, and yours holds where they differ; the conversation asking it is given the start.`;

// One place's text as it is kept, saved through set_guidance when it changes.
export function GuidanceEditor({ target, kind = "instruction", stored, label, placeholder }: { target: string; kind?: GuidanceEntryKind; stored: string; label: string; placeholder: string }) {
  const typed = useRef(stored);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = () => {
    clearTimeout(timer.current);
    if (typed.current.trim() !== stored) void succeeds(() => calls().set_guidance(target, typed.current, undefined, kind));
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <RichText
      label={label}
      placeholder={placeholder}
      value={stored}
      on_change={(markdown) => {
        typed.current = markdown;
        clearTimeout(timer.current);
        timer.current = setTimeout(save, save_delay_ms);
      }}
      on_blur={save}
    />
  );
}

// One place's guidance, read from its entries and edited in place.
export function PlaceGuidance({ target, label, placeholder }: { target: string; label: string; placeholder: string }) {
  const piece = use_data((api) => api.get_guidance(target), [target]);
  return <Loaded resource={piece} lines={2}>{(found) => <GuidanceEditor target={target} stored={found.text} label={label} placeholder={placeholder} />}</Loaded>;
}

// The guidance for one source, by the source the run counts it as: a collector's id or tool: and a tool plugin's key.
export function GuidanceField({ source, label = "Guidance for its specialist" }: { source: string; label?: string }) {
  return (
    <SettingRow
      label={label}
      hint={
        <>
          {guidance_hint} <a href={guidance_route(plugin_target(source))}>Open in Guidance</a>
        </>
      }
    >
      <PlaceGuidance target={plugin_target(source)} label={label} placeholder="Such as: tasks tagged Someday are not due; search by project name first." />
    </SettingRow>
  );
}

// A guidance field for each source app a collector plugin provides that the assistant can read.
export function CollectorGuidance({ plugin_id }: { plugin_id: string }) {
  const collectors = use_data((api) => api.list_collectors());
  return (
    <Loaded resource={collectors} lines={1}>
      {(all) => {
        const own = all.filter((each) => each.plugin_id === plugin_id && (each.can_search || each.can_refresh || each.can_follow));
        return own.map((each) => <GuidanceField key={each.id} source={each.id} label={own.length === 1 ? "Guidance for its specialist" : `Guidance for the ${each.label} specialist`} />);
      }}
    </Loaded>
  );
}
