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
}];