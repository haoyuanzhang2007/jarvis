-- Page.content remains the canonical exchange / backup format. This is a
-- transactionally maintained read projection, including for non-editor writers.
CREATE SEQUENCE "DocumentRevision";
CREATE TABLE "DocumentIndex" (
  "pageId" text PRIMARY KEY REFERENCES "Page"(id) ON UPDATE CASCADE ON DELETE CASCADE,
  revision bigint NOT NULL,
  root jsonb NOT NULL,
  directory jsonb NOT NULL,
  "blockCount" integer NOT NULL
);
CREATE TABLE "DocumentPart" (
  "pageId" text NOT NULL REFERENCES "DocumentIndex"("pageId") ON UPDATE CASCADE ON DELETE CASCADE,
  part integer NOT NULL,
  body jsonb NOT NULL,
  PRIMARY KEY ("pageId", part)
);

CREATE FUNCTION jarvis_index_document(pid text, value jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  blocks jsonb := value->'content';
  n integer;
  entries jsonb;
BEGIN
  IF value->>'type' = 'doc' AND jsonb_typeof(blocks) = 'array' THEN
    n := jsonb_array_length(blocks);
  END IF;
  IF n IS NULL OR n < 256 THEN
    DELETE FROM "DocumentIndex" WHERE "pageId" = pid;
    RETURN;
  END IF;
  -- Preserve outline nodes, interactive embeds and the final caret position.
  -- Store [id, width hint] for plain rows. Negative hints denote inline math.
  -- No text, equation source or rich marks from deferred rows enter the index.
  WITH rows AS (
    SELECT b, i, b#>>'{attrs,id}' AS id
    FROM jsonb_array_elements(blocks) WITH ORDINALITY t(b,i)
  ), classified AS (
    SELECT *, CASE WHEN i > 128 AND i < n AND b->>'type' = 'paragraph'
      AND jsonb_typeof(b#>'{attrs,id}') = 'string' AND id <> ''
      AND coalesce(b#>>'{attrs,indent}', '0') IN ('0','')
      AND coalesce(b#>>'{attrs,blockColor}', '') = ''
      AND coalesce(b->'marks','[]') = '[]'
      AND jsonb_typeof(b->'content') = 'array'
      THEN CASE WHEN b->'content' <> '[]' AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(b->'content') c
        WHERE coalesce(c->>'type','') NOT IN ('text','hardBreak','inlineMath')
          OR (c->>'type' = 'inlineMath' AND (length(coalesce(c#>>'{attrs,latex}','')) NOT BETWEEN 1 AND 2048
                OR coalesce(c->'marks','[]') <> '[]'))
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c->'marks')='array'
                       THEN c->'marks' ELSE '[]' END) m
            WHERE coalesce(m->>'type','') NOT IN ('italic','bold','underline','strike','code','highlight','textStyle'))
      ) THEN jsonb_build_array(id,
            (CASE WHEN b->'content' @> '[{"type":"inlineMath"}]' THEN -1 ELSE 1 END) *
            (1 + (SELECT coalesce(sum(length(c->>'text') + octet_length(c->>'text')),0)
                  FROM jsonb_array_elements(b->'content') c WHERE c->>'type'='text')))
        END END AS slot
    FROM rows
  )
  SELECT CASE WHEN count(DISTINCT id)=n AND count(slot)>0
      THEN jsonb_agg(coalesce(slot,b) ORDER BY i) FILTER (WHERE i>128) END
    INTO entries FROM classified;
  IF entries IS NULL THEN
    DELETE FROM "DocumentIndex" WHERE "pageId" = pid;
    RETURN;
  END IF;
  INSERT INTO "DocumentIndex" ("pageId", revision, root, directory, "blockCount")
    VALUES (pid, nextval('"DocumentRevision"'), value - 'content', entries, n)
    ON CONFLICT ("pageId") DO UPDATE SET revision=excluded.revision, root=excluded.root,
      directory=excluded.directory, "blockCount"=excluded."blockCount";
  INSERT INTO "DocumentPart" ("pageId", part, body)
    SELECT pid, ((i-1)/128)::int, jsonb_agg(b ORDER BY i)
    FROM jsonb_array_elements(blocks) WITH ORDINALITY AS t(b,i) GROUP BY 2
    ON CONFLICT ("pageId",part) DO UPDATE SET body=excluded.body
      WHERE "DocumentPart".body IS DISTINCT FROM excluded.body;
  DELETE FROM "DocumentPart" WHERE "pageId"=pid AND part > (n-1)/128;
END $$;

CREATE FUNCTION jarvis_sync_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.content IS NOT DISTINCT FROM NEW.content THEN RETURN NULL; END IF;
  PERFORM jarvis_index_document(NEW.id, NEW.content);
  RETURN NULL;
END $$;

CREATE TRIGGER jarvis_document_write AFTER INSERT OR UPDATE OF content ON "Page"
  FOR EACH ROW EXECUTE FUNCTION jarvis_sync_document();
-- Lock each backfill row against a concurrent rewrite. Do not touch updatedAt.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id, content FROM "Page"
    WHERE CASE WHEN jsonb_typeof(content->'content')='array'
      THEN jsonb_array_length(content->'content') >= 256 ELSE false END FOR UPDATE
  LOOP PERFORM jarvis_index_document(r.id, r.content); END LOOP;
END $$;
