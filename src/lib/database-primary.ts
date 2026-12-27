/** Imported databases may predate the explicit primary flag. In that case
 * use the original first column. A reorder must not change a marked title. */
export function primaryColumn<T extends { config?: unknown }>(properties: readonly T[]): T | undefined {
  return properties.find(({ config }) =>
    Boolean(config && typeof config === "object" && "primary" in config && config.primary === true),
  ) ?? properties[0];
}
