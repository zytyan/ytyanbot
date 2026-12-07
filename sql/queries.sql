-- name: GetReactions
SELECT reactions_enabled FROM ai_user_settings WHERE user_id=?;

-- name: UsageForResponse
SELECT session_id,provider,coalesce(json_extract(candidate_state_json,'$.acp.model'),model) AS model,input_tokens,output_tokens,cached_input_tokens,
input_message_count,input_first_msg_id,input_last_msg_id,json_extract(candidate_state_json,'$.geminiCacheExpireTime') AS cache_expire_at
FROM ai_runs WHERE response_chat_id=? AND response_msg_id=? AND status='delivered';

-- name: SetReactions
INSERT INTO ai_user_settings(user_id,reactions_enabled,updated_at) VALUES(?,?,?)
ON CONFLICT(user_id) DO UPDATE SET reactions_enabled=excluded.reactions_enabled,updated_at=excluded.updated_at;

-- name: IsAiResponse
SELECT r.id FROM ai_runs r JOIN ai_sessions s ON s.id=r.session_id
WHERE r.status='delivered' AND r.response_chat_id=? AND r.response_msg_id=? AND COALESCE(s.topic_id,0)=?;

-- name: SaveFact
INSERT INTO traditional_facts(feature,chat_id,topic_id,request_msg_id,reply_msg_id,status,context_text,created_at,delivery_status)
VALUES(?,?,?,?,?,?,?,?,?);

-- name: ReplyFacts
SELECT feature,request_msg_id,reply_msg_id,status,context_text,created_at FROM traditional_facts
WHERE chat_id=? AND topic_id=? AND reply_msg_id=? AND delivery_status='delivered' ORDER BY id;

-- name: RequestFacts
SELECT feature,request_msg_id,reply_msg_id,status,context_text,created_at FROM traditional_facts
WHERE chat_id=? AND topic_id=? AND request_msg_id=? ORDER BY id;

-- name: RunForRequest
SELECT * FROM ai_runs WHERE request_chat_id=? AND request_msg_id=? ORDER BY id DESC LIMIT 1;

-- name: GetPrprCache
SELECT prpr_file_id FROM prpr_caches WHERE profile_photo_uid=?;

-- name: SetPrprCache
INSERT INTO prpr_caches(profile_photo_uid,prpr_file_id) VALUES(?,?)
ON CONFLICT(profile_photo_uid) DO UPDATE SET prpr_file_id=excluded.prpr_file_id;

-- name: EnsureChatConfig
INSERT INTO chat_cfg(id,auto_cvt_bili,auto_calculate,auto_exchange,auto_check_adult,enable_coc,resp_nsfw_msg,timezone)
VALUES(?,0,0,0,0,0,0,?) ON CONFLICT(id) DO NOTHING;

-- name: SetChatConfig
UPDATE chat_cfg SET auto_cvt_bili=?,auto_calculate=?,auto_exchange=?,auto_check_adult=?,resp_nsfw_msg=? WHERE id=?;

-- name: BackupMedia
SELECT file_unique_id,file_id,byte_size,mime_type FROM media_objects ORDER BY file_unique_id;

-- name: IndexAlbumFile
INSERT INTO album_files(chat_id,topic_id,group_id,msg_id,file_id,file_unique_id,byte_size,photo_only) VALUES(?,?,?,?,?,?,?,?)
ON CONFLICT(chat_id,topic_id,group_id,msg_id) DO UPDATE SET file_id=excluded.file_id,file_unique_id=excluded.file_unique_id,byte_size=excluded.byte_size,photo_only=MIN(photo_only,excluded.photo_only);

-- name: GetAlbum
SELECT topic_id,photo_only FROM album_files WHERE chat_id=? AND topic_id IN (?, -1) AND group_id=? ORDER BY topic_id DESC LIMIT 1;

-- name: AlbumFiles
SELECT msg_id,file_id,file_unique_id,byte_size FROM album_files WHERE chat_id=? AND topic_id=? AND group_id=? ORDER BY msg_id;

-- name: AlbumForMessage
SELECT group_id FROM album_files WHERE chat_id=? AND topic_id IN (?, -1) AND msg_id=? ORDER BY topic_id DESC LIMIT 1;

