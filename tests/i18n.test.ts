import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import fil from "../messages/fil.json";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((acc, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") acc[path] = value;
    else Object.assign(acc, flatten(value, path));
    return acc;
  }, {});
}

// An ICU argument is "{name}" or "{name, plural, …}"; plural branch text like "{No items}" is not one.
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\s*[,}]/g)].map((m) => m[1]).sort();

describe("translations", () => {
  const enFlat = flatten(en);
  const filFlat = flatten(fil);

  it("Filipino has exactly the same keys as English", () => {
    expect(Object.keys(filFlat).sort()).toEqual(Object.keys(enFlat).sort());
  });

  it("every Filipino message uses the same placeholders as English", () => {
    for (const key of Object.keys(enFlat)) {
      expect(placeholders(filFlat[key] ?? ""), key).toEqual(placeholders(enFlat[key]));
    }
  });

  it("no message is empty", () => {
    for (const [key, value] of [...Object.entries(enFlat), ...Object.entries(filFlat)]) {
      expect(value.trim(), key).not.toBe("");
    }
  });
});
