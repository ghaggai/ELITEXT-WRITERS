export const CLIENT_INTERACTION_SYNC_TRIGGER = `CREATE TRIGGER IF NOT EXISTS trg_client_interaction_sync_outbox AFTER INSERT ON client_interactions BEGIN INSERT INTO sync_outbox(event_id,entity_type,entity_id,payload_json) SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),'client_interaction',CAST(NEW.id AS TEXT),json_object('client_code',c.client_code,'kind',NEW.kind,'channel',NEW.channel,'subject',NEW.subject,'detail',NEW.detail,'by_user',NEW.by_user,'created_at',NEW.created_at) FROM clients c WHERE c.id=NEW.client_id; END`;

/** Durable snapshots of local finance, HR, payroll and order-instruction changes. */
const sharedSyncTrigger=(table:string,entity:string,columns:string[],key="id",parent?:string,when?:string)=>{
 const pairs=columns.map(c=>"'"+c+"',NEW."+c).join(",");
 const parentValue=parent?"CAST(NEW."+parent+" AS TEXT)":"NULL";
 const guard="COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1'";
 const condition=when?" WHEN ("+when+") AND "+guard:" WHEN "+guard;
 return `CREATE TRIGGER IF NOT EXISTS trg_shared_sync_${table} AFTER INSERT ON ${table}${condition} BEGIN
  INSERT INTO sync_shared_outbox(event_id,entity_type,local_key,parent_local_key,operation,payload_json)
  VALUES(lower(hex(randomblob(16))),'${entity}',CAST(NEW.${key} AS TEXT),${parentValue},'upsert',json_object(${pairs}));
 END`;
};
const sharedSyncUpdateTrigger=(table:string,entity:string,columns:string[],key="id",parent?:string,when?:string)=>{
 const pairs=columns.map(c=>"'"+c+"',NEW."+c).join(",");
 const parentValue=parent?"CAST(NEW."+parent+" AS TEXT)":"NULL";
 const guard="COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1'";
 const condition=when?" WHEN ("+when+") AND "+guard:" WHEN "+guard;
 return `CREATE TRIGGER IF NOT EXISTS trg_shared_sync_${table}_update AFTER UPDATE ON ${table}${condition} BEGIN
  INSERT INTO sync_shared_outbox(event_id,entity_type,local_key,parent_local_key,operation,payload_json)
  VALUES(lower(hex(randomblob(16))),'${entity}',CAST(NEW.${key} AS TEXT),${parentValue},'upsert',json_object(${pairs}));
 END`;
};
const sharedSyncTriggerScoped=(table:string,entity:string,columns:string[],key="id",parent?:string,when?:string)=>{
 const pairs=columns.map(c=>"'"+c+"',NEW."+c).join(",");
 const parentValue=parent?"CAST(NEW."+parent+" AS TEXT)":"NULL";
 const guard="COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1'";
 const condition=when?" WHEN ("+when+") AND "+guard:" WHEN "+guard;
 return `CREATE TRIGGER IF NOT EXISTS trg_shared_sync_${table}_${entity} AFTER INSERT ON ${table}${condition} BEGIN
  INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json)
  VALUES((SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'${entity}',CAST(NEW.${key} AS TEXT),${parentValue},'upsert',json_object(${pairs}));
 END`;
};
const sharedSyncUpdateTriggerScoped=(table:string,entity:string,columns:string[],key="id",parent?:string,when?:string)=>{
 const pairs=columns.map(c=>"'"+c+"',NEW."+c).join(",");
 const parentValue=parent?"CAST(NEW."+parent+" AS TEXT)":"NULL";
 const guard="COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1'";
 const condition=when?" WHEN ("+when+") AND "+guard:" WHEN "+guard;
 return `CREATE TRIGGER IF NOT EXISTS trg_shared_sync_${table}_${entity}_update AFTER UPDATE ON ${table}${condition} BEGIN
  INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json)
  VALUES((SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'${entity}',CAST(NEW.${key} AS TEXT),${parentValue},'upsert',json_object(${pairs}));
 END`;
};

