// The draft menu read from a menu card, before a person approves it.

import { cleanAndExtractJson } from "./ai-json";
import { DIET_TYPES, type DietType } from "./restaurant-ops";

export interface MenuDraftDish {
  name: string;
  /** Rupees as typed or printed; empty when the card shows no price. */
  price: string;
  description: string;
  diet: DietType;
}

export interface MenuDraftCategory {
  name: string;
  dishes: MenuDraftDish[];
}

/** Turns the model's reply into a safe draft. Anything malformed is dropped. */
export function parseMenuDraft(text: string): MenuDraftCategory[] {
  let raw: unknown;
  try {
    // Also repairs a reply cut off at the token limit on a long menu.
    raw = cleanAndExtractJson(text);
  } catch {
    return [];
  }
  const categories = (raw as { categories?: unknown })?.categories;
  if (!Array.isArray(categories)) return [];
  return categories
    .map((category) => {
      const dishes: unknown[] = Array.isArray(category?.dishes) ? category.dishes : [];
      return {
        name: String(category?.name ?? "").trim() || "Menu",
        dishes: dishes.flatMap((entry): MenuDraftDish[] => {
          const dish = (entry ?? {}) as Record<string, unknown>;
          const name = String(dish.name ?? "").trim();
          if (!name) return [];
          const price = Number(String(dish.price ?? "").replace(/[^0-9.]/g, "") || NaN);
          return [
            {
              name,
              price: Number.isFinite(price) && price > 0 ? String(price) : "",
              description: String(dish.description ?? "").trim(),
              diet: DIET_TYPES.includes(dish.diet as DietType) ? (dish.diet as DietType) : "veg",
            },
          ];
        }),
      };
    })
    .filter((category) => category.dishes.length > 0);
}
