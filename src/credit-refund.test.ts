import {describe,expect,it} from "vitest";
import {creditAllowance,creditNoteTotals,refundableAmount,validCreditLine,validRefundAmount} from "./CreditRefund";

describe("desktop credit note validation",()=>{
 it("limits a credit line to a positive quantity no greater than the original quantity",()=>{
  expect(validCreditLine({description:"Editing",qty:1,originalQty:2,rate:10,disc:0})).toBe(true);
  expect(validCreditLine({description:"Editing",qty:0,originalQty:2,rate:10,disc:0})).toBe(false);
  expect(validCreditLine({description:"Editing",qty:3,originalQty:2,rate:10,disc:0})).toBe(false);
  expect(validCreditLine({description:" ",qty:1,originalQty:2,rate:10,disc:0})).toBe(false);
 });
 it("calculates discounted credit lines and tax without exceeding the invoice allowance",()=>{
  const result=creditNoteTotals([{qty:2,rate:50,disc:10}],16);
  expect(result.sub).toBe(90);
  expect(result.tax).toBe(14.4);
  expect(result.total).toBe(104.4);
  expect(creditAllowance(250,80)).toBe(170);
  expect(creditAllowance(250,300)).toBe(0);
 });
});

describe("desktop refund validation",()=>{
 it("subtracts earlier refunds from the original payment",()=>{
  expect(refundableAmount(100,25)).toBe(75);
  expect(refundableAmount(100,120)).toBe(0);
 });
 it("rejects zero, negative, over-refunds and accepts valid partial refunds",()=>{
  expect(validRefundAmount(0,100)).toBe(false);
  expect(validRefundAmount(-1,100)).toBe(false);
  expect(validRefundAmount(100.01,100)).toBe(false);
  expect(validRefundAmount(40,100)).toBe(true);
 });
});