-- name: SessionHasMessage
SELECT 1 AS found FROM ai_session_messages WHERE session_id=? AND chat_id=? AND msg_id=?;
-- name: SetSessionSuspension
INSERT INTO ai_session_suspensions(session_id,until_at) VALUES(?,?)
ON CONFLICT(session_id) DO UPDATE SET until_at=excluded.until_at;

-- name: ResumeSession
DELETE FROM ai_session_suspensions WHERE session_id=?;

-- name: IsSessionSuspended
SELECT 1 AS found FROM ai_session_suspensions WHERE session_id=? AND (until_at IS NULL OR until_at>?);

-- name: GetSessionRequestOrigin
SELECT suppressed FROM ai_session_request_origins WHERE session_id=? AND chat_id=? AND msg_id=?;

-- name: LastSessionRequestOrigin
SELECT bot_streak FROM ai_session_request_origins WHERE session_id=? ORDER BY id DESC LIMIT 1;

-- name: SaveSessionRequestOrigin
INSERT INTO ai_session_request_origins(session_id,chat_id,msg_id,bot_streak,suppressed) VALUES(?,?,?,?,?);

-- name: IsLoopSuppressedRequest
SELECT 1 AS found FROM ai_session_request_origins WHERE chat_id=? AND msg_id=? AND suppressed=1 LIMIT 1;

-- name: SaveMedia
INSERT INTO media_objects(file_unique_id,file_id,byte_size,mime_type) VALUES(?,?,?,?)
ON CONFLICT(file_unique_id) DO UPDATE SET file_id=excluded.file_id;

-- name: SaveMessageMedia
INSERT INTO ai_message_media(chat_id,msg_id,ordinal,file_unique_id,media_kind) VALUES(?,?,?,?,?)
ON CONFLICT(chat_id,msg_id,ordinal) DO NOTHING;

-- name: MessageMedia
SELECT o.file_unique_id,o.file_id,o.byte_size,o.mime_type,mm.media_kind,mm.unavailable
FROM ai_message_media mm LEFT JOIN media_objects o USING(file_unique_id)
WHERE mm.chat_id=? AND mm.msg_id=? ORDER BY mm.ordinal;

-- name: UpdateMediaFileId
UPDATE media_objects SET file_id=? WHERE file_unique_id=?;

-- name: SessionUsage
SELECT COALESCE(SUM(input_tokens),0) AS total_input_tokens,
COALESCE(SUM(output_tokens),0) AS total_output_tokens,
COALESCE(SUM(cached_input_tokens),0) AS total_cached_input_tokens FROM ai_runs WHERE session_id=?;

-- name: UnavailableMediaCount
SELECT COUNT(*) AS count FROM ai_message_media WHERE unavailable=1;

-- name: LoadAiContextMessages
SELECT sm.chat_id,sm.msg_id,sm.role,sm.quote_part,sm.context_only,
m.sent_at,m.user_id,m.username,m.atable_username,m.msg_type,m.text,m.reply_to_msg_id,
r.assistant_payload,r.assistant_payload_format
FROM ai_session_messages sm JOIN ai_messages m ON m.chat_id=sm.chat_id AND m.msg_id=sm.msg_id
LEFT JOIN ai_runs r ON r.response_chat_id=m.chat_id AND r.response_msg_id=m.msg_id AND r.status='delivered'
WHERE sm.session_id=? AND (sm.context_only=0 OR ?=1)
AND NOT EXISTS (
 SELECT 1 FROM ai_runs failed
 WHERE failed.session_id=sm.session_id AND failed.request_chat_id=sm.chat_id
 AND failed.request_msg_id=sm.msg_id AND failed.status='model_failed'
) ORDER BY sm.position;

-- name: AdminOverview
SELECT count(*) AS requests, coalesce(sum(input_tokens),0) AS inputTokens,
       coalesce(sum(output_tokens),0) AS outputTokens, coalesce(sum(cached_input_tokens),0) AS cachedTokens,
       count(*) FILTER (WHERE status='model_failed') AS modelFailed,
       count(*) FILTER (WHERE status='delivery_failed') AS deliveryFailed
FROM ai_runs WHERE requested_at>=? AND requested_at<?;

