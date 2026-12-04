import {describe,it,expect} from "vitest";import {totals,lineTotal,invStatus,addDays,isOverpay,fmtNo} from "./calc";
describe("billing",()=>{
 it("per-page example = $305",()=>{expect(totals([{qty:20,rate:10,disc:0},{qty:15,rate:5,disc:0},{qty:10,rate:3,disc:0}],0,0).total).toBe(305)});
 it("line discount",()=>expect(lineTotal(10,10,10)).toBe(90));
 it("invoice discount + commercial price uplift",()=>{const t=totals([{qty:10,rate:10,disc:0}],10,10);expect(t.net).toBe(90);expect(t.tax).toBe(9);expect(t.total).toBe(99)});
 it("30% commercial price uplift is included in gross revenue",()=>{const t=totals([{qty:10,rate:10,disc:0}],0,30);expect(t.net).toBe(100);expect(t.tax).toBe(30);expect(t.total).toBe(130);expect(t.net+t.tax).toBe(t.total)});
 it("float safety",()=>expect(lineTotal(3,0.1,0)).toBe(0.3));
 it("statuses",()=>{const b={status:"sent",total:100,paid:0,due_date:"2026-01-10"};
  expect(invStatus(b,"2026-01-05")).toBe("Sent");expect(invStatus(b,"2026-02-01")).toBe("Overdue");
  expect(invStatus({...b,paid:40},"2026-01-05")).toBe("Partially Paid");expect(invStatus({...b,paid:100},"2026-02-01")).toBe("Paid");
  expect(invStatus({...b,status:"draft"})).toBe("Draft");expect(invStatus({...b,status:"cancelled"})).toBe("Cancelled")});
 it("multi-instalment paid",()=>expect(invStatus({status:"sent",total:100,paid:40+60,due_date:"2099-01-01"})).toBe("Paid"));
 it("overpayment flag",()=>{expect(isOverpay(100,100)).toBe(false);expect(isOverpay(100,100.01)).toBe(true)});
 it("dates & numbers",()=>{expect(addDays("2026-02-27",3)).toBe("2026-03-02");expect(fmtNo("ELX",2026,7)).toBe("ELX-2026-0007")});
});
import {payShow,methodKey,unitLabel,METHODS} from "./calc";
describe("v2 helpers",()=>{
 it("payShow",()=>{expect(payShow("both")).toEqual({wise:true,remitly:true});expect(payShow("wise")).toEqual({wise:true,remitly:false});expect(payShow("remitly")).toEqual({wise:false,remitly:true});expect(payShow("none")).toEqual({wise:false,remitly:false})});
 it("method keys",()=>{expect(methodKey(METHODS[1][1])).toBe("remitly");expect(methodKey(METHODS[0][1])).toBe("wise");expect(methodKey(undefined)).toBe("wise")});
 it("units",()=>{expect(unitLabel(1,"page")).toBe("page");expect(unitLabel(20,"page")).toBe("pages");expect(unitLabel(1,"fixed")).toBe("fixed fee")});
});
describe("write-offs",()=>{
 const b={status:"sent",total:100,paid:0,due_date:"2026-01-10"};
 it("fully written off unpaid",()=>expect(invStatus({...b,wo:100},"2026-02-01")).toBe("Written Off"));
 it("partly paid then written off",()=>expect(invStatus({...b,paid:40,wo:60},"2026-02-01")).toBe("Written Off"));
 it("partial write-off leaves balance",()=>{expect(invStatus({...b,wo:30},"2026-02-01")).toBe("Overdue");expect(invStatus({...b,paid:40,wo:30},"2026-01-05")).toBe("Partially Paid")});
 it("paid beats write-off",()=>expect(invStatus({...b,paid:100},"2026-02-01")).toBe("Paid"));
});
import {toCents,kes,earnCents,canMove,isLate} from "./calc";
describe("writer earnings",()=>{
 it("per-writer rates (spec example)",()=>{expect(earnCents(10,toCents(300))).toBe(300000);expect(kes(earnCents(10,toCents(450)))).toBe("KES 4,500.00")});
 it("bonus and part pages",()=>{expect(earnCents(10.5,toCents(300),toCents(200))).toBe(335000)});
 it("workflow",()=>{expect(canMove("New","Approved")).toBe(false);expect(canMove("Submitted","Approved")).toBe(true);expect(canMove("In progress","Submitted")).toBe(true);expect(canMove("Delivered","Cancelled")).toBe(false);expect(canMove("Approved","Cancelled")).toBe(false)});
 it("late flag",()=>{expect(isLate({deadline:"2026-01-01",status:"In progress"},"2026-02-01")).toBe(true);expect(isLate({deadline:"2026-01-01",status:"Delivered"},"2026-02-01")).toBe(false)});
});