export const V311_MIGRATIONS:{version:number;name:string;sql:string[]}[]=[{
 version:3013,
 name:"V3.11 hybrid sync foundation: durable local outbox",
 sql:[
  "CREATE TABLE IF NOT EXISTS sync_outbox(id INTEGER PRIMARY KEY,event_id TEXT NOT NULL UNIQUE,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,payload_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','synced','failed')),attempt_count INTEGER NOT NULL DEFAULT 0,last_error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,synced_at TEXT)",
  "CREATE INDEX IF NOT EXISTS ix_sync_outbox_pending ON sync_outbox(status,created_at,id)",
  "CREATE TABLE IF NOT EXISTS sync_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
  "INSERT OR IGNORE INTO sync_metadata(key,value) VALUES('sync_protocol_version','1')"
 ]
},
{
 version:3014,
 name:"V3.11 atomic client interaction outbox trigger",
 sql:[
  "CREATE TABLE IF NOT EXISTS client_interactions(id INTEGER PRIMARY KEY,client_id INTEGER NOT NULL REFERENCES clients(id),kind TEXT NOT NULL,channel TEXT NOT NULL,subject TEXT,detail TEXT NOT NULL,by_user TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS ix_client_interactions ON client_interactions(client_id,created_at)",
  CLIENT_INTERACTION_SYNC_TRIGGER
 ]
},
{
 version:3015,
 name:"V3.11 sync retry scheduling with exponential backoff",
 sql:[
  "ALTER TABLE sync_outbox ADD COLUMN next_attempt_at TEXT",
  "CREATE INDEX IF NOT EXISTS ix_sync_outbox_retry ON sync_outbox(status,next_attempt_at,created_at,id)"
 ]
},
{
 version:3016,
 name:"V3.11 durable device identity and local cloud record mappings",
 sql:[
  "INSERT OR IGNORE INTO sync_metadata(key,value) SELECT 'cloud_device_id',lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))",
  "CREATE TABLE IF NOT EXISTS sync_record_map(organization_id TEXT NOT NULL,device_id TEXT NOT NULL,entity_type TEXT NOT NULL CHECK(entity_type IN('client','service','lead','order')),local_id INTEGER NOT NULL CHECK(local_id>0),cloud_id TEXT NOT NULL,base_remote_version INTEGER NOT NULL CHECK(base_remote_version>0),last_synced_fingerprint TEXT NOT NULL,local_version INTEGER NOT NULL DEFAULT 1 CHECK(local_version>0),sync_state TEXT NOT NULL DEFAULT 'synced' CHECK(sync_state IN('synced','pending','conflict')),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(organization_id,device_id,entity_type,local_id),UNIQUE(organization_id,device_id,entity_type,cloud_id))",
  "CREATE INDEX IF NOT EXISTS ix_sync_record_map_cloud ON sync_record_map(organization_id,entity_type,cloud_id)",
  "INSERT OR IGNORE INTO sync_metadata(key,value) VALUES('sync_record_map_protocol','1')"
 ]
}
,{
 version:3017,
 name:"V3.11 client archive timestamp for bidirectional sync",
 sql:["ALTER TABLE clients ADD COLUMN archived_at TEXT"]
}
,{
 version:3018,
 name:"V3.11 proposal and agreement content with priced line items",
 sql:[
  "ALTER TABLE client_proposals ADD COLUMN overview TEXT",
  "ALTER TABLE client_proposals ADD COLUMN scope TEXT",
  "ALTER TABLE client_proposals ADD COLUMN deliverables TEXT",
  "ALTER TABLE client_proposals ADD COLUMN timeline TEXT",
  "ALTER TABLE client_proposals ADD COLUMN payment_terms TEXT",
  "ALTER TABLE client_proposals ADD COLUMN terms TEXT",
  "ALTER TABLE client_proposals ADD COLUMN effective_date TEXT",
  "ALTER TABLE client_proposals ADD COLUMN end_date TEXT",
  "ALTER TABLE client_proposals ADD COLUMN subtotal_usd REAL NOT NULL DEFAULT 0",
  "ALTER TABLE client_proposals ADD COLUMN discount_usd REAL NOT NULL DEFAULT 0",
  "ALTER TABLE client_proposals ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0",
  "ALTER TABLE client_proposals ADD COLUMN client_snap TEXT",
  "ALTER TABLE client_proposals ADD COLUMN updated_at TEXT",
  "ALTER TABLE client_proposals ADD COLUMN accepted_at TEXT",
  "ALTER TABLE client_proposals ADD COLUMN signed_at TEXT",
  "CREATE TABLE IF NOT EXISTS proposal_items(id INTEGER PRIMARY KEY,proposal_id INTEGER NOT NULL REFERENCES client_proposals(id) ON DELETE CASCADE,description TEXT NOT NULL,qty REAL NOT NULL CHECK(qty>0),unit TEXT NOT NULL DEFAULT 'unit',rate_usd REAL NOT NULL CHECK(rate_usd>=0),discount_pct REAL NOT NULL DEFAULT 0 CHECK(discount_pct BETWEEN 0 AND 100),total_usd REAL NOT NULL CHECK(total_usd>=0))",
  "CREATE INDEX IF NOT EXISTS ix_proposal_items ON proposal_items(proposal_id,id)",
  "CREATE INDEX IF NOT EXISTS ix_client_proposals_status ON client_proposals(kind,status,created_at DESC)"
 ]
}

,{
 version:3019,
 name:"V3.11 individual Supabase identity for local users",
 sql:["ALTER TABLE users ADD COLUMN email TEXT"]
}
,{
 version:3020,
 name:"V14 durable offline queue and local mappings for finance HR payroll and instructions",
 sql:[
  "CREATE TABLE IF NOT EXISTS sync_shared_record_map(organization_id TEXT NOT NULL,device_id TEXT NOT NULL,entity_type TEXT NOT NULL,local_key TEXT NOT NULL,cloud_id TEXT NOT NULL,base_remote_version INTEGER NOT NULL DEFAULT 1,last_synced_fingerprint TEXT NOT NULL DEFAULT '',sync_state TEXT NOT NULL DEFAULT 'pending' CHECK(sync_state IN('pending','synced','conflict')),last_error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(organization_id,device_id,entity_type,local_key),UNIQUE(organization_id,device_id,entity_type,cloud_id))",
  "CREATE INDEX IF NOT EXISTS ix_shared_map_cloud ON sync_shared_record_map(organization_id,entity_type,cloud_id)",
  "CREATE TABLE IF NOT EXISTS sync_shared_outbox(id INTEGER PRIMARY KEY,event_id TEXT NOT NULL UNIQUE,entity_type TEXT NOT NULL,local_key TEXT NOT NULL,parent_local_key TEXT,operation TEXT NOT NULL CHECK(operation IN('upsert','delete')),payload_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','synced','failed','conflict')),attempt_count INTEGER NOT NULL DEFAULT 0,last_error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,synced_at TEXT,next_attempt_at TEXT)",
  "CREATE INDEX IF NOT EXISTS ix_shared_outbox_pending ON sync_shared_outbox(status,next_attempt_at,created_at,id)",
  "CREATE INDEX IF NOT EXISTS ix_shared_outbox_entity ON sync_shared_outbox(entity_type,local_key,status)",
  ...[
   sharedSyncTrigger('suppliers','supplier',['id','code','name','contact','email','phone','kra_pin','ccy','terms_days','notes','active','created_by','created_at']),
   sharedSyncUpdateTrigger('suppliers','supplier',['id','code','name','contact','email','phone','kra_pin','ccy','terms_days','notes','active','created_by','created_at']),
   sharedSyncTrigger('expenses','expense',['id','number','date','category','description','supplier','supplier_id','amount_cents','ccy','status','submitted_by','submitted_at','current_level','required_levels','reject_reason','paid_from','paid_at','pay_ref','created_by','created_at','due_date','bill_ref']),
   sharedSyncUpdateTrigger('expenses','expense',['id','number','date','category','description','supplier','supplier_id','amount_cents','ccy','status','submitted_by','submitted_at','current_level','required_levels','reject_reason','paid_from','paid_at','pay_ref','created_by','created_at','due_date','bill_ref']),
   sharedSyncTrigger('employees','employee',['id','emp_no','user_id','full_name','email','phone','job_title','department','category','emp_type','start_date','end_date','status','archived','annual_leave_days','created_at']),
   sharedSyncUpdateTrigger('employees','employee',['id','emp_no','user_id','full_name','email','phone','job_title','department','category','emp_type','start_date','end_date','status','archived','annual_leave_days','created_at']),
   sharedSyncTrigger('employees','employee_payroll_profile',['id','id_number','kra_pin','nssf_no','shif_no','bank_info','resident','insurance_cents','other_ded_cents','paye_exempt','nssf_exempt','shif_exempt','ahl_exempt']),
   sharedSyncUpdateTrigger('employees','employee_payroll_profile',['id','id_number','kra_pin','nssf_no','shif_no','bank_info','resident','insurance_cents','other_ded_cents','paye_exempt','nssf_exempt','shif_exempt','ahl_exempt']),
   sharedSyncTrigger('employee_comp','employee_compensation',['id','employee_id','effective_from','basic_cents','allowances_cents','note','created_by','created_at'],'id','employee_id'),
   sharedSyncUpdateTrigger('employee_comp','employee_compensation',['id','employee_id','effective_from','basic_cents','allowances_cents','note','created_by','created_at'],'id','employee_id'),
   sharedSyncTrigger('leave_requests','leave_request',['id','employee_id','type','from_date','to_date','days','status','reason','decided_by','decided_at','decision_note','created_at'],'id','employee_id'),
   sharedSyncUpdateTrigger('leave_requests','leave_request',['id','employee_id','type','from_date','to_date','days','status','reason','decided_by','decided_at','decision_note','created_at'],'id','employee_id'),
   sharedSyncTrigger('invoices','invoice',['id','number','client_id','issue_date','due_date','reference','po','instructions','notes','discount','tax_rate','subtotal','total','status','snap','created_at','order_id']),
   sharedSyncUpdateTrigger('invoices','invoice',['id','number','client_id','issue_date','due_date','reference','po','instructions','notes','discount','tax_rate','subtotal','total','status','snap','created_at','order_id']),
   sharedSyncTrigger('invoice_items','invoice_line',['id','invoice_id','service_name','description','qty','unit','rate','discount_pct','total'],'id','invoice_id'),
   sharedSyncUpdateTrigger('invoice_items','invoice_line',['id','invoice_id','service_name','description','qty','unit','rate','discount_pct','total'],'id','invoice_id'),
   sharedSyncTrigger('payments','payment',['id','client_id','invoice_id','amount','date','reference','notes','overpay','method','created_at'],'id','invoice_id'),
   sharedSyncUpdateTrigger('payments','payment',['id','client_id','invoice_id','amount','date','reference','notes','overpay','method','created_at'],'id','invoice_id'),
   sharedSyncTrigger('accounts','account',['id','code','name','type','ccy','is_cash','system','active']),
   sharedSyncUpdateTrigger('accounts','account',['id','code','name','type','ccy','is_cash','system','active']),
   sharedSyncTrigger('exchange_rates','exchange_rate',['id','date','kes_per_usd','note','created_by','created_at']),
   sharedSyncUpdateTrigger('exchange_rates','exchange_rate',['id','date','kes_per_usd','note','created_by','created_at']),
   sharedSyncTrigger('journal_entries','journal_entry',['id','number','date','memo','ccy','rate','source','source_id','status','reverses_id','created_by','created_at']),
   sharedSyncUpdateTrigger('journal_entries','journal_entry',['id','number','date','memo','ccy','rate','source','source_id','status','reverses_id','created_by','created_at'],"id",undefined,"NEW.status='posted' OR OLD.status='posted'"),
   sharedSyncTrigger('journal_lines','journal_line',['id','entry_id','account_id','debit_kes','credit_kes','orig_debit','orig_credit','ccy','memo'],'id','entry_id'),
   "CREATE TRIGGER IF NOT EXISTS trg_shared_sync_payroll_params AFTER INSERT ON payroll_params WHEN COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1' BEGIN INSERT INTO sync_shared_outbox(event_id,entity_type,local_key,parent_local_key,operation,payload_json) VALUES(lower(hex(randomblob(16))),'payroll_parameter',NEW.effective_from || ':' || NEW.key,NULL,'upsert',json_object('effective_from',NEW.effective_from,'key',NEW.key,'value',NEW.value)); END",
   sharedSyncTrigger('payroll_runs','payroll_run',['id','period','status','params_from','prepared_by','prepared_at','reviewed_by','reviewed_at','approved_by','approved_at','remitted_at','remit_ref','required_levels','current_level','created_at']),
   sharedSyncUpdateTrigger('payroll_runs','payroll_run',['id','period','status','params_from','prepared_by','prepared_at','reviewed_by','reviewed_at','approved_by','approved_at','remitted_at','remit_ref','required_levels','current_level','created_at']),
   sharedSyncTrigger('payslips','payslip',['id','run_id','employee_id','basic_cents','allowances_cents','piece_cents','bonus_cents','overtime_cents','gross_cents','nssf_cents','nssf_er_cents','shif_cents','ahl_cents','ahl_er_cents','nita_cents','taxable_cents','tax_cents','relief_cents','paye_cents','other_ded_cents','net_cents','employer_cost_cents','flags','status','paid_at','pay_ref','days_paid','days_basis','unpaid_leave_days','proration_note'],'id','run_id'),
   sharedSyncUpdateTrigger('payslips','payslip',['id','run_id','employee_id','basic_cents','allowances_cents','piece_cents','bonus_cents','overtime_cents','gross_cents','nssf_cents','nssf_er_cents','shif_cents','ahl_cents','ahl_er_cents','nita_cents','taxable_cents','tax_cents','relief_cents','paye_cents','other_ded_cents','net_cents','employer_cost_cents','flags','status','paid_at','pay_ref','days_paid','days_basis','unpaid_leave_days','proration_note'],'id','run_id'),
   sharedSyncTrigger('orders','order_instruction',['id','instructions'],'id','id',"NEW.instructions IS NOT NULL AND NEW.instructions<>''"),
   "CREATE TRIGGER IF NOT EXISTS trg_shared_sync_order_instructions AFTER UPDATE OF instructions ON orders WHEN NEW.instructions IS NOT OLD.instructions AND COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1' BEGIN INSERT INTO sync_shared_outbox(event_id,entity_type,local_key,parent_local_key,operation,payload_json) VALUES(lower(hex(randomblob(16))),'order_instruction',CAST(NEW.id AS TEXT),CAST(NEW.id AS TEXT),'upsert',json_object('order_id',NEW.id,'instructions',NEW.instructions)); END",
   "INSERT INTO sync_shared_outbox(event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT lower(hex(randomblob(16))),'order_instruction',CAST(o.id AS TEXT),CAST(o.id AS TEXT),'upsert',json_object('order_id',o.id,'instructions',o.instructions) FROM orders o WHERE COALESCE(o.instructions,'')<>'' AND NOT EXISTS(SELECT 1 FROM sync_shared_outbox q WHERE q.entity_type='order_instruction' AND q.local_key=CAST(o.id AS TEXT) AND q.status IN('pending','synced','conflict'))"
  ]
 ]
}
,
{
 version:3021,
 name:"V14 isolate sensitive employee payroll snapshots from ordinary HR sync",
 sql:[
  "DROP TRIGGER IF EXISTS trg_shared_sync_employees",
  "DROP TRIGGER IF EXISTS trg_shared_sync_employees_update",
  sharedSyncTrigger('employees','employee',['id','emp_no','user_id','full_name','email','phone','job_title','department','category','emp_type','start_date','end_date','status','archived','annual_leave_days','created_at']),
  sharedSyncUpdateTrigger('employees','employee',['id','emp_no','user_id','full_name','email','phone','job_title','department','category','emp_type','start_date','end_date','status','archived','annual_leave_days','created_at'])
 ]
},
{
 version:3022,
 name:"V14 local credit notes and refunds for cloud finance record downloads",
 sql:[
  "CREATE TABLE IF NOT EXISTS credit_notes(id INTEGER PRIMARY KEY,number TEXT NOT NULL UNIQUE,invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,issue_date TEXT NOT NULL,reason TEXT NOT NULL,ccy TEXT NOT NULL CHECK(ccy IN('KES','USD','GBP','EUR')),subtotal REAL NOT NULL DEFAULT 0,tax REAL NOT NULL DEFAULT 0,total REAL NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','issued','void')),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS credit_note_items(id INTEGER PRIMARY KEY,credit_note_id INTEGER NOT NULL REFERENCES credit_notes(id) ON DELETE RESTRICT,line_no INTEGER NOT NULL,description TEXT NOT NULL,qty REAL NOT NULL CHECK(qty>0),rate REAL NOT NULL CHECK(rate>=0),discount_pct REAL NOT NULL DEFAULT 0,total REAL NOT NULL DEFAULT 0,UNIQUE(credit_note_id,line_no))",
  "CREATE TABLE IF NOT EXISTS refunds(id INTEGER PRIMARY KEY,payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,amount REAL NOT NULL CHECK(amount>0),ccy TEXT NOT NULL CHECK(ccy IN('KES','USD','GBP','EUR')),date TEXT NOT NULL,method TEXT NOT NULL,reference TEXT NOT NULL UNIQUE,notes TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS ix_credit_notes_invoice ON credit_notes(invoice_id,issue_date)",
  "CREATE INDEX IF NOT EXISTS ix_refunds_payment ON refunds(payment_id,date)",
  sharedSyncTrigger('credit_notes','credit_note',['id','number','invoice_id','issue_date','reason','ccy','subtotal','tax','total','status','created_at']),
  sharedSyncUpdateTrigger('credit_notes','credit_note',['id','number','invoice_id','issue_date','reason','ccy','subtotal','tax','total','status','created_at']),
  sharedSyncTrigger('credit_note_items','credit_note_line',['id','credit_note_id','line_no','description','qty','rate','discount_pct','total'],'id','credit_note_id'),
  sharedSyncUpdateTrigger('credit_note_items','credit_note_line',['id','credit_note_id','line_no','description','qty','rate','discount_pct','total'],'id','credit_note_id'),
  sharedSyncTrigger('refunds','refund',['id','payment_id','invoice_id','amount','ccy','date','method','reference','notes','created_at']),
  sharedSyncUpdateTrigger('refunds','refund',['id','payment_id','invoice_id','amount','ccy','date','method','reference','notes','created_at'])
 ]
}
,
{
 version:3023,
 name:"V14 preserve local leave request actor identity for permission-aware sync",
 sql:[
  "ALTER TABLE leave_requests ADD COLUMN requested_by TEXT",
  "DROP TRIGGER IF EXISTS trg_shared_sync_leave_requests",
  "DROP TRIGGER IF EXISTS trg_shared_sync_leave_requests_update",
  sharedSyncTrigger('leave_requests','leave_request',['id','employee_id','type','from_date','to_date','days','status','reason','requested_by','decided_by','decided_at','decision_note','created_at'],'id','employee_id'),
  sharedSyncUpdateTrigger('leave_requests','leave_request',['id','employee_id','type','from_date','to_date','days','status','reason','requested_by','decided_by','decided_at','decision_note','created_at'],'id','employee_id')
 ]
}
,
{
 version:3024,
 name:"V14 organisation and device scoped shared outbox triggers",
 sql:[
  "ALTER TABLE sync_shared_outbox ADD COLUMN organization_id TEXT",
  "ALTER TABLE sync_shared_outbox ADD COLUMN device_id TEXT",
  "UPDATE sync_shared_outbox SET organization_id=(SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),device_id=(SELECT value FROM sync_metadata WHERE key='cloud_device_id') WHERE organization_id IS NULL AND device_id IS NULL",
  "CREATE INDEX IF NOT EXISTS ix_shared_outbox_org_device_pending ON sync_shared_outbox(organization_id,device_id,status,next_attempt_at,created_at,id)",
  ...[
   "trg_shared_sync_suppliers","trg_shared_sync_suppliers_update","trg_shared_sync_expenses","trg_shared_sync_expenses_update",
   "trg_shared_sync_employees","trg_shared_sync_employees_update","trg_shared_sync_employee_comp","trg_shared_sync_employee_comp_update",
   "trg_shared_sync_leave_requests","trg_shared_sync_leave_requests_update","trg_shared_sync_invoices","trg_shared_sync_invoices_update",
   "trg_shared_sync_invoice_items","trg_shared_sync_invoice_items_update","trg_shared_sync_payments","trg_shared_sync_payments_update",
   "trg_shared_sync_accounts","trg_shared_sync_accounts_update","trg_shared_sync_exchange_rates","trg_shared_sync_exchange_rates_update",
   "trg_shared_sync_journal_entries","trg_shared_sync_journal_entries_update","trg_shared_sync_journal_lines",
   "trg_shared_sync_payroll_params","trg_shared_sync_payroll_runs","trg_shared_sync_payroll_runs_update",
   "trg_shared_sync_payslips","trg_shared_sync_payslips_update","trg_shared_sync_orders","trg_shared_sync_order_instructions",
   "trg_shared_sync_credit_notes","trg_shared_sync_credit_notes_update","trg_shared_sync_credit_note_items","trg_shared_sync_credit_note_items_update",
   "trg_shared_sync_refunds","trg_shared_sync_refunds_update"
  ].map(name=>"DROP TRIGGER IF EXISTS "+name),
  sharedSyncTriggerScoped('suppliers','supplier',['id','code','name','contact','email','phone','kra_pin','ccy','terms_days','notes','active','created_by','created_at']),
  sharedSyncUpdateTriggerScoped('suppliers','supplier',['id','code','name','contact','email','phone','kra_pin','ccy','terms_days','notes','active','created_by','created_at']),
  sharedSyncTriggerScoped('expenses','expense',['id','number','date','category','description','supplier','supplier_id','amount_cents','ccy','status','submitted_by','submitted_at','current_level','required_levels','reject_reason','paid_from','paid_at','pay_ref','created_by','created_at','due_date','bill_ref']),
  sharedSyncUpdateTriggerScoped('expenses','expense',['id','number','date','category','description','supplier','supplier_id','amount_cents','ccy','status','submitted_by','submitted_at','current_level','required_levels','reject_reason','paid_from','paid_at','pay_ref','created_by','created_at','due_date','bill_ref']),
  sharedSyncTriggerScoped('employees','employee',['id','emp_no','user_id','full_name','email','phone','job_title','department','category','emp_type','start_date','end_date','status','archived','annual_leave_days','created_at']),
  sharedSyncUpdateTriggerScoped('employees','employee',['id','emp_no','user_id','full_name','email','phone','job_title','department','category','emp_type','start_date','end_date','status','archived','annual_leave_days','created_at']),
  sharedSyncTriggerScoped('employees','employee_payroll_profile',['id','id_number','kra_pin','nssf_no','shif_no','bank_info','resident','insurance_cents','other_ded_cents','paye_exempt','nssf_exempt','shif_exempt','ahl_exempt']),
  sharedSyncUpdateTriggerScoped('employees','employee_payroll_profile',['id','id_number','kra_pin','nssf_no','shif_no','bank_info','resident','insurance_cents','other_ded_cents','paye_exempt','nssf_exempt','shif_exempt','ahl_exempt']),
  sharedSyncTriggerScoped('employee_comp','employee_compensation',['id','employee_id','effective_from','basic_cents','allowances_cents','note','created_by','created_at'],'id','employee_id'),
  sharedSyncUpdateTriggerScoped('employee_comp','employee_compensation',['id','employee_id','effective_from','basic_cents','allowances_cents','note','created_by','created_at'],'id','employee_id'),
  sharedSyncTriggerScoped('leave_requests','leave_request',['id','employee_id','type','from_date','to_date','days','status','reason','requested_by','decided_by','decided_at','decision_note','created_at'],'id','employee_id'),
  sharedSyncUpdateTriggerScoped('leave_requests','leave_request',['id','employee_id','type','from_date','to_date','days','status','reason','requested_by','decided_by','decided_at','decision_note','created_at'],'id','employee_id'),
  sharedSyncTriggerScoped('invoices','invoice',['id','number','client_id','issue_date','due_date','reference','po','instructions','notes','discount','tax_rate','subtotal','total','status','snap','created_at','order_id']),
  sharedSyncUpdateTriggerScoped('invoices','invoice',['id','number','client_id','issue_date','due_date','reference','po','instructions','notes','discount','tax_rate','subtotal','total','status','snap','created_at','order_id']),
  sharedSyncTriggerScoped('invoice_items','invoice_line',['id','invoice_id','service_name','description','qty','unit','rate','discount_pct','total'],'id','invoice_id'),
  sharedSyncUpdateTriggerScoped('invoice_items','invoice_line',['id','invoice_id','service_name','description','qty','unit','rate','discount_pct','total'],'id','invoice_id'),
  sharedSyncTriggerScoped('payments','payment',['id','client_id','invoice_id','amount','date','reference','notes','overpay','method','created_at'],'id','invoice_id'),
  sharedSyncUpdateTriggerScoped('payments','payment',['id','client_id','invoice_id','amount','date','reference','notes','overpay','method','created_at'],'id','invoice_id'),
  sharedSyncTriggerScoped('accounts','account',['id','code','name','type','ccy','is_cash','system','active']),
  sharedSyncUpdateTriggerScoped('accounts','account',['id','code','name','type','ccy','is_cash','system','active']),
  sharedSyncTriggerScoped('exchange_rates','exchange_rate',['id','date','kes_per_usd','note','created_by','created_at']),
  sharedSyncUpdateTriggerScoped('exchange_rates','exchange_rate',['id','date','kes_per_usd','note','created_by','created_at']),
  sharedSyncTriggerScoped('journal_entries','journal_entry',['id','number','date','memo','ccy','rate','source','source_id','status','reverses_id','created_by','created_at']),
  sharedSyncUpdateTriggerScoped('journal_entries','journal_entry',['id','number','date','memo','ccy','rate','source','source_id','status','reverses_id','created_by','created_at'],'id',undefined,"NEW.status='posted' OR OLD.status='posted'"),
  sharedSyncTriggerScoped('journal_lines','journal_line',['id','entry_id','account_id','debit_kes','credit_kes','orig_debit','orig_credit','ccy','memo'],'id','entry_id'),
  "CREATE TRIGGER IF NOT EXISTS trg_shared_sync_payroll_params AFTER INSERT ON payroll_params WHEN COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1' BEGIN INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) VALUES((SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'payroll_parameter',NEW.effective_from || ':' || NEW.key,NULL,'upsert',json_object('effective_from',NEW.effective_from,'key',NEW.key,'value',NEW.value)); END",
  sharedSyncTriggerScoped('payroll_runs','payroll_run',['id','period','status','params_from','prepared_by','prepared_at','reviewed_by','reviewed_at','approved_by','approved_at','remitted_at','remit_ref','required_levels','current_level','created_at']),
  sharedSyncUpdateTriggerScoped('payroll_runs','payroll_run',['id','period','status','params_from','prepared_by','prepared_at','reviewed_by','reviewed_at','approved_by','approved_at','remitted_at','remit_ref','required_levels','current_level','created_at']),
  sharedSyncTriggerScoped('payslips','payslip',['id','run_id','employee_id','basic_cents','allowances_cents','piece_cents','bonus_cents','overtime_cents','gross_cents','nssf_cents','nssf_er_cents','shif_cents','ahl_cents','ahl_er_cents','nita_cents','taxable_cents','tax_cents','relief_cents','paye_cents','other_ded_cents','net_cents','employer_cost_cents','flags','status','paid_at','pay_ref','days_paid','days_basis','unpaid_leave_days','proration_note'],'id','run_id'),
  sharedSyncUpdateTriggerScoped('payslips','payslip',['id','run_id','employee_id','basic_cents','allowances_cents','piece_cents','bonus_cents','overtime_cents','gross_cents','nssf_cents','nssf_er_cents','shif_cents','ahl_cents','ahl_er_cents','nita_cents','taxable_cents','tax_cents','relief_cents','paye_cents','other_ded_cents','net_cents','employer_cost_cents','flags','status','paid_at','pay_ref','days_paid','days_basis','unpaid_leave_days','proration_note'],'id','run_id'),
  sharedSyncTriggerScoped('orders','order_instruction',['id','instructions'],'id','id',"NEW.instructions IS NOT NULL AND NEW.instructions<>''"),
  sharedSyncUpdateTriggerScoped('orders','order_instruction',['id','instructions'],'id','id',"NEW.instructions IS NOT OLD.instructions AND NEW.instructions IS NOT NULL AND NEW.instructions<>''"),
  sharedSyncTriggerScoped('credit_notes','credit_note',['id','number','invoice_id','issue_date','reason','ccy','subtotal','tax','total','status','created_at']),
  sharedSyncUpdateTriggerScoped('credit_notes','credit_note',['id','number','invoice_id','issue_date','reason','ccy','subtotal','tax','total','status','created_at']),
  sharedSyncTriggerScoped('credit_note_items','credit_note_line',['id','credit_note_id','line_no','description','qty','rate','discount_pct','total'],'id','credit_note_id'),
  sharedSyncUpdateTriggerScoped('credit_note_items','credit_note_line',['id','credit_note_id','line_no','description','qty','rate','discount_pct','total'],'id','credit_note_id'),
  sharedSyncTriggerScoped('refunds','refund',['id','payment_id','invoice_id','amount','ccy','date','method','reference','notes','created_at']),
  sharedSyncUpdateTriggerScoped('refunds','refund',['id','payment_id','invoice_id','amount','ccy','date','method','reference','notes','created_at'])
 ]
}
,
{
 version:3025,
 name:"V14 expense payment and cancellation actor fields",
 sql:[
  "ALTER TABLE expenses ADD COLUMN paid_by TEXT",
  "ALTER TABLE expenses ADD COLUMN cancelled_by TEXT",
  "ALTER TABLE expenses ADD COLUMN cancelled_at TEXT",
  "ALTER TABLE expenses ADD COLUMN cancel_reason TEXT",
  "DROP TRIGGER IF EXISTS trg_shared_sync_expenses_expense",
  "DROP TRIGGER IF EXISTS trg_shared_sync_expenses_expense_update",
  sharedSyncTriggerScoped('expenses','expense',['id','number','date','category','description','supplier','supplier_id','amount_cents','ccy','status','submitted_by','submitted_at','current_level','required_levels','reject_reason','paid_from','paid_at','pay_ref','paid_by','cancelled_by','cancelled_at','cancel_reason','created_by','created_at','due_date','bill_ref']),
  sharedSyncUpdateTriggerScoped('expenses','expense',['id','number','date','category','description','supplier','supplier_id','amount_cents','ccy','status','submitted_by','submitted_at','current_level','required_levels','reject_reason','paid_from','paid_at','pay_ref','paid_by','cancelled_by','cancelled_at','cancel_reason','created_by','created_at','due_date','bill_ref'])
 ]
}

,
{
 version:3026,
 name:"V14 production and task local outbox triggers",
 sql:[
  sharedSyncTriggerScoped('writers','writer',['id','user_id','full_name','email','phone','classification','status','notes','employee_id','created_at']),
  sharedSyncUpdateTriggerScoped('writers','writer',['id','user_id','full_name','email','phone','classification','status','notes','employee_id','created_at']),
  "CREATE TRIGGER IF NOT EXISTS trg_shared_sync_writer_rates_writer_rate AFTER INSERT ON writer_rates WHEN COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1' BEGIN INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) VALUES((SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'writer_rate',CAST(NEW.writer_id AS TEXT)||':'||CAST(NEW.service_id AS TEXT),CAST(NEW.writer_id AS TEXT),'upsert',json_object('writer_id',NEW.writer_id,'service_id',NEW.service_id,'rate_cents',NEW.rate_cents)); END",
  "CREATE TRIGGER IF NOT EXISTS trg_shared_sync_writer_rates_writer_rate_update AFTER UPDATE ON writer_rates WHEN COALESCE((SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'),'0')<>'1' BEGIN INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) VALUES((SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'writer_rate',CAST(NEW.writer_id AS TEXT)||':'||CAST(NEW.service_id AS TEXT),CAST(NEW.writer_id AS TEXT),'upsert',json_object('writer_id',NEW.writer_id,'service_id',NEW.service_id,'rate_cents',NEW.rate_cents)); END",
  sharedSyncTriggerScoped('writer_earnings','writer_earning',['id','writer_id','order_id','pages','rate_cents','gross_cents','bonus_cents','wht_cents','status','decided_by','decided_at','reject_reason','paid_at','pay_ref','required_levels','current_level','payroll_slip_id','created_at']),
  sharedSyncUpdateTriggerScoped('writer_earnings','writer_earning',['id','writer_id','order_id','pages','rate_cents','gross_cents','bonus_cents','wht_cents','status','decided_by','decided_at','reject_reason','paid_at','pay_ref','required_levels','current_level','payroll_slip_id','created_at']),
  sharedSyncTriggerScoped('tasks','task',['id','title','description','assignee','created_by','priority','status','due_date','link_type','link_ref','created_at','done_at']),
  sharedSyncUpdateTriggerScoped('tasks','task',['id','title','description','assignee','created_by','priority','status','due_date','link_type','link_ref','created_at','done_at']),
  sharedSyncTriggerScoped('task_comments','task_comment',['id','task_id','by_user','text','at'],'id','task_id'),
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'writer',CAST(w.id AS TEXT),NULL,'upsert',json_object('id',w.id,'user_id',w.user_id,'full_name',w.full_name,'email',w.email,'phone',w.phone,'classification',w.classification,'status',w.status,'notes',w.notes,'employee_id',w.employee_id,'created_at',w.created_at) FROM writers w WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='writer' AND o.local_key=CAST(w.id AS TEXT) AND o.status IN('pending','synced','conflict'))",
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'task',CAST(t.id AS TEXT),NULL,'upsert',json_object('id',t.id,'title',t.title,'description',t.description,'assignee',t.assignee,'created_by',t.created_by,'priority',t.priority,'status',t.status,'due_date',t.due_date,'link_type',t.link_type,'link_ref',t.link_ref,'created_at',t.created_at,'done_at',t.done_at) FROM tasks t WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='task' AND o.local_key=CAST(t.id AS TEXT) AND o.status IN('pending','synced','conflict'))",
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'writer_rate',CAST(r.writer_id AS TEXT)||':'||CAST(r.service_id AS TEXT),CAST(r.writer_id AS TEXT),'upsert',json_object('writer_id',r.writer_id,'service_id',r.service_id,'rate_cents',r.rate_cents) FROM writer_rates r WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='writer_rate' AND o.local_key=CAST(r.writer_id AS TEXT)||':'||CAST(r.service_id AS TEXT) AND o.status IN('pending','synced','conflict'))",
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'writer_earning',CAST(e.id AS TEXT),CAST(e.order_id AS TEXT),'upsert',json_object('id',e.id,'writer_id',e.writer_id,'order_id',e.order_id,'pages',e.pages,'rate_cents',e.rate_cents,'gross_cents',e.gross_cents,'bonus_cents',e.bonus_cents,'wht_cents',e.wht_cents,'status',e.status,'required_levels',e.required_levels,'current_level',e.current_level,'paid_at',e.paid_at,'pay_ref',e.pay_ref) FROM writer_earnings e WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='writer_earning' AND o.local_key=CAST(e.id AS TEXT) AND o.status IN('pending','synced','conflict'))",
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'task_comment',CAST(c.id AS TEXT),CAST(c.task_id AS TEXT),'upsert',json_object('id',c.id,'task_id',c.task_id,'by_user',c.by_user,'text',c.text,'at',c.at) FROM task_comments c WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='task_comment' AND o.local_key=CAST(c.id AS TEXT) AND o.status IN('pending','synced','conflict'))"
 ]
}

