-- Collection-specific revisions: private Reading history and own hopper
-- visibility do not change imported labels, imported entries or the catalog.
-- Keep one change_state write per source event, alongside the existing effects.
-- New names also retire pre-split cursor identities without changing the epoch.

ALTER TABLE change_state ADD COLUMN imports INTEGER NOT NULL DEFAULT 0 CHECK(typeof(imports)='integer' AND imports BETWEEN 0 AND 9007199254740991);
ALTER TABLE change_state ADD COLUMN hopper_catalog INTEGER NOT NULL DEFAULT 0 CHECK(typeof(hopper_catalog)='integer' AND hopper_catalog BETWEEN 0 AND 9007199254740991);
ALTER TABLE change_state ADD COLUMN imported_memberships INTEGER NOT NULL DEFAULT 0 CHECK(typeof(imported_memberships)='integer' AND imported_memberships BETWEEN 0 AND 9007199254740991);

ALTER TABLE change_state ADD COLUMN imported_signals INTEGER NOT NULL DEFAULT 0 CHECK(typeof(imported_signals)='integer' AND imported_signals BETWEEN 0 AND 9007199254740991);

ALTER TABLE change_state ADD COLUMN thumb_labels INTEGER NOT NULL DEFAULT 0 CHECK(typeof(thumb_labels)='integer' AND thumb_labels BETWEEN 0 AND 9007199254740991);

-- Keep the existing trailing-slash equivalence without scanning all signals
-- to find a subscription with the same origin. Each matching target can then
-- use signals' (subscription_id, remote_id) primary key.
CREATE INDEX subscriptions_origin_normalized ON subscriptions(rtrim(origin,'/'));
DROP TRIGGER change_imported_items_insert;
CREATE TRIGGER change_imported_items_insert
AFTER INSERT ON imported_items
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET thumb_labels=thumb_labels+(CASE WHEN EXISTS(SELECT 1 FROM subscriptions source JOIN subscriptions target ON rtrim(target.origin,'/')=rtrim(source.origin,'/') JOIN signals sig ON sig.subscription_id=target.id AND sig.remote_id=NEW.remote_id WHERE source.id=NEW.subscription_id AND source.hopper_feed IS NULL) THEN 1 ELSE 0 END), imports=imports+(CASE WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=NEW.subscription_id) THEN 1 ELSE 0 END), reading=reading+1,
    hoppers=hoppers+(CASE WHEN EXISTS(SELECT 1 FROM hopper_items WHERE (subscription_id=NEW.subscription_id AND remote_id=NEW.remote_id)) THEN 1 ELSE 0 END), feed=feed+1 WHERE id=1;
END;

