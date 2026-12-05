import {describe,it,expect} from "vitest";
import fs from "node:fs";

// These cloud tables have composite primary keys and no "id" column, so every
// paginated read of them must name its own tie-break column.
const NO_ID_COLUMN=["elitext_calendar_reporting_lines","elitext_devices","elitext_local_id_map","elitext_member_permissions","elitext_member_profiles","elitext_memberships","elitext_order_instructions","elitext_order_workflows","elitext_owner_profiles"];

describe("cloud pagination tie-break columns",()=>{
 const calls=fs.readFileSync("src/cloud.ts","utf8").split("\n").filter(line=>line.includes("apiPaged(\"/rest/v1/"));
 it("never orders a table without an id column by id",()=>{
  expect(calls.length).toBeGreaterThan(20);
  for(const line of calls)for(const table of NO_ID_COLUMN){
   const start=line.indexOf("apiPaged(\"/rest/v1/"+table+"?");
   if(start<0)continue;
   const call=line.slice(start);
   expect(call.slice(0,call.indexOf(",token")+60),table).toMatch(/,token,"(user_id|order_id|device_id|manager_user_id,subordinate_user_id)"\)/);
  }
 });
});
