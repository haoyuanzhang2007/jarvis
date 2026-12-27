import { describe, expect, it } from "vitest";
import { searchHref } from "./live-search";

describe("searchHref", () => {
  it("builds a query URL and trims the input", () => {
    expect(searchHref("/w/acme/search", "  roadmap  ")).toBe(
      "/w/acme/search?q=roadmap",
    );
  });

  it("keeps the type filter", () => {
    expect(searchHref("/w/acme/search", "roadmap", "database")).toBe(
      "/w/acme/search?q=roadmap&type=database",
    );
  });

  it("returns the bare path for an empty query", () => {
    expect(searchHref("/w/acme/search", "   ")).toBe("/w/acme/search");
    expect(searchHref("/w/acme/search", "", "page")).toBe(
      "/w/acme/search?type=page",
    );
  });
});

import { readSearch } from "./live-search";
import { DEFAULT_SEARCH_FILTERS } from "./quick-find-filters";

describe("full search links", () => {
  it("shares title, date, creator, parent and order settings with the chooser", () => {
    const filters = {
      ...DEFAULT_SEARCH_FILTERS,
      titleOnly:true, parents:["p1","p2"], authors:["one"], teams:["my space"],
      date:{field:"createdAt" as const,from:0,until:42}, order:"createdDesc" as const,
    };
    const link = searchHref("/w/me/search","实验 记录", "database", filters);
    const url = new URL(link, "https://example.invalid");
    const params = Object.fromEntries([...url.searchParams.keys()].map(name=>[name,url.searchParams.getAll(name)]));
    expect(readSearch(params)).toEqual({query:"实验 记录", type:"database", filters});
  });
  it("ignores unknown orders, invalid dates and repeated keys without widening a valid type", () => {
    const params = readSearch({q:["  example  ","ignored"], type:"Databases", order:"__proto__", in:["root", "root"], from:"245",until:"-5"});
    expect(params.query).toBe("example");
    expect(params.type).toBe("database");
    expect(params.filters).toEqual({...DEFAULT_SEARCH_FILTERS,parents:["root"]});
    expect(readSearch({q:"a".repeat(1100), date:"created",from:"Infinity"}).query).toHaveLength(1000);
  });
});
