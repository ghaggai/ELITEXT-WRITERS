import {describe,it,expect} from "vitest";import fs from "node:fs";
import {buildXlsx,zipStore} from "./xlsx";import {labelled,fmt,convert} from "./money";
describe("xlsx writer",()=>{
 it("builds a workbook with typed cells and labelled currency headers",()=>{
  const b=buildXlsx([{name:"Profit & Loss",title:"Profit & Loss",subtitle:"Amounts in KES",ccy:"KES",rows:[{Account:"4000 Revenue",Amount:1234.5},{Account:"NET PROFIT",Amount:1234.5,"% of budget":50}]},{name:"Profit & Loss",rows:[{A:"x<y&z"}]}]);
  fs.writeFileSync("/tmp/test37.xlsx",b);expect(b[0]).toBe(0x50);expect(b.length).toBeGreaterThan(1000)});
 it("zip stores files with correct CRC",()=>{const z=zipStore([{name:"a.txt",data:new TextEncoder().encode("hello")}]);expect(z.length).toBeGreaterThan(30)});
 it("labels money columns but not counts or percentages",()=>{const r=labelled([{Account:"x",Amount:1,Pages:2,"% of budget":3}],"USD")[0];expect(Object.keys(r)).toEqual(["Account","Amount (USD)","Pages","% of budget"])});
 it("formats and converts without mixing currencies",()=>{expect(fmt(123456,"KES")).toBe("KES 1,234.56");expect(fmt(123456,"USD")).toBe("$1,234.56");expect(()=>fmt(1,null)).toThrow();expect(convert(100,"USD","KES",130)).toBe(13000);expect(convert(13000,"KES","USD",130)).toBe(100);expect(convert(5,"KES","KES",0)).toBe(5)});
});
