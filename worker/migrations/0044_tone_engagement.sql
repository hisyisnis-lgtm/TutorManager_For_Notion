-- Opt-in anonymous game engagement. No account IDs, IPs or user-agent strings.
CREATE TABLE IF NOT EXISTS tone_engagement_players (
  id TEXT PRIMARY KEY,
  first_seen_at INTEGER NOT NULL CHECK (first_seen_at >= 0),
  last_seen_at INTEGER NOT NULL CHECK (last_seen_at >= first_seen_at)
);
CREATE INDEX IF NOT EXISTS idx_tone_engagement_players_first_seen ON tone_engagement_players(first_seen_at);
CREATE INDEX IF NOT EXISTS idx_tone_engagement_players_last_seen ON tone_engagement_players(last_seen_at);

CREATE TABLE IF NOT EXISTS tone_engagement_sessions (
  session_id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES tone_engagement_players(id),
  started_at INTEGER NOT NULL CHECK (started_at >= 0),
  last_seen_at INTEGER NOT NULL CHECK (last_seen_at >= started_at),
  foreground_seconds INTEGER NOT NULL CHECK (foreground_seconds BETWEEN 0 AND 86400),
  play_seconds INTEGER NOT NULL CHECK (play_seconds BETWEEN 0 AND foreground_seconds)
);
CREATE INDEX IF NOT EXISTS idx_tone_engagement_sessions_started ON tone_engagement_sessions(started_at, player_id);
CREATE INDEX IF NOT EXISTS idx_tone_engagement_sessions_player ON tone_engagement_sessions(player_id, started_at);
CREATE INDEX IF NOT EXISTS idx_tone_engagement_sessions_last_seen ON tone_engagement_sessions(last_seen_at);
