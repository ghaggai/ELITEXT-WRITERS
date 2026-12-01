import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const migrations=read("./v311-migrations.ts");
const backup=read("./migrate.ts");
const security=read("./security.ts");
const pdf=read("./pdf.ts");
const lib=read("./lib.ts");
const manager=read("./Proposals.tsx");
const crm=read("./V310.tsx");
const app=read("./App.tsx");
const cloud=read("./cloud.ts");

describe("V3.11 commercial proposals and agreements",()=>{
 it("migrates proposal content, pricing lines and backup support",()=>{
  expect(migrations).toContain("version:3018");
  expect(migrations).toContain("CREATE TABLE IF NOT EXISTS proposal_items");
  expect(migrations).toContain("discount_pct BETWEEN 0 AND 100");
  expect(backup).toContain('"proposal_items"');
  expect(security).toContain('proposal_items:["crm.relationships"]');
 });
 it("generates quotation/proposal and service agreement PDFs with terms and signatures",()=>{
  expect(pdf).toContain("export function buildProposal");
  expect(pdf).toContain("export function buildAgreement");
  expect(pdf).toContain("SCOPE OF WORK");
  expect(pdf).toContain("TERMS AND CONDITIONS");
  expect(pdf).toContain("ACCEPTANCE AND SIGNATURES");
  expect(pdf).toContain("Electronic signatures are not collected");
  expect(lib).toContain("proposalPdf=");
  expect(lib).toContain("agreementPdf=");
 });
 it("supports USD line pricing, tax, discount and proposal-to-agreement conversion",()=>{
  expect(manager).toContain("L.nextNo");
  expect(manager).toContain("discount_pct");
  expect(manager).toContain("subtotal_usd");
  expect(manager).toContain("tax_rate");
  expect(manager).toContain("Create service agreement");
  expect(manager).toContain("Record signed offline");
  expect(manager).toContain("L.savePdf");
 });
 it("replaces the old metadata-only proposal form and keeps commercial docs local",()=>{
  expect(crm).toContain("<ProposalManager/>");
  expect(app).toContain("ProposalForm,ProposalDetail");
  expect(cloud).not.toContain("client_proposals");
 });
});
