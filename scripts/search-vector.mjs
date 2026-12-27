// A generated column is maintained across all writers. Older installations
// can still use their expression index until the next migration. A nullable
// column made by db push alone is not a valid source of search results.
export async function pageSearchVector(prisma) {
  const generated = await prisma.$queryRaw`
    SELECT 1 FROM pg_attribute
    WHERE attrelid = '"Page"'::regclass
      AND attname = 'searchVector' AND attgenerated = 's'
  `;
  return generated.length
    ? { indexName: "Page_searchVector_idx", expression: '"searchVector"' }
    : {
        indexName: "Page_searchText_idx",
        expression: `to_tsvector('english', coalesce("searchText", "title"))`,
      };
}
