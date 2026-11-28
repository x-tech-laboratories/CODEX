import { describe, expect, it } from "vitest";

import { app_link, link_scheme, route_of_link } from "../../src/shared/links.ts";

describe("the app's links", () => {
  it("turn a page's route into a codex:// link and back", () => {
    expect(link_scheme).toBe("codex");
    expect(app_link("#/context/abc")).toBe("codex://context/abc");
    expect(app_link("context/abc")).toBe("codex://context/abc");
    expect(route_of_link("codex://context/abc")).toBe("#/context/abc");
    expect(route_of_link("CODEX://context/abc/")).toBe("#/context/abc");
  });

  it("refuse text that is not one of the app's links", () => {
    expect(route_of_link("x-context://context/abc")).toBeNull();
    expect(route_of_link("https://example.org/")).toBeNull();
    expect(route_of_link("codex://context/<script>")).toBeNull();
  });
});
