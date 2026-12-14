ALTER TABLE categories ADD COLUMN description TEXT;

CREATE TABLE mcp_tokens (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE INDEX mcp_tokens_profile ON mcp_tokens(profile_id);

CREATE TABLE mcp_requests (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id),
  request_hash TEXT NOT NULL,
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(profile_id, request_hash)
);

CREATE INDEX mcp_requests_created ON mcp_requests(created_at);
