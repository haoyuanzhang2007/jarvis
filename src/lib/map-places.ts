import { normalizeGeo, parseGeo, type GeoValue } from "./geo";

export type City = [
  name: string,
  zh: string,
  region: string,
  country: string,
  lat: number,
  lng: number,
  minZoom: number,
  alternate: string,
];
export type CityMatch = { value: GeoValue; detail: string };
const simplify = (term: string) =>
  term.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const trimPlace = (label: string) => label.trim().slice(0, 500).trim();

let cities: Promise<City[]> | undefined;
export function loadCities(): Promise<City[]> {
  return (cities ??= fetch("/maps/cities.json", { credentials: "omit" })
    .then(async (res) => {
      if (!res.ok) throw new Error("Place index unavailable");
      return (await res.json()) as City[];
    })
    .catch((error) => {
      cities = undefined;
      throw error;
    }));
}

type CityEntry = { city: City; title: string; terms: string };
const indexes = new WeakMap<City[], CityEntry[]>();
function cityIndex(catalog: City[]) {
  let list = indexes.get(catalog);
  if (!list) {
    list = catalog.map((city) => ({
      city,
      title: simplify(city[0]),
      terms: simplify([city[0], city[1], city[7], city[2], city[3]].join(" ")),
    }));
    indexes.set(catalog, list);
  }
  return list;
}

export function findCities(
  cities: City[],
  query: string,
  zh = false,
  limit = 8,
): CityMatch[] {
  const term = simplify(
    query.trim().replace(/[，,]/g, " ").replace(/\s+/g, " "),
  );
  if (!term) return [];
  const tokens = term.split(" ");
  const results: { rank: number; city: City }[] = [];
  for (const { city, title, terms } of cityIndex(cities)) {
    if (!tokens.every((token) => terms.includes(token))) continue;
    const rank =
      title === term || city[1] === term
        ? 0
        : [title, city[1]].some((value) => value.startsWith(term))
          ? 1
          : [title, city[1]].some((value) => value.includes(term))
            ? 2
            : 3;
    results.push({ rank, city });
  }
  return results
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ city }) => {
      const [name, chinese, state, country, lat, lng] = city;
      const label = zh && chinese ? chinese : name;
      const detail = [
        zh && name !== label && name,
        state !== name && state,
        country,
      ]
        .filter(Boolean)
        .join(", ");
      return { value: { lat, lng, label }, detail };
    });
}

/** Parse pasted coordinates, geo: links or coordinate-based map URLs locally.
 * Do not request the URL, resolve a short link, or keep tracking parameters. */
export function pastedPlace(input: string): GeoValue | undefined {
  const text = input.trim().replace(/，/g, ",");
  if (text.length > 2048 || !text) return;
  let candidate = text;
  if (/^geo:/i.test(text)) candidate = text.slice(4).split(/[;?]/)[0];
  else if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return;
    }
    const path = url.pathname.match(/@(-?[\d.]+),(-?[\d.]+)/);
    const osm = url.hash.match(/#map=\d+(?:\.\d+)?\/(-?[\d.]+)\/(-?[\d.]+)/);
    const lat = url.searchParams.get("mlat"),
      lng = url.searchParams.get("mlon");
    const pair = path ?? osm;
    candidate =
      lat && lng
        ? lat + "," + lng
        : pair
          ? pair[1] + "," + pair[2]
          : url.searchParams.get("ll") ||
            url.searchParams.get("q") ||
            url.searchParams.get("query") ||
            "";
  }
  if (
    !/^\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*$/.test(
      candidate,
    )
  )
    return;
  const parsed = parseGeo(candidate);
  return parsed.ok ? normalizeGeo(parsed.value) : undefined;
}

/** Unlike Number(""), an empty coordinate is never implicitly zero. */
export function editedPlace(
  lat: string,
  lng: string,
  label: string,
): GeoValue | undefined {
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
  if (!number.test(lat.trim()) || !number.test(lng.trim())) return;
  const point = pastedPlace(lat.trim() + "," + lng.trim());
  if (!point) return;
  const name = trimPlace(label);
  return name ? { ...point, label: name } : point;
}
