import {describe,expect,it} from "vitest";
import {clockText,dateOptions,inlineDateLabel,parseCalendarInput,parseClock,readInlineDate,reminderInstant,type InlineDateValue} from "./inline-date";
import {mentionTrigger} from "./mention-trigger";

const instant=new Date("2026-12-25T11:14:00Z");
const zone="Asia/Shanghai";

describe("inline dates and alarms",()=>{
  it("offers an ordinary date and a distinct tomorrow alarm",()=>{
    const [today,tomorrow]=dateOptions("",instant,zone,"en");
    expect(today).toMatchObject({id:"2026-12-25",label:"Today"});
    expect(reminderInstant(today.value)).toBeNull();
    expect(tomorrow).toMatchObject({id:"2026-12-26",label:"Remind me",hint:"Tomorrow 9am"});
    expect(reminderInstant(tomorrow.value)).toBe(Date.parse("2026-12-26T01:00:00Z"));
    expect(inlineDateLabel(tomorrow.value,"en")).toBe("2026/12/26 9:00 AM");
    expect(dateOptions("tom",instant,zone,"en")[0].label).toBe("Tomorrow");
    expect(dateOptions("明天",instant,zone,"zh")[0].id).toBe("2026-12-26");
  });
  it("includes punctuation in date mentions without extending an ordinary link or email",()=>{
    expect(mentionTrigger(" @2027/1/3 8:30 PM")).toMatchObject({query:"2027/1/3 8:30 PM",kind:"date"});
    expect(mentionTrigger("foo@2027/1/3")).toBeNull();
    expect(mentionTrigger(" @Anna:")).toBeNull();
    for(const query of ["remind me tomorrow 9am","提醒我 明天 9am","reminder tomorrow at 9:00"]){
      const [row]=dateOptions(query,instant,zone,"en");
      expect(row.value.reminder).toBe(0);
      expect(reminderInstant(row.value)).toBe(Date.parse("2026-12-26T01:00:00Z"));
    }
    expect(dateOptions("in 15 minutes",instant,zone,"en")[0].value.start).toBe("2026-12-25T19:29:00+08:00");
    expect(dateOptions("AI",instant,zone,"en")).toEqual([]);
  });
  it("round-trips formats, ranges and common wall-clock inputs",()=>{
    expect(parseCalendarInput("02/03/2028","dmy","2027-01-01")).toBe("2028-03-02");
    expect(parseCalendarInput("02/03/2028","mdy","2027-01-01")).toBe("2028-02-03");
    expect(parseCalendarInput("February 29, 2027","full","2027-01-01")).toBeNull();
    expect(parseCalendarInput("2028年2月29日","ymd","2027-01-01")).toBe("2028-02-29");
    expect(parseClock("12am")).toBe("00:00");
    expect(parseClock("1:45 PM")).toBe("13:45");
    expect(parseClock("23:73")).toBeNull();
    expect(clockText("19:02","12")).toBe("7:02 PM");
    const range:InlineDateValue={start:"2027-12-20T07:30:00Z",end:"2027-12-20T17:00:00Z",clock:"24",timeZone:"UTC",format:"ymd"};
    expect(inlineDateLabel(range,"en")).toBe("2027/12/20 07:30 → 17:00");
    expect(inlineDateLabel({...range,clock:"hidden",format:"relative"},"en","2027-12-19")).toBe("Tomorrow");
  });
  it("day alarms use 9am wall time, shorter offsets use elapsed minutes across DST",()=>{
    const event:InlineDateValue={start:"2026-03-08T03:10:00-04:00",format:"full",clock:"12",timeZone:"America/New_York",reminder:15};
    expect(reminderInstant(event)).toBe(Date.parse("2026-03-08T06:55:00Z"));
    expect(reminderInstant({...event,reminder:1440})).toBe(Date.parse("2026-03-07T14:00:00Z"));
    expect(reminderInstant({...event,start:"2026-03-08T02:10:00-04:00"})).toBeNull();
    expect(readInlineDate({...event,timeZone:"Mars/Here"})).toBeNull();
    expect(readInlineDate({...event,reminder:-1})?.reminder).toBeUndefined();
    expect(readInlineDate({...event,start:"2026-03-08"})?.reminder).toBeUndefined();
  });
});
