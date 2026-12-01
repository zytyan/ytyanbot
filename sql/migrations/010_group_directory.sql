CREATE TABLE group_directory (
  chat_id INTEGER PRIMARY KEY CHECK (chat_id<0),
  title TEXT,
  avatar_file_id TEXT,
  avatar_unique_id TEXT,
  is_group INTEGER NOT NULL DEFAULT 1 CHECK (is_group IN (0,1)),
  next_check INTEGER NOT NULL DEFAULT 0,
  CHECK ((avatar_file_id IS NULL)=(avatar_unique_id IS NULL))
) STRICT;
CREATE INDEX idx_group_directory_check ON group_directory(next_check,chat_id);

-- Retain the most recent recorded group name, including groups no longer accessible to the bot.
WITH known(id) AS (
  SELECT id FROM chat_cfg UNION SELECT chat_id FROM chat_stat_daily
  UNION SELECT chat_id FROM ai_sessions UNION SELECT chat_id FROM ai_chat_settings
  UNION SELECT chat_id FROM ai_system_prompts UNION SELECT chat_id FROM ai_group_prompts
)
INSERT INTO group_directory(chat_id,title)
SELECT id,(SELECT s.chat_name FROM ai_sessions s WHERE s.chat_id=known.id
  AND s.chat_type IN ('group','supergroup') AND trim(s.chat_name)<>''
  ORDER BY s.updated_at DESC,s.id DESC LIMIT 1)
FROM known WHERE id<0;
