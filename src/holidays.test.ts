import {describe,it,expect} from "vitest";
import {easter,standardHolidays,workingDays,calendarDays} from "./holidays";
describe("public holidays",()=>{
 it("computes Easter correctly",()=>{expect(easter(2024)).toBe("2024-03-31");expect(easter(2025)).toBe("2025-04-20");expect(easter(2026)).toBe("2026-04-05");expect(easter(2027)).toBe("2027-03-28")});
 it("builds the standard list with Good Friday and Easter Monday from Easter",()=>{const l=standardHolidays(2026);const d=(n:string)=>l.find(h=>h.name===n)!;expect(d("Good Friday").date).toBe("2026-04-03");expect(d("Easter Monday").date).toBe("2026-04-06");expect(l).toHaveLength(10)});
 it("moves a Sunday holiday to the next free Monday (Christmas on a Sunday pushes past Boxing Day)",()=>{
  const l=standardHolidays(2022),x=l.find(h=>h.name==="Christmas Day")!;expect(x.observed).toBe("2022-12-27"); // 25th is Sunday, 26th is Boxing Day
  const j=standardHolidays(2027).find(h=>h.name==="Madaraka Day")!;expect(j.observed).toBeUndefined();
  const n=standardHolidays(2023).find(h=>h.name==="New Year's Day")!;expect(n.date).toBe("2023-01-01");expect(n.observed).toBe("2023-01-02")});
 it("counts working and calendar days",()=>{const h=new Set(["2026-05-01"]);expect(workingDays("2026-04-27","2026-05-01",h)).toBe(4);expect(workingDays("2026-05-02","2026-05-03",h)).toBe(0);expect(calendarDays("2026-02-01","2026-02-28")).toBe(28);expect(calendarDays("2026-02-02","2026-02-01")).toBe(0)});
});