-- name: AdminRequestTrend
SELECT date(requested_at+28800,'unixepoch') AS date, count(*) AS requests
FROM ai_runs WHERE requested_at>=? AND requested_at<? GROUP BY date ORDER BY date;

-- name: AdminGroups
WITH known(id) AS (
  SELECT value FROM json_each(?1) UNION SELECT chat_id FROM group_directory
  UNION SELECT id FROM chat_cfg UNION SELECT chat_id FROM ai_sessions UNION SELECT chat_id FROM chat_stat_daily
  UNION SELECT chat_id FROM ai_chat_settings UNION SELECT chat_id FROM ai_system_prompts UNION SELECT chat_id FROM ai_group_prompts
), named AS (
  SELECT k.id, coalesce(nullif(g.title,''),(SELECT s.chat_name FROM ai_sessions s
    WHERE s.chat_id=k.id AND length(trim(s.chat_name))>0 ORDER BY updated_at DESC,id DESC LIMIT 1),
    cast(k.id AS text)) AS name, g.avatar_unique_id IS NOT NULL AS hasAvatar,
    k.id IN (SELECT value FROM json_each(?4)) AS aiEnabled,
    coalesce(d.message_count,0) AS yesterdayMessages
  FROM known k LEFT JOIN group_directory g ON g.chat_id=k.id
  LEFT JOIN chat_cfg cfg ON cfg.id=k.id
  LEFT JOIN chat_stat_daily d ON d.chat_id=k.id AND d.stat_date=cast((?5+coalesce(cfg.timezone,28800))/86400 AS integer)-1
  WHERE (k.id=?2 OR (?2 IS NULL AND k.id<0 AND coalesce(g.is_group,1)=1))
)
SELECT * FROM named WHERE (instr(lower(name),lower(?3))>0 OR instr(cast(id AS text),?3)>0)
AND (?6=0 OR aiEnabled=1)
-- page-order
ORDER BY yesterdayMessages DESC,name COLLATE NOCASE,id LIMIT ?7 OFFSET ?8;

-- name: EnrollConfiguredGroups
INSERT OR IGNORE INTO group_directory(chat_id) SELECT value FROM json_each(?) WHERE value<0;

-- name: ObserveGroup
INSERT INTO group_directory(chat_id,title,avatar_file_id,avatar_unique_id) VALUES(?1,?2,?3,?4)
ON CONFLICT(chat_id) DO UPDATE SET title=coalesce(excluded.title,group_directory.title),is_group=1,
  avatar_file_id=CASE WHEN ?5 THEN excluded.avatar_file_id ELSE group_directory.avatar_file_id END,
  avatar_unique_id=CASE WHEN ?5 THEN excluded.avatar_unique_id ELSE group_directory.avatar_unique_id END
WHERE title IS NOT excluded.title OR is_group=0 OR (?5 AND avatar_file_id IS NOT excluded.avatar_file_id);

-- name: DueGroupProfile
SELECT chat_id,title,avatar_file_id FROM group_directory WHERE is_group=1 AND next_check<=?1
ORDER BY next_check,(chat_id IN (SELECT value FROM json_each(?2))) DESC,chat_id LIMIT 1;

-- name: StoreGroupProfile
UPDATE group_directory SET title=?1,avatar_file_id=?2,avatar_unique_id=?3,next_check=?4,is_group=?5
WHERE chat_id=?6 AND title IS ?7 AND avatar_file_id IS ?8;

-- name: DeferGroupProfile
UPDATE group_directory SET next_check=? WHERE chat_id=?;

-- name: GroupAvatar
SELECT avatar_file_id AS fileId FROM group_directory WHERE chat_id=? AND is_group=1 AND avatar_file_id IS NOT NULL;

-- name: AdminGroupTopics
SELECT 0 AS topicId UNION SELECT coalesce(topic_id,0) FROM ai_sessions WHERE chat_id=?1
UNION SELECT topic_id FROM ai_system_prompts WHERE chat_id=?1 ORDER BY topicId;

-- name: AdminStatsDays
SELECT stat_date AS day,message_count AS messages,photo_count AS photos,video_count AS videos,
       sticker_count AS stickers,forward_count AS forwards
