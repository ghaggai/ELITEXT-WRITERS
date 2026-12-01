export const V311_MIGRATIONS:{version:number;name:string;sql:string[]}[]=[{
 version:3013,
 name:"V3.11 hybrid sync foundation: durable local outbox",
 sql:[
  "CREATE TABLE IF NOT EXISTS sync_outbox(id INTEGER PRIMARY KEY,event_id TEXT NOT NULL UNIQUE,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,payload_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','synced','failed')),attempt_count INTEGER NOT NULL DEFAULT 0,last_error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,synced_at TEXT)",
  "CREATE INDEX IF NOT EXISTS ix_sync_outbox_pending ON sync_outbox(status,created_at,id)",
  "CREATE TABLE IF NOT EXISTS sync_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
  "INSERT OR IGNORE INTO sync_metadata(key,value) VALUES('sync_protocol_version','1')"
 ]
}];
