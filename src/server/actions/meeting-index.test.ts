import { describe, expect, it, vi, beforeEach } from "vitest";
const h = vi.hoisted(() => ({ access: vi.fn(), notes: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "lin" }) }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceAccess: h.access }));
vi.mock("@/server/queries/meeting-index", () => ({ meetingIndex: h.notes }));
import { meetingLinksAction } from "./meeting-index";
beforeEach(() => vi.resetAllMocks());
describe("meeting shortcuts", () => {
  it.each([0, 1.5, NaN, 101])("rejects invalid limits (%s)", async (n) => {
    expect(await meetingLinksAction("ws", n)).toHaveProperty("error");
    expect(h.access).not.toHaveBeenCalled();
  });
  it.each([null, { role: "GUEST" }, { role: "UNKNOWN" }])(
    "rejects unauthorized requests",
    async (access) => {
      h.access.mockResolvedValue(access);
      expect(await meetingLinksAction("ws", 10)).toHaveProperty("error");
      expect(h.notes).not.toHaveBeenCalled();
    },
  );
  it("returns only minimal navigation fields", async () => {
    h.access.mockResolvedValue({ role: "OWNER" });
    const item = { id: "page", title: "Lab", icon: null };
    h.notes.mockResolvedValue([{ ...item, speakers: ["Lin"], duration: 43 }]);
    expect(await meetingLinksAction("ws", 20)).toEqual({ items: [item] });
    expect(h.access).toHaveBeenCalledWith("lin", "ws");
    expect(h.notes).toHaveBeenCalledWith("ws", 20);
  });
});
