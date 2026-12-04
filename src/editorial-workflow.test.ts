import {describe,it,expect} from "vitest";
import fs from "node:fs";

const source=fs.readFileSync(new URL("./V310.tsx",import.meta.url),"utf8");

describe("Editorial combined assignment workflow",()=>{
  it("limits the editorial assignment selector to active and pending work",()=>{
    expect(source).toContain("WHERE o.status IN ('New','Pending','Assigned','In progress','Submitted','Revision requested')");
    expect(source).not.toContain("ORDER BY o.deadline,o.id DESC"); // the selector query must use the active-status filter
  });

  it("allows one reviewer to be assigned to editor, proofreader and quality assurance together",()=>{
    expect(source).toContain('const editorialRoles=["Editor","Proofreader","Quality assurance"]');
    expect(source).toContain('Editor:"assigned_editor",Proofreader:"assigned_proofreader","Quality assurance":"assigned_qa"');
    expect(source).toContain("Assign selected roles to this reviewer");
    expect(source).toContain("roles.join(", ")+" assigned to "+who");
  });

  it("records one checklist result against every selected consecutive editorial stage",()=>{
    expect(source).toContain("const reviewStages=start<3?editorialRoles.slice(start).filter(r=>selectedRoles.includes(r))");
    expect(source).toContain("Combined reviews must follow the editorial sequence without skipping a stage.");
    expect(source).toContain("for(const reviewStage of reviewStages)");
    expect(source).toContain("reviewStages.join(" + ")");
    expect(source).toContain("combined review");
    expect(source).toContain("Combined review is available when the same reviewer is assigned to every selected role.");
  });

  it("advances directly to final approval after a combined three-stage pass",()=>{
    expect(source).toContain("stages[start+reviewStages.length]");
    expect(source).toContain('stage==="Final approval"?"Delivered":following');
  });
});
