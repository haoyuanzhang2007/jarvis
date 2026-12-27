import { parseGeo, type GeoValue } from "./geo";

/** The pin limit applies after view filters, search and ordering. */
export const MAX_PINS = 100;
export type PlaceField = { id: string; type: string; name: string };
export type PlaceRecord = {
  id: string;
  title: string;
  propertyValues: ReadonlyArray<{ propertyId: string; value: unknown }>;
};
export type MapPin<R extends PlaceRecord = PlaceRecord> = {
  row: R;
  place: GeoValue;
};

export function mapField<T extends PlaceField>(
  properties: readonly T[],
  selected?: string,
) {
  return (
    properties.find(
      (field) => field.type === "PLACE" && field.id === selected,
    ) ?? properties.find((field) => field.type === "PLACE")
  );
}

export function mapPins<R extends PlaceRecord>(
  rows: readonly R[],
  field?: PlaceField,
) {
  const pins: MapPin<R>[] = [];
  const missing: R[] = [];
  const extra: R[] = [];
  for (const row of rows) {
    const value =
      field &&
      row.propertyValues.find((cell) => cell.propertyId === field.id)?.value;
    const position = parseGeo(value);
    if (!position.ok) missing.push(row);
    else if (pins.length >= MAX_PINS) extra.push(row);
    else pins.push({ row, place: position.value });
  }
  return { pins, missing, extra };
}
