import { Suspense } from "react";
import Screen from "../../../[pageId]/page";
import PageSkeleton from "@/components/page-skeleton";

/** Keep the full page route's read scope, live editor, comments, and database.
 * peekId is a separate segment so the first page retains its own pageId. */
export default async function PeekRoute({ params }: {
  params: Promise<{ slug: string; peekId: string }>;
}) {
  const { slug, peekId } = await params;
  return <Suspense key={peekId} fallback={<PageSkeleton />}>
    <Screen params={Promise.resolve({ slug, pageId: peekId })} />
  </Suspense>;
}