,
{
 version:3027,
 name:"V14 shared order activity local outbox",
 sql:[
  sharedSyncTriggerScoped('order_events','order_activity',['id','order_id','at','username','kind','detail'],'id','order_id'),
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'order_activity',CAST(e.id AS TEXT),CAST(e.order_id AS TEXT),'upsert',json_object('id',e.id,'order_id',e.order_id,'at',e.at,'username',e.username,'kind',e.kind,'detail',e.detail) FROM order_events e WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='order_activity' AND o.local_key=CAST(e.id AS TEXT) AND o.status IN('pending','synced','conflict'))"
 ]
}

,
{
 version:3028,
 name:"V14 shared owner distributions local outbox",
 sql:[
  sharedSyncTriggerScoped('owner_profiles','owner_profile',['user_id','employee_id','writer_id','created_at','updated_at'],'user_id'),
  sharedSyncUpdateTriggerScoped('owner_profiles','owner_profile',['user_id','employee_id','writer_id','updated_at'],'user_id'),
  sharedSyncTriggerScoped('owner_distributions','owner_distribution',['id','owner_user_id','date','gross_cents','wht_cents','net_cents','ccy','paid_from','reference','note','recorded_by'],'id','owner_user_id'),
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'owner_profile',CAST(p.user_id AS TEXT),NULL,'upsert',json_object('user_id',p.user_id,'employee_id',p.employee_id,'writer_id',p.writer_id) FROM owner_profiles p WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='owner_profile' AND o.local_key=CAST(p.user_id AS TEXT) AND o.status IN('pending','synced','conflict'))",
  "INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,parent_local_key,operation,payload_json) SELECT (SELECT value FROM sync_metadata WHERE key='cloud_organization_id'),(SELECT value FROM sync_metadata WHERE key='cloud_device_id'),lower(hex(randomblob(16))),'owner_distribution',CAST(d.id AS TEXT),CAST(d.owner_user_id AS TEXT),'upsert',json_object('id',d.id,'owner_user_id',d.owner_user_id,'date',d.date,'gross_cents',d.gross_cents,'wht_cents',d.wht_cents,'net_cents',d.net_cents,'ccy',d.ccy,'paid_from',d.paid_from,'reference',d.reference,'note',d.note,'recorded_by',d.recorded_by) FROM owner_distributions d WHERE NOT EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.entity_type='owner_distribution' AND o.local_key=CAST(d.id AS TEXT) AND o.status IN('pending','synced','conflict'))"
 ]
}

