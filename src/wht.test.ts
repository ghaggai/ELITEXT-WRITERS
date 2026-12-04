import {describe,it,expect} from "vitest";
import {whtFor,WHT_DEFAULT as P,defaultCat,validateWht,whtFromRows,whtRows,fiveWorkingDaysAfter} from "./wht";
import {nextDate,addMonths} from "./calc";
const K=(n:number)=>Math.round(n*100);
describe("contractor withholding tax",()=>{
 it("resident professional fees 5% above the monthly threshold",()=>expect(whtFor("prof",P,K(30000),K(30000),0).wht).toBe(K(1500)));
 it("exempt at or below KES 24,000 in the month",()=>{expect(whtFor("prof",P,K(24000),K(24000),0).wht).toBe(0);expect(whtFor("prof",P,K(24001),K(24001),0).wht).toBe(120005)});
 it("a later payment that pushes the month over the threshold catches up",()=>{const a=whtFor("prof",P,K(15000),K(15000),0);expect(a.wht).toBe(0);const b=whtFor("prof",P,K(15000),K(30000),a.wht);expect(b.wht).toBe(K(1500))});
 it("second payment in a month only withholds the remainder",()=>expect(whtFor("prof",P,K(10000),K(40000),K(1500)).wht).toBe(K(500)));
 it("contractual 3% and non-resident 20% (no threshold)",()=>{expect(whtFor("contract",P,K(100000),K(100000),0).wht).toBe(K(3000));expect(whtFor("nonres",P,K(5000),K(5000),0).wht).toBe(K(1000))});
 it("not subject / switched off",()=>{expect(whtFor("none",P,K(90000),K(90000),0).wht).toBe(0);expect(whtFor("prof",{...P,on:false},K(90000),K(90000),0).wht).toBe(0)});
 it("default treatment follows the recorded classification",()=>{expect(defaultCat("Freelance writer")).toBe("prof");expect(defaultCat("Independent contractor")).toBe("prof");expect(defaultCat("Salaried employee")).toBe("none");expect(defaultCat("Employee paid per page")).toBe("none")});
 it("params validate and round-trip",()=>{expect(validateWht(P)).toBe("");expect(validateWht({...P,prof:120})).toMatch(/rate/);expect(whtFromRows(whtRows(P).map(([key,value])=>({key,value})))).toEqual(P)});
 it("ignores obsolete monthly dueDay settings when restoring older tax parameter rows",()=>{expect(whtFromRows([{key:"dueDay",value:"20"},{key:"prof",value:"6"}])).toEqual({...P,prof:6})});
 it("deadline is five working days after deduction, skipping weekends",()=>expect(fiveWorkingDaysAfter("2026-06-05",new Set())).toBe("2026-06-12"));
 it("deadline skips configured public holidays as well as weekends",()=>expect(fiveWorkingDaysAfter("2026-06-05",new Set(["2026-06-09"]))).toBe("2026-06-15"));
 it("rejects invalid dates",()=>expect(()=>fiveWorkingDaysAfter("2026-02-31",new Set())).toThrow(/valid deduction date/));
 it("recurring date helpers",()=>{expect(addMonths("2026-01-31",1)).toBe("2026-02-28");expect(nextDate("2026-03-15","Monthly")).toBe("2026-04-15");expect(nextDate("2026-03-15","Weekly")).toBe("2026-03-22");expect(nextDate("2026-03-15","Quarterly")).toBe("2026-06-15");expect(nextDate("2026-03-15","Yearly")).toBe("2027-03-15")});
});
