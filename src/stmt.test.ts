import {describe,it,expect} from "vitest";
import {parseCsv,parseDate,parseAmount,parseStatement,autoMatch} from "./stmt";
describe("statement import",()=>{
 it("parses dates the Kenyan way and others",()=>{expect(parseDate("12/01/2026")).toBe("2026-01-12");expect(parseDate("2026-01-12 14:33:10")).toBe("2026-01-12");expect(parseDate("12 Jan 2026")).toBe("2026-01-12");expect(parseDate("01/13/2026")).toBe("2026-01-13");expect(parseDate("31/02/2026")).toBeNull();expect(parseDate("x")).toBeNull()});
 it("parses amounts",()=>{expect(parseAmount("1,234.50")).toBe(123450);expect(parseAmount("KES 1 234.50")).toBe(123450);expect(parseAmount("(500.00)")).toBe(-50000);expect(parseAmount("-500")).toBe(-50000);expect(parseAmount("500.00 DR")).toBe(-50000);expect(parseAmount("")).toBeNull();expect(parseAmount("abc")).toBeNull()});
 it("handles quotes and delimiters",()=>{expect(parseCsv('a;b\n"x;1";2')[1]).toEqual(["x;1","2"]);expect(parseCsv('a,b\n"he said ""hi""",2')[1][0]).toBe('he said "hi"')});
 it("reads an M-Pesa style file (Paid in / Withdrawn)",()=>{const t='Receipt No.,Completion Time,Details,Paid In,Withdrawn,Balance\nQAB123,2026-01-12 10:00:00,Customer payment,"13,000.00",,"13,000.00"\nQAC456,2026-01-13 11:00:00,Pay to writer,,"3,000.00","10,000.00"';const r=parseStatement(t);expect(r.lines.map(l=>l.amount)).toEqual([1300000,-300000]);expect(r.lines[0].ref).toBe("QAB123");expect(r.lines[1].balance).toBe(1000000)});
 it("reads a bank file (Debit / Credit from the statement's view) and a single Amount column",()=>{const a=parseStatement("Date,Description,Debit,Credit\n01/02/2026,Fee,50.00,\n02/02/2026,Deposit,,900.00");expect(a.lines.map(l=>l.amount)).toEqual([-5000,90000]);const b=parseStatement("Date;Narrative;Amount\n2026-02-01;Fee;-50,00\n2026-02-02;Deposit;900,00");expect(b.lines.map(l=>l.amount)).toEqual([-5000,90000])});
 it("skips junk rows with a message and rejects files without headings",()=>{const r=parseStatement("Date,Amount\nbad,5\n2026-01-01,10");expect(r.lines).toHaveLength(1);expect(r.errors[0]).toMatch(/date/);expect(()=>parseStatement("foo,bar\n1,2")).toThrow(/column headings/)});
 it("auto-matches by amount, date window and reference; each ledger line once",()=>{
  const st=[{id:1,date:"2026-01-12",amount:1300000,ref:"QAB123",desc:""},{id:2,date:"2026-01-14",amount:-300000,ref:"",desc:""},{id:3,date:"2026-01-20",amount:777,ref:"",desc:""}];
  const lg=[{id:10,date:"2026-01-12",amount:1300000,memo:"Payment QAB123",number:"JE-1"},{id:11,date:"2026-01-13",amount:-300000,memo:"writer",number:"JE-2"},{id:12,date:"2026-03-01",amount:777,memo:"far",number:"JE-3"}];
  const r=autoMatch(st,lg);expect(r.pairs.map(p=>[p.stmt,p.ledger])).toEqual([[1,10],[2,11]]);expect(r.unmatched).toEqual([3])});
 it("does not guess between equally good candidates, but pairs interchangeable duplicates",()=>{
  const lg=[{id:1,date:"2026-01-01",amount:500,memo:"a",number:"1"},{id:2,date:"2026-01-01",amount:500,memo:"b",number:"2"}];
  const one=autoMatch([{id:9,date:"2026-01-01",amount:500,ref:"",desc:""}],lg);expect(one.pairs).toHaveLength(0);expect(one.ambiguous).toEqual([9]);
  const two=autoMatch([{id:8,date:"2026-01-01",amount:500,ref:"",desc:""},{id:9,date:"2026-01-01",amount:500,ref:"",desc:""}],lg);expect(two.pairs).toHaveLength(2);
  const ref=autoMatch([{id:9,date:"2026-01-01",amount:500,ref:"BBBB-9",desc:""}],[{...lg[0]},{...lg[1],memo:"paid bbbb-9"}]);expect(ref.pairs[0].ledger).toBe(2)});
});
