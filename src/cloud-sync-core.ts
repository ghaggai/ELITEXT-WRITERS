/** Deterministic conflict policy for the V3.11 offline-first sync adapter. */
export type SyncDecision =
 | { action:"create"; reason:"no-cloud-mapping" }
 | { action:"push"; reason:"remote-unchanged"; expectedRemoteVersion:number }
 | { action:"pull"; reason:"local-unchanged"; remoteVersion:number }
 | { action:"conflict"; reason:"both-sides-changed"; localVersion:number; remoteVersion:number }
 | { action:"noop"; reason:"both-sides-unchanged"; remoteVersion:number };
export interface SyncComparison { cloudId:string|null; localVersion:number; baseRemoteVersion:number|null; remoteVersion:number|null; localChanged:boolean }
export function decideSync(input:SyncComparison):SyncDecision {
 if(!input.cloudId)return {action:"create",reason:"no-cloud-mapping"};
 if(!Number.isSafeInteger(input.localVersion)||input.localVersion<1)throw new Error("Local record version must be a positive safe integer.");
 if(input.remoteVersion==null||input.baseRemoteVersion==null)throw new Error("A mapped record requires last-synced and current cloud versions.");
 if(!Number.isSafeInteger(input.remoteVersion)||input.remoteVersion<1||!Number.isSafeInteger(input.baseRemoteVersion)||input.baseRemoteVersion<1)throw new Error("Cloud record versions must be positive safe integers.");
 const remoteChanged=input.remoteVersion!==input.baseRemoteVersion;
 if(input.localChanged&&remoteChanged)return {action:"conflict",reason:"both-sides-changed",localVersion:input.localVersion,remoteVersion:input.remoteVersion};
 if(input.localChanged)return {action:"push",reason:"remote-unchanged",expectedRemoteVersion:input.baseRemoteVersion};
 if(remoteChanged)return {action:"pull",reason:"local-unchanged",remoteVersion:input.remoteVersion};
 return {action:"noop",reason:"both-sides-unchanged",remoteVersion:input.remoteVersion};
}
export function validateCloudId(value:unknown):value is string{return typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)}
/** Serialise only fields approved for the initial cloud tranche. */
export function cloudRecordPayload(entity:"client"|"service"|"lead"|"order",row:Record<string,unknown>,organizationId:string,updatedBy:string):Record<string,unknown>{
 const output:Record<string,unknown>={organization_id:organizationId,updated_by:updatedBy};
 const fields={client:["name","email","phone","whatsapp","country","city","type","status","onboarded","notes","created_at"],service:["name","description","category","unit","active"],lead:["number","name","company","email","phone","whatsapp","country","source","est_value_cents","stage","owner","next_follow_up","notes","lost_reason","created_at"],order:["number","title","pages","deadline","priority","status","created_at"]} as const;
 for(const field of fields[entity])if(Object.prototype.hasOwnProperty.call(row,field)){const target=field==="type"?"client_type":field==="onboarded"?"onboarded_on":field==="number"?(entity==="lead"?"lead_number":"order_number"):field==="est_value_cents"?"estimated_value_cents":field==="owner"?"owner_label":field;output[target]=entity==="service"&&field==="active"?Boolean(Number(row[field])):entity==="client"&&field==="onboarded"&&!row[field]?null:row[field]}
 if(entity==="lead"){if(row.service_cloud_id)output.service_id=row.service_cloud_id;if(row.client_cloud_id)output.converted_client_id=row.client_cloud_id}else if(entity==="order"){if(row.client_cloud_id)output.client_id=row.client_cloud_id;if(row.service_cloud_id)output.service_id=row.service_cloud_id;if(row.service_name)output.service_name_snapshot=row.service_name}
 if(entity==="client"&&Number(row.archived)===1)output.deleted_at=row.archived_at||row.updated_at||row.created_at||new Date().toISOString();
 return output;
}