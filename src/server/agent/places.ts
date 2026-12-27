import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { findCities, pastedPlace, type City } from "@/lib/map-places";
import { check, str, type Args } from "./common";

// The same local gazetteer the picker uses. No request, URL expansion,
// location permission or third-party geocoding is involved in this tool.
let cities: Promise<City[]> | undefined;
async function catalog() {
  return (cities ??= readFile(
    join(process.cwd(), "public", "maps", "cities.json"),
    "utf8",
  )
    .then((data) => JSON.parse(data) as City[])
    .catch((error) => {
      cities = undefined;
      throw error;
    }));
}

export async function searchPlaces(args: Args, locale?: string) {
  const query = str(args.query).trim();
  check(
    query.length > 0 && query.length <= 2048,
    "Provide a city name, coordinates or a map link.",
  );
  const exact = pastedPlace(query);
  if (exact) return { source: "input", matches: [{ value: exact }] };
  const matches =
    query.length > 150 || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(query)
      ? []
      : findCities(
          await catalog(),
          query,
          args.language === "zh" ||
            (args.language !== "en" && !!locale?.startsWith("zh")),
        );
  return {
    source: "Natural Earth · offline populated places",
    matches,
    notice:
      "Locations are approximate city centers only. If the city is ambiguous or an exact address is required, ask for coordinates. Do not fabricate a match.",
  };
}