DROP TRIGGER change_imported_items_update;
CREATE TRIGGER change_imported_items_update
AFTER UPDATE ON imported_items
WHEN OLD."author_json" IS NOT NEW."author_json" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."forked_from_json" IS NOT NEW."forked_from_json" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."kind" IS NOT NEW."kind" OR OLD."l0" IS NOT NEW."l0" OR OLD."media_json" IS NOT NEW."media_json" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."page" IS NOT NEW."page" OR OLD."pinned_version_retained" IS NOT NEW."pinned_version_retained" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."state" IS NOT NEW."state" OR OLD."stub_of_json" IS NOT NEW."stub_of_json" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."syndication_json" IS NOT NEW."syndication_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json" OR OLD."links_json" IS NOT NEW."links_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail" OR OLD."changelog_json" IS NOT NEW."changelog_json" OR OLD."maintenance_json" IS NOT NEW."maintenance_json"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET thumb_labels=thumb_labels+(CASE WHEN (OLD.content_html IS NOT NEW.content_html OR OLD.subscription_id IS NOT NEW.subscription_id OR OLD.remote_id IS NOT NEW.remote_id) AND (EXISTS(SELECT 1 FROM subscriptions source JOIN subscriptions target ON rtrim(target.origin,'/')=rtrim(source.origin,'/') JOIN signals sig ON sig.subscription_id=target.id AND sig.remote_id=OLD.remote_id WHERE source.id=OLD.subscription_id AND source.hopper_feed IS NULL) OR EXISTS(SELECT 1 FROM subscriptions source JOIN subscriptions target ON rtrim(target.origin,'/')=rtrim(source.origin,'/') JOIN signals sig ON sig.subscription_id=target.id AND sig.remote_id=NEW.remote_id WHERE source.id=NEW.subscription_id AND source.hopper_feed IS NULL)) THEN 1 ELSE 0 END), imports=imports+(CASE WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=OLD.subscription_id OR id=NEW.subscription_id) AND (OLD."author_json" IS NOT NEW."author_json" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."forked_from_json" IS NOT NEW."forked_from_json" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."kind" IS NOT NEW."kind" OR OLD."l0" IS NOT NEW."l0" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."page" IS NOT NEW."page" OR OLD."pinned_version_retained" IS NOT NEW."pinned_version_retained" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."state" IS NOT NEW."state" OR OLD."stub_of_json" IS NOT NEW."stub_of_json" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."syndication_json" IS NOT NEW."syndication_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version") THEN 1 ELSE 0 END),
    reading=reading+(1),
    hoppers=hoppers+(CASE WHEN (OLD."author_json" IS NOT NEW."author_json" OR OLD."content_hash" IS NOT NEW."content_hash" OR OLD."content_html" IS NOT NEW."content_html" OR OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."forked_from_json" IS NOT NEW."forked_from_json" OR OLD."generated_json" IS NOT NEW."generated_json" OR OLD."kind" IS NOT NEW."kind" OR OLD."l0" IS NOT NEW."l0" OR OLD."media_json" IS NOT NEW."media_json" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."page" IS NOT NEW."page" OR OLD."pinned_version_retained" IS NOT NEW."pinned_version_retained" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."state" IS NOT NEW."state" OR OLD."stub_of_json" IS NOT NEW."stub_of_json" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."syndication_json" IS NOT NEW."syndication_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version") AND EXISTS(SELECT 1 FROM hopper_items WHERE (subscription_id=OLD.subscription_id AND remote_id=OLD.remote_id) OR (subscription_id=NEW.subscription_id AND remote_id=NEW.remote_id)) THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN (OLD."kind" IS NOT NEW."kind" OR OLD."page" IS NOT NEW."page" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."subscription_id" IS NOT NEW."subscription_id") THEN 1 ELSE 0 END)
  WHERE id=1;
END;

DROP TRIGGER change_imported_items_delete;
CREATE TRIGGER change_imported_items_delete
AFTER DELETE ON imported_items
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET thumb_labels=thumb_labels+(CASE WHEN EXISTS(SELECT 1 FROM subscriptions source JOIN subscriptions target ON rtrim(target.origin,'/')=rtrim(source.origin,'/') JOIN signals sig ON sig.subscription_id=target.id AND sig.remote_id=OLD.remote_id WHERE source.id=OLD.subscription_id AND source.hopper_feed IS NULL) THEN 1 ELSE 0 END), imports=imports+(CASE WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=OLD.subscription_id) THEN 1 ELSE 0 END), reading=reading+1,
    hoppers=hoppers+(CASE WHEN EXISTS(SELECT 1 FROM hopper_items WHERE (subscription_id=OLD.subscription_id AND remote_id=OLD.remote_id)) THEN 1 ELSE 0 END), feed=feed+1 WHERE id=1;
END;

DROP TRIGGER change_hoppers_insert;
CREATE TRIGGER change_hoppers_insert
AFTER INSERT ON hoppers
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET hopper_catalog=hopper_catalog+1,
    hoppers=hoppers+(1)
  WHERE id=1;
END;

DROP TRIGGER change_hoppers_update;
CREATE TRIGGER change_hoppers_update
AFTER UPDATE ON hoppers
WHEN OLD."created" IS NOT NEW."created" OR OLD."description" IS NOT NEW."description" OR OLD."id" IS NOT NEW."id" OR OLD."name" IS NOT NEW."name" OR OLD."public" IS NOT NEW."public" OR OLD."slug" IS NOT NEW."slug" OR OLD."slug_frozen" IS NOT NEW."slug_frozen"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET hopper_catalog=hopper_catalog+1,
    hoppers=hoppers+(1)
  WHERE id=1;
