import {describe,it,expect} from "vitest";import {prepare} from "./ledger";
const A=[{id:1,code:"1010",ccy:"USD",active:1},{id:2,code:"1020",ccy:"KES",active:1},{id:3,code:"1100",ccy:"USD",active:1},{id:4,code:"4000",ccy:"USD",active:1},{id:5,code:"6100",ccy:null,active:1},{id:6,code:"9999",ccy:null,active:0}];
describe("ledger line preparation",()=>{
 it("USD entry converts at the entry rate and balances",()=>{const l=prepare([{a:"1100",dr:10000,ccy:"USD"},{a:"4000",cr:10000,ccy:"USD"}],130,A);expect(l[0].bd).toBe(1300000);expect(l[0].bd).toBe(l[1].bc)});
 it("Remitly: KES cash line against USD receivable balances",()=>{const l=prepare([{a:"1020",dr:Math.round(4000*130.5),ccy:"KES"},{a:"1100",cr:4000,ccy:"USD"}],130.5,A);expect(l[0].bd).toBe(l[1].bc);expect(l[0].od).toBe(522000)});
 it("absorbs tiny rounding on multi-line entries",()=>{const l=prepare([{a:"1100",dr:1003,ccy:"USD"},{a:"4000",cr:501,ccy:"USD"},{a:"4000",cr:502,ccy:"USD"}],130.3333,A);expect(l.reduce((s,x)=>s+x.bd-x.bc,0)).toBe(0)});
 it("rejects wrong currency for a fixed-currency account",()=>expect(()=>prepare([{a:"1010",dr:100,ccy:"KES"},{a:"6100",cr:100,ccy:"KES"}],130,A)).toThrow(/only accepts USD/));
 it("rejects unbalanced entries",()=>expect(()=>prepare([{a:"6100",dr:100,ccy:"KES"},{a:"1020",cr:90,ccy:"KES"}],130,A)).toThrow(/balance/));
 it("rejects lines with both sides, none, or inactive accounts",()=>{expect(()=>prepare([{a:"6100",dr:5,cr:5,ccy:"KES"},{a:"1020",cr:5,ccy:"KES"}],130,A)).toThrow();expect(()=>prepare([{a:"6100",ccy:"KES"},{a:"1020",cr:5,ccy:"KES"}],130,A)).toThrow();expect(()=>prepare([{a:"9999",dr:5,ccy:"KES"},{a:"1020",cr:5,ccy:"KES"}],130,A)).toThrow(/inactive/)});
 it("needs two lines",()=>expect(()=>prepare([{a:"6100",dr:5,ccy:"KES"}],130,A)).toThrow());
});
