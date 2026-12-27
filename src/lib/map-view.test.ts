import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { editedPlace, findCities, pastedPlace, type City } from "./map-places";
import { mapField, mapPins, MAX_PINS } from "./map-view";
import {
  fitPlaces,
  fromScreen,
  moveMap,
  pinGroups,
  project,
  screenTiles,
  toScreen,
  tweenCamera,
  unproject,
  zoomAt,
} from "./map-viewport";
import { normalizeViewConfig } from "./database-query";

const size = { width: 880, height: 476 };
const loc = { lat: 22.301, lng: 114.168 };
const center = { ...project(loc), zoom: 8 };
const raw = (name: string) =>
  JSON.parse(readFileSync("public/maps/" + name + ".json", "utf8"));
const cities = raw("cities") as City[];

describe("local place entry", () => {
  it("searches the shipped gazetteer in both languages, including accented names", () => {
    expect(cities.length).toBeGreaterThan(7000);
    expect(findCities(cities, "广州", true)[0].value.label).toBe("广州");
    expect(findCities(cities, "广州")[0].value.label).toBe("Guangzhou");
    expect(findCities(cities, "San francisco, Calif")[0].value.label).toBe(
      "San Francisco",
    );
    expect(findCities(cities, "Sao Paulo")[0].value).toMatchObject({
      label: "São Paulo",
    });
    expect(findCities(cities, "   ")).toEqual([]);
    expect(
      cities.every((c) => Number.isFinite(c[4]) && Number.isFinite(c[5])),
    ).toBe(true);
  });

  it("accepts decimal coordinates and links without fetching, including the meridian", () => {
    for (const text of [
      "22.301， 114.168",
      "geo:22.301,114.168?z=8",
      "https://example.com/@22.301,114.168,17z",
      "https://example.com?q=22.301%2C114.168",
      "https://example.com/#map=14/22.301/114.168",
    ]) {
      expect(pastedPlace(text)).toEqual(loc);
    }
    expect(pastedPlace("0,180")).toEqual({ lat: 0, lng: -180 });
    expect(editedPlace("geo:22,10;", "", "bad")).toBeUndefined();
    expect(editedPlace("https://example.com?q=22,10&x=", "1", "bad")).toBeUndefined();
    expect(editedPlace("0", "0", " Far west  ")).toEqual({
      lat: 0,
      lng: 0,
      label: "Far west",
    });
  });

  it.each([
    "",
    ",",
    "1,",
    "0x20,12",
    "undefined,0",
    "90.0001,90",
    "1,-181",
    "NaN,0",
    "http://example.com/short",
    "javascript:confirm(1)",
  ])("rejects invalid input %s", (text) => {
    expect(pastedPlace(text)).toBeUndefined();
    expect(editedPlace("", "0", "label")).toBeUndefined();
  });

  it("shows only one valid place column from the current database", () => {
    const properties = [
      { id: "t", type: "TEXT", name: "Title" },
      { id: "a", type: "PLACE", name: "From" },
      { id: "b", type: "PLACE", name: "To" },
    ];
    expect(
      normalizeViewConfig({ placePropertyId: " b " }).placePropertyId,
    ).toEqual("b");
    expect(
      normalizeViewConfig({ placePropertyId: {} }).placePropertyId,
    ).toBeUndefined();
    expect(mapField(properties, "b")?.name).toEqual("To");
    expect(mapField(properties, "t")?.name).toEqual("From");
    expect(mapField([properties[0]], "a")).toBeUndefined();
    const rows = Array.from({ length: MAX_PINS + 4 }, (_, index) => ({
      id: String(index),
      title: "test",
      propertyValues: [{ propertyId: "a", value: index < 2 ? {} : loc }],
    }));
    const result = mapPins(rows, properties[1]);
    expect(result.pins).toHaveLength(MAX_PINS);
    expect(result.pins[0].row.id).toBe("2");
    expect(result.missing).toHaveLength(2);
    expect(result.extra).toHaveLength(2);
    expect(mapPins(rows).missing).toHaveLength(rows.length);
  });
});

describe("map navigation", () => {
  it("keeps a point beneath the cursor during wheel zoom", () => {
    const pointer = { x: 790, y: 107 };
    const zoomed = zoomAt(center, size, 1.4, pointer);
    const at = fromScreen(pointer, center, size);
    expect(toScreen(at, zoomed, size).x).toBeCloseTo(pointer.x);
    expect(toScreen(at, zoomed, size).y).toBeCloseTo(pointer.y);
    expect(unproject(project(loc)).lng).toBeCloseTo(loc.lng);
    expect(unproject(project(loc)).lat).toBeCloseTo(loc.lat);
    expect(
      toScreen(project(loc), moveMap(center, { x: 22, y: -3 }), size).x,
    ).toBeCloseTo(size.width / 2 + 22);
  });

  it("fits a trip spanning the antimeridian without routing via Greenwich", () => {
    const stops = [
      { lat: -16, lng: 179.8 },
      { lat: -16, lng: -179.8 },
    ];
    const camera = fitPlaces(stops, size);
    expect(camera.zoom).toBeGreaterThan(9);
    for (const stop of stops) {
      const p = toScreen(project(stop), camera, size);
      expect(p.x).toBeGreaterThan(50);
      expect(p.x).toBeLessThan(size.width - 50);
    }
    const middle = tweenCamera(
      { ...camera, x: 0.99 },
      { ...camera, x: 0.01 },
      0.5,
    );
    expect(middle.x).toBeLessThan(0.02);
    const tiles = screenTiles(camera, size);
    expect(tiles.some((t) => t.x === 0)).toBe(true);
    expect(
      tiles.every(
        (t) => t.x >= 0 && t.x < 2 ** t.z && t.y >= 0 && t.y < 2 ** t.z,
      ),
    ).toBe(true);
  });

  it("keeps overlaps selectable without pin jitter at high zoom", () => {
    const pins = [{ place: loc }, { place: loc }];
    const groups = pinGroups(pins, center, size);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toEqual(pins);
    expect(pinGroups([{ place: { lat: 0, lng: 0 } }], center, size)).toEqual(
      [],
    );
    expect(
      screenTiles(zoomAt(center, size, 99), size).every((t) => t.z <= 14),
    ).toBe(true);
    expect(Number.isFinite(fitPlaces([], size).zoom)).toBe(true);
  });
});
