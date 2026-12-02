import {describe,expect,it} from "vitest";
import {refundLedgerAllocation} from "./acct";

describe("refund ledger allocation",()=>{
 it("reduces client advances before receivables when refunding an overpayment",()=>{
  expect(refundLedgerAllocation(3000,2000,0)).toEqual({excessRefund:2000,receivableRefund:1000});
 });
 it("accounts for prior refunds against the original overpayment",()=>{
  expect(refundLedgerAllocation(1000,2000,1500)).toEqual({excessRefund:500,receivableRefund:500});
 });
 it("allocates ordinary refunds entirely against receivables",()=>{
  expect(refundLedgerAllocation(5000,0,0)).toEqual({excessRefund:0,receivableRefund:5000});
 });
});
