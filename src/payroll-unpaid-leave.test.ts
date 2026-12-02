import {describe,it,expect} from "vitest";
import {approvedUnpaidLeaveDays,prorate,DEFAULT_PARAMS,validateParams} from "./payroll";
import fs from "node:fs";

describe("shared unpaid leave payroll policy",()=>{
 it("counts approved unpaid weekdays only and clips them to the employed period",()=>{
  const days=approvedUnpaidLeaveDays("2026-12-01","2026-12-31",[
   {from_date:"2026-11-30",to_date:"2026-12-04",status:"Approved",leave_type:"Unpaid"},
   {from_date:"2026-12-05",to_date:"2026-12-07",status:"Approved",leave_type:"Unpaid"},
   {from_date:"2026-12-08",to_date:"2026-12-09",status:"Pending",leave_type:"Unpaid"},
   {from_date:"2026-12-10",to_date:"2026-12-11",status:"Approved",leave_type:"Annual"}
  ]);
  expect(days).toBe(5);\n  expect(approvedUnpaidLeaveDays("2026-12-01","2026-12-31",[{from_date:"2026-12-14",to_date:"2026-12-14",status:"Approved",leave_type:"Custom unpaid",is_paid:0}])).toBe(1);
 });
 it("deducts unpaid weekdays from the employed working-day fraction after salary proration",()=>{
  const result=prorate({period:"2026-12",start:"2026-12-01",end:null,comps:[{from:"2026-01-01",basic:300000,allow:30000}],basis:"calendar",unpaidDays:5});
  expect(result.basic).toBe(234783);
  expect(result.allow).toBe(23478);
  expect(result.unpaidDays).toBe(5);
  expect(result.partial).toBe(true);
 });
 it("keeps the shared default policy explicit and validated",()=>{
  expect(DEFAULT_PARAMS.prorationBasis).toBe("calendar");
  expect(DEFAULT_PARAMS.deductUnpaidLeave).toBe(true);
  expect(validateParams({...DEFAULT_PARAMS,prorationBasis:"invalid" as any})).toMatch(/Proration basis/);
 });
 it("server revalidates unpaid leave independently of the browser payload",()=>{
  const migration=fs.readFileSync(new URL("../supabase/migrations/20261202203000_payroll_unpaid_leave_parity.sql",import.meta.url),"utf8");
  expect(migration).toContain("l.leave_type='Unpaid'");
  expect(migration).toContain("l.status='Approved'");
  expect(migration).toContain("v_expected_basic:=v_expected_basic*(v_employed_workdays-v_unpaid_days)/v_employed_workdays");
  expect(migration).toContain("coalesce((v_params->>'deductUnpaidLeave')::boolean,true)");
 });
});