FROM chat_stat_daily WHERE chat_id=? AND stat_date BETWEEN ? AND ? ORDER BY stat_date;

-- name: AdminStatsHours
SELECT cast(bucket/6 AS integer) AS hour,sum(message_count) AS messages
FROM chat_stat_bucket_daily WHERE chat_id=? AND stat_date BETWEEN ? AND ? GROUP BY hour;

-- name: AdminStatsRanking
SELECT s.user_id AS userId,coalesce(nullif(trim(u.first_name || ' ' || coalesce(u.last_name,'')),''),
        nullif(u.username,''),cast(s.user_id AS text)) AS name,sum(s.message_count) AS messages
FROM chat_stat_user_daily s LEFT JOIN users u ON s.user_id=u.user_id
WHERE chat_id=? AND stat_date BETWEEN ? AND ? GROUP BY s.user_id
ORDER BY messages DESC,s.user_id LIMIT 10;

-- name: AdminSessions
SELECT s.id,s.chat_id AS chatId,s.chat_name AS chatName,coalesce(s.topic_id,0) AS topicId,
       s.provider,s.model,s.updated_at AS updatedAt,s.status,
       p.session_id IS NOT NULL AS suspended,p.until_at AS untilAt
FROM ai_sessions s LEFT JOIN ai_session_suspensions p
ON p.session_id=s.id AND (p.until_at IS NULL OR p.until_at>?1)
WHERE (?2 IS NULL OR s.chat_id=?2) AND (?3 IS NULL OR coalesce(s.topic_id,0)=?3)
  AND (?4 IS NULL OR s.id=?4)
-- page-order
ORDER BY updatedAt DESC,s.id DESC LIMIT ?5 OFFSET ?6;

-- name: AdminRuns
SELECT r.id,r.session_id AS sessionId,r.request_chat_id AS chatId,coalesce(s.topic_id,0) AS topicId,
       r.request_msg_id AS requestMessageId,r.status,r.model,r.provider,
       r.requested_at AS requestedAt,r.completed_at AS completedAt,
       r.input_tokens AS inputTokens,r.output_tokens AS outputTokens,r.cached_input_tokens AS cachedTokens,
       CASE WHEN r.error_code IN ('Error','TypeError','TimeoutError','AbortError','HttpError','GrammyError',
         'AI_APICallError','AI_RetryError','AI_NoContentGeneratedError','AI_InvalidResponseDataError')
         THEN r.error_code WHEN r.error_code IS NOT NULL THEN 'Error' END AS errorCode,
       r.status IN ('generated','delivery_failed') AND r.request_chat_id=s.chat_id
         AND r.provider=s.provider AND r.model=s.model
         AND (r.assistant_payload IS NOT NULL OR r.response_text IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM ai_runs newer WHERE newer.session_id=s.id AND newer.id>r.id)
         AND NOT EXISTS (SELECT 1 FROM ai_session_suspensions p
           WHERE p.session_id=s.id AND (p.until_at IS NULL OR p.until_at>?1))
         AND r.request_chat_id IN (SELECT value FROM json_each(?2)) AS recoverable
FROM ai_runs r JOIN ai_sessions s ON s.id=r.session_id
WHERE (?3 IS NULL OR r.request_chat_id=?3) AND (?4 IS NULL OR r.session_id=?4)
  AND (?5 IS NULL OR r.status=?5) AND (?6 IS NULL OR r.requested_at>=?6 AND r.requested_at<?6+86400)
  AND (?7 IS NULL OR r.id=?7)
-- page-order
ORDER BY r.id DESC LIMIT ?8 OFFSET ?9;

-- name: AdminRunIsLatest
SELECT id FROM ai_runs WHERE session_id=? ORDER BY id DESC LIMIT 1;

-- name: AdminUsage
SELECT CASE ?1 WHEN 'chat' THEN cast(request_chat_id AS text) WHEN 'provider' THEN provider
         WHEN 'model' THEN model WHEN 'date' THEN date(requested_at+28800,'unixepoch') END AS key,
       count(*) AS requests,coalesce(sum(input_tokens),0) AS inputTokens,
       coalesce(sum(output_tokens),0) AS outputTokens,coalesce(sum(cached_input_tokens),0) AS cachedTokens