,{
 version:3029,
 name:"Per-payment contractor withholding remittance deadlines",
 sql:[
  "CREATE TABLE IF NOT EXISTS wht_remittance_items(earning_id INTEGER PRIMARY KEY REFERENCES writer_earnings(id) ON DELETE CASCADE,due_date TEXT NOT NULL,remitted_at TEXT,reference TEXT,by_user TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS ix_wht_remittance_due ON wht_remittance_items(due_date,remitted_at)"
 ]
}
,
{
 version:3030,
 name:"Invoice final word counts and accurate fractional page quantities",
 sql:[
  "ALTER TABLE invoice_items ADD COLUMN word_count INTEGER CHECK(word_count IS NULL OR word_count>=1)",
  "DROP TRIGGER IF EXISTS trg_shared_sync_invoice_items_invoice_line",
  "DROP TRIGGER IF EXISTS trg_shared_sync_invoice_items_invoice_line_update",
  sharedSyncTrigger('invoice_items','invoice_line',['id','invoice_id','service_name','description','qty','unit','rate','discount_pct','total','word_count'],'id','invoice_id'),
  sharedSyncUpdateTrigger('invoice_items','invoice_line',['id','invoice_id','service_name','description','qty','unit','rate','discount_pct','total','word_count'],'id','invoice_id')
 ]
}

];
