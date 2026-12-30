import { supportsDesktopServices } from "@/lib/desktop-host";
import { localMode, localRequest } from "@/lib/local-mode";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { readJsonBody, bodyReadError } from "@/lib/body-limit";
import { command, driveCommand } from "@/server/onedrive/service";

export const runtime = "nodejs";
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const deny = () => reply({ issue: "access" }, 403);
export async function POST(request: Request) {
  const h = request.headers;
  if (
    !supportsDesktopServices() ||
    !localMode() ||
    !localRequest(h) ||
    h.get("origin") !== "http://" + h.get("host") ||
    h.get("x-jarvis-sync") !== "onedrive" ||
    h.get("content-type")?.split(";")[0] !== "application/json"
  )
    return deny();
  const user = await getCurrentUser();
  if (!user) return deny();
  let raw;
  try {
    raw = await readJsonBody(request, 128 * 1024);
  } catch (e) {
    return bodyReadError(e);
  }
  const parsed = command.safeParse(raw);
  if (!parsed.success) return reply({ issue: "invalid" }, 400);
  const { workspaceId } = parsed.data;
  const workspace = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
      ownerId: user.id,
      members: { some: { userId: user.id, role: "OWNER" } },
    },
    select: { slug: true, name: true },
  });
  if (!workspace) return deny();
  try {
    return reply(
      await driveCommand(
        {
          workspaceId,
          userId: user.id,
          slug: workspace.slug,
          name: workspace.name,
        },
        parsed.data,
      ),
    );
  } catch {
    return reply({ issue: "locked" }, 409);
  }
}