FROM ai_runs WHERE requested_at>=?2 AND requested_at<?3 AND (?4 IS NULL OR request_chat_id=?4)
  AND (?5 IS NULL OR provider=?5) AND (?6 IS NULL OR model=?6)
GROUP BY key
-- page-order
ORDER BY CASE WHEN ?1='date' THEN key END DESC,(inputTokens+outputTokens) DESC,key
LIMIT ?7 OFFSET ?8;

-- name: AdminDownloads
SELECT title,uploader,url,audio_only AS audioOnly,resolution,upload_count AS uploadCount
FROM yt_dl_results WHERE (?1 IS NULL OR audio_only=?1)
AND (instr(lower(title),lower(?2))>0 OR instr(lower(uploader),lower(?2))>0 OR instr(lower(url),lower(?2))>0)
-- page-order
ORDER BY upload_count DESC,url,audio_only,resolution LIMIT ?3 OFFSET ?4;

-- name: AdminGallery
SELECT file_uid AS id,bot_rate AS botRate,CASE WHEN gallery_rate=-1 THEN -1 ELSE user_rate END AS userRate,gallery_rate AS galleryRate,owner_rate AS ownerRate,rate_user_count AS ratingCount,
       width,height,theme_color AS themeColor
FROM saved_pics WHERE gallery_rate BETWEEN ? AND ?
-- page-order
ORDER BY gallery_rate DESC,rand_key DESC LIMIT ? OFFSET ?;

-- name: AdminGalleryFile
SELECT file_id AS fileId FROM saved_pics WHERE file_uid=?;

-- name: AdminRatePictures
UPDATE saved_pics SET owner_rate=? WHERE file_uid IN (SELECT value FROM json_each(?)) RETURNING file_uid;

-- name: RandomPictureFromPivot
SELECT file_uid,file_id FROM saved_pics WHERE gallery_rate=? AND rand_key>? ORDER BY rand_key LIMIT 1;

-- name: FirstPictureForRate
SELECT file_uid,file_id FROM saved_pics WHERE gallery_rate=? ORDER BY rand_key LIMIT 1;

-- name: GroupPrompt
SELECT prompt FROM ai_group_prompts WHERE chat_id=?;

-- name: SetGroupPrompt
INSERT INTO ai_group_prompts(chat_id,prompt,updated_at) VALUES(?,?,?)
ON CONFLICT(chat_id) DO UPDATE SET prompt=excluded.prompt,updated_at=excluded.updated_at;

-- name: ResetGroupPrompt
DELETE FROM ai_group_prompts WHERE chat_id=?;

-- name: SaveGalleryPicture
INSERT INTO saved_pics(file_uid,file_id,bot_rate,rand_key,width,height) VALUES(?,?,?,?,?,?)
ON CONFLICT(file_uid) DO UPDATE SET file_id=excluded.file_id,bot_rate=excluded.bot_rate,
  width=excluded.width,height=excluded.height;

-- name: FillGalleryMetadata
UPDATE saved_pics SET width=coalesce(width,?1),height=coalesce(height,?2),theme_color=coalesce(theme_color,?3)
WHERE file_uid=?4 AND (width IS NULL OR height IS NULL OR (theme_color IS NULL AND ?3 IS NOT NULL));

-- name: GalleryPictureForScore
SELECT file_id,bot_rate,gallery_rate AS user_rate,user_rating_sum,rate_user_count
FROM saved_pics WHERE file_uid=?;

-- name: GalleryVoteState
SELECT p.gallery_rate AS effective,r.rating FROM saved_pics p
LEFT JOIN saved_pics_rating r ON r.file_uid=p.file_uid AND r.user_id=?2 WHERE p.file_uid=?1;

-- name: SetSessionModel
UPDATE ai_sessions SET provider=?,model=?,history_rebuild_lossy=1,updated_at=? WHERE id=?;

-- name: ClearSessionProviderState
DELETE FROM ai_session_provider_state WHERE session_id=?;

-- name: RedirectPendingGeminiRuns
UPDATE ai_runs SET model=? WHERE session_id=? AND provider='gemini' AND model=? AND status='pending';
