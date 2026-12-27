import { it, expect } from "vitest";
import { commentDates } from "./comment-date";
import { parseCommentBody, parseCommentMentionTarget, commentMentionedUserIds } from "./comment-body";
import { displayComment } from "./comment-draft";

const late = new Date(2026, 11, 25, 23, 59);
it("resolves dates locally without mentioning a user or creating an assistant job", () => {
  const dates = commentDates("", "en", late);
  expect(dates.map(x => x.id)).toEqual(["date-2026-12-25", "date-2026-12-29T15:00"]);
  const token = dates[1].token;
  expect(displayComment(token).references).toHaveLength(1);
  expect(commentMentionedUserIds(token)).toEqual([]);
  expect(parseCommentBody(token)[0]).toMatchObject({type:"mention",id:"date:2026-12-29T15:00"});
  expect(parseCommentMentionTarget("date:2026-12-29T15:00")).toEqual({ kind:"date",id:"2026-12-29T15:00" });
  expect(parseCommentMentionTarget("date:2027-02-29").kind).not.toBe("date");
  expect(parseCommentMentionTarget("date:2027-02-28T24:00").kind).not.toBe("date");
});
it("handles a new year, Wednesday searches, and both Chinese and English", () => {
  const end = new Date(2026, 11, 31, 22);
  expect(commentDates("明天", "zh", end)[0].id).toBe("date-2027-01-01");
  expect(commentDates("next Wednesday 12am", "en", end)[0].id).toBe("date-2027-01-06T00:00");
  expect(commentDates("2027-01-12 12:15pm", "en", end)[0].id).toBe("date-2027-01-12T12:15");
  expect(commentDates("周一 14:03", "zh", end)[0].id).toBe("date-2027-01-04T14:03");
  expect(commentDates("agent", "zh", end)).toEqual([]);
});
