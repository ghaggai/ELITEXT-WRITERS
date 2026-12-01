export const CLIENT_INTERACTION_SYNC_TRIGGER = `CREATE TRIGGER IF NOT EXISTS trg_client_interaction_sync_outbox AFTER INSERT ON client_interactions BEGIN INSERT INTO sync_outbox(event_id,entity_type,entity_id,payload_json) SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),'client_interaction',CAST(NEW.id AS TEXT),json_object('client_code',c.client_code,'kind',NEW.kind,'channel',NEW.channel,'subject',NEW.subject,'detail',NEW.detail,'by_user',NEW.by_user,'created_at',NEW.created_at) FROM clients c WHERE c.id=NEW.client_id; END`;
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
];
