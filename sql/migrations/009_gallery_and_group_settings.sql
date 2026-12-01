-- Owner moderation survives new votes and repeat automatic analysis of the same photo.
ALTER TABLE saved_pics ADD COLUMN owner_rate INTEGER CHECK (owner_rate BETWEEN -1 AND 7);
ALTER TABLE saved_pics ADD COLUMN gallery_rate INTEGER
  GENERATED ALWAYS AS (coalesce(owner_rate,user_rate)) VIRTUAL;
CREATE INDEX idx_saved_pics_gallery_rate ON saved_pics(gallery_rate,rand_key);

DROP TRIGGER saved_pics_update_trigger;
DROP TRIGGER saved_pics_insert_trigger;
DROP TRIGGER saved_pics_delete_trigger;
DELETE FROM pic_rate_counter;
INSERT INTO pic_rate_counter(rate,count) SELECT gallery_rate,count(*) FROM saved_pics GROUP BY gallery_rate;

CREATE TRIGGER saved_pics_update_trigger AFTER UPDATE ON saved_pics
WHEN new.gallery_rate <> old.gallery_rate BEGIN
  UPDATE pic_rate_counter SET count=count-1 WHERE rate=old.gallery_rate;
  INSERT INTO pic_rate_counter(rate,count) VALUES(new.gallery_rate,1)
    ON CONFLICT(rate) DO UPDATE SET count=count+1;
END;
CREATE TRIGGER saved_pics_insert_trigger AFTER INSERT ON saved_pics BEGIN
  INSERT INTO pic_rate_counter(rate,count) VALUES(new.gallery_rate,1)
    ON CONFLICT(rate) DO UPDATE SET count=count+1;
END;
CREATE TRIGGER saved_pics_delete_trigger AFTER DELETE ON saved_pics BEGIN
  UPDATE pic_rate_counter SET count=count-1 WHERE rate=old.gallery_rate;
END;

-- Separate the whole-group fallback from the historical general-topic (0) override.
CREATE TABLE ai_group_prompts (
  chat_id INTEGER PRIMARY KEY,
  prompt TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

ALTER TABLE saved_pics ADD COLUMN width INTEGER CHECK (width>0);
ALTER TABLE saved_pics ADD COLUMN height INTEGER CHECK (height>0);
ALTER TABLE saved_pics ADD COLUMN theme_color TEXT CHECK (theme_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]');
