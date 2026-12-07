-- The provider selects exactly one backend. A derived column keeps old and new writes consistent.
ALTER TABLE ai_sessions ADD COLUMN backend TEXT GENERATED ALWAYS AS
  (CASE WHEN provider='agy' THEN 'agy' ELSE 'sdk' END) VIRTUAL;
ALTER TABLE ai_runs ADD COLUMN backend TEXT GENERATED ALWAYS AS
  (CASE WHEN provider='agy' THEN 'agy' ELSE 'sdk' END) VIRTUAL;