END;

DROP TRIGGER change_hoppers_delete;
CREATE TRIGGER change_hoppers_delete
AFTER DELETE ON hoppers
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET hopper_catalog=hopper_catalog+1,
    hoppers=hoppers+(1)
  WHERE id=1;
END;

DROP TRIGGER change_hopper_items_insert;
CREATE TRIGGER change_hopper_items_insert
AFTER INSERT ON hopper_items
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET imported_memberships=imported_memberships+(CASE WHEN (NEW.subscription_id <> '~own' AND EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=NEW.subscription_id AND i.remote_id=NEW.remote_id)) THEN 1 ELSE 0 END),
    hoppers=hoppers+(1)
  WHERE id=1;
END;

DROP TRIGGER change_hopper_items_update;
CREATE TRIGGER change_hopper_items_update
AFTER UPDATE ON hopper_items
WHEN OLD."added_at" IS NOT NEW."added_at" OR OLD."hopper_id" IS NOT NEW."hopper_id" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."subscription_id" IS NOT NEW."subscription_id"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET imported_memberships=imported_memberships+(CASE WHEN (OLD.hopper_id IS NOT NEW.hopper_id OR OLD.subscription_id IS NOT NEW.subscription_id OR OLD.remote_id IS NOT NEW.remote_id) AND ((OLD.subscription_id <> '~own' AND EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=OLD.subscription_id AND i.remote_id=OLD.remote_id)) OR (NEW.subscription_id <> '~own' AND EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=NEW.subscription_id AND i.remote_id=NEW.remote_id))) THEN 1 ELSE 0 END),
    hoppers=hoppers+(1)
  WHERE id=1;
END;

DROP TRIGGER change_hopper_items_delete;
CREATE TRIGGER change_hopper_items_delete
AFTER DELETE ON hopper_items
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET imported_memberships=imported_memberships+(CASE WHEN (OLD.subscription_id <> '~own' AND EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=OLD.subscription_id AND i.remote_id=OLD.remote_id)) THEN 1 ELSE 0 END),
    hoppers=hoppers+(1)
  WHERE id=1;
END;

-- Imported Reading returns thumbs only for held imported rows.
DROP TRIGGER change_signals_insert;
CREATE TRIGGER change_signals_insert
AFTER INSERT ON signals
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET imported_signals=imported_signals+(CASE WHEN EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=NEW.subscription_id AND i.remote_id=NEW.remote_id) THEN 1 ELSE 0 END),
    signals=signals+(1)
  WHERE id=1;
END;

-- Imported Reading returns thumbs only for held imported rows.
DROP TRIGGER change_signals_update;
CREATE TRIGGER change_signals_update
AFTER UPDATE ON signals
WHEN OLD."at" IS NOT NEW."at" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."thumb" IS NOT NEW."thumb"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET imported_signals=imported_signals+(CASE WHEN (OLD.subscription_id IS NOT NEW.subscription_id OR OLD.remote_id IS NOT NEW.remote_id OR OLD.thumb IS NOT NEW.thumb) AND (EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=OLD.subscription_id AND i.remote_id=OLD.remote_id) OR EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=NEW.subscription_id AND i.remote_id=NEW.remote_id)) THEN 1 ELSE 0 END),
    signals=signals+(1)
  WHERE id=1;
END;

-- Imported Reading returns thumbs only for held imported rows.
DROP TRIGGER change_signals_delete;
CREATE TRIGGER change_signals_delete
AFTER DELETE ON signals
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET imported_signals=imported_signals+(CASE WHEN EXISTS(SELECT 1 FROM imported_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE i.subscription_id=OLD.subscription_id AND i.remote_id=OLD.remote_id) THEN 1 ELSE 0 END),
    signals=signals+(1)
  WHERE id=1;
END;
