import { redirect } from "next/navigation";
import { viewHref } from "@/lib/database-navigation";

/** Hard reloads and bookmarks open the document even without a primary pane. */
export default async function PeekLink({ params, searchParams }: {
  params: Promise<{ slug: string; peekId: string }>;
  searchParams: Promise<{ pv?: string | string[] }>;
}) {
  const { slug, peekId } = await params;
  const { pv } = await searchParams;
  redirect(typeof pv === "string" && pv ? viewHref(slug, peekId, pv) : "/w/" + encodeURIComponent(slug) + "/" + encodeURIComponent(peekId));
}
