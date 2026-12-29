import { describe, expect, it } from "vitest";

import { parseMenuDraft } from "./restaurant-menu-draft";

describe("parseMenuDraft", () => {
  it("keeps named dishes, cleans prices and defaults an unknown diet", () => {
    const draft = parseMenuDraft(
      '```json\n{"categories":[{"name":"Starters","dishes":[{"name":"Paneer Tikka","price":"₹ 240","diet":"veg"},{"name":"","price":10},{"name":"Soup","price":null,"diet":"odd"}]}]}\n```',
    );
    expect(draft).toEqual([
      {
        name: "Starters",
        dishes: [
          { name: "Paneer Tikka", price: "240", description: "", diet: "veg" },
          { name: "Soup", price: "", description: "", diet: "veg" },
        ],
      },
    ]);
  });

  it("returns nothing for a reply that is not a menu", () => {
    expect(parseMenuDraft("I could not read the image")).toEqual([]);
    expect(parseMenuDraft('{"categories":[{"name":"Empty","dishes":[]}]}')).toEqual([]);
  });
});
