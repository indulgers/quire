CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL, platform TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS device_workspace ON devices(workspace);
CREATE TABLE IF NOT EXISTS pairing (
  code TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pairing_expiry ON pairing(expires);
CREATE TABLE IF NOT EXISTS entities (
  workspace TEXT NOT NULL REFERENCES workspaces(id), kind TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY(workspace, kind, id)
);
CREATE INDEX IF NOT EXISTS stack_members ON entities(workspace, json_extract(data,'$.stackId')) WHERE kind='item';
CREATE TABLE IF NOT EXISTS ops (
  workspace TEXT NOT NULL REFERENCES workspaces(id), seq INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(workspace, seq)
);
CREATE TABLE IF NOT EXISTS pushes (
  workspace TEXT NOT NULL REFERENCES workspaces(id), device TEXT NOT NULL, client_id TEXT NOT NULL,
  first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL, conflicts TEXT NOT NULL, PRIMARY KEY(workspace, device, client_id)
);
CREATE TABLE IF NOT EXISTS blobs (
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), size INTEGER NOT NULL,
  mime TEXT NOT NULL, filename TEXT, sha256 TEXT NOT NULL
);
