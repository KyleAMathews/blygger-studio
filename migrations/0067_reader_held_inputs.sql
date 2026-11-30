-- Unheld imports are not ranking inputs: loadReaderHistory joins subscriptions.
-- Preserve OLD and NEW membership when an imported identity moves. Subscription
-- insertion/deletion still invalidates when it holds/leaves stored imports.
-- Reading also tracks private history: its cursor generation fences builders
-- when a ranking-state row is absent. Retire proofs minted under the old guards.

DROP TRIGGER IF EXISTS reader_order_imported_insert;
CREATE TRIGGER reader_order_imported_insert
AFTER INSERT ON imported_items
WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=NEW.subscription_id)
BEGIN
  INSERT INTO reading_order_state(id,generation,inputs) VALUES(1,'',1)
  ON CONFLICT(id) DO UPDATE SET inputs=inputs+1;
END;

DROP TRIGGER IF EXISTS reader_order_imported_delete;
CREATE TRIGGER reader_order_imported_delete
AFTER DELETE ON imported_items
WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=OLD.subscription_id)
BEGIN
  INSERT INTO reading_order_state(id,generation,inputs) VALUES(1,'',1)
  ON CONFLICT(id) DO UPDATE SET inputs=inputs+1;
END;

DROP TRIGGER IF EXISTS reader_order_imported_update;
CREATE TRIGGER reader_order_imported_update
AFTER UPDATE ON imported_items
WHEN EXISTS(SELECT 1 FROM subscriptions WHERE id=OLD.subscription_id OR id=NEW.subscription_id)
  AND (OLD."subscription_id" IS NOT NEW."subscription_id" OR OLD."remote_id" IS NOT NEW."remote_id" OR OLD."kind" IS NOT NEW."kind" OR OLD."state" IS NOT NEW."state" OR OLD."version" IS NOT NEW."version" OR OLD."created" IS NOT NEW."created" OR OLD."updated" IS NOT NEW."updated" OR OLD."observed_at" IS NOT NEW."observed_at" OR OLD."l0" IS NOT NEW."l0" OR OLD."changelog_json" IS NOT NEW."changelog_json" OR OLD."maintenance_json" IS NOT NEW."maintenance_json" OR OLD."transclusions_json" IS NOT NEW."transclusions_json")
BEGIN
  INSERT INTO reading_order_state(id,generation,inputs) VALUES(1,'',1)
  ON CONFLICT(id) DO UPDATE SET inputs=inputs+1;
END;


-- Include private item metadata in Reading; retain the prior feed dependencies.
DROP TRIGGER IF EXISTS change_items_update;
CREATE TRIGGER change_items_update
AFTER UPDATE ON items
WHEN OLD."content_md" IS NOT NEW."content_md" OR OLD."created" IS NOT NEW."created" OR OLD."dirty" IS NOT NEW."dirty" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."highlight_override" IS NOT NEW."highlight_override" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."responses_override" IS NOT NEW."responses_override" OR OLD."show_responses" IS NOT NEW."show_responses" OR OLD."status" IS NOT NEW."status" OR OLD."stub_of" IS NOT NEW."stub_of" OR OLD."tk_provenance_json" IS NOT NEW."tk_provenance_json" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."revision" IS NOT NEW."revision" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail" OR OLD."tangled_from" IS NOT NEW."tangled_from" OR OLD."private_taint" IS NOT NEW."private_taint"
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(CASE WHEN (OLD.status IN ('public','withdrawn','private') OR NEW.status IN ('public','withdrawn','private')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version" OR OLD."bg_reasons" IS NOT NEW."bg_reasons" OR OLD."bg_detail" IS NOT NEW."bg_detail") THEN 1 ELSE 0 END),
    hoppers=hoppers+(CASE WHEN (OLD.id IS NOT NEW.id OR OLD.status IS NOT NEW.status OR OLD."private_taint" IS NOT NEW."private_taint") AND EXISTS(SELECT 1 FROM hopper_items WHERE subscription_id = '~own' AND (remote_id = OLD.id OR remote_id = NEW.id)) THEN 1 ELSE 0 END),
    feed=feed+(CASE WHEN ((OLD.status IN ('public','withdrawn') OR NEW.status IN ('public','withdrawn')) AND (OLD."created" IS NOT NEW."created" OR OLD."fork_cite" IS NOT NEW."fork_cite" OR OLD."forked_from" IS NOT NEW."forked_from" OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" OR OLD."status" IS NOT NEW."status" OR OLD."updated" IS NOT NEW."updated" OR OLD."version" IS NOT NEW."version")) OR OLD."id" IS NOT NEW."id" OR OLD."kind" IS NOT NEW."kind" THEN 1 ELSE 0 END)
  WHERE id=1;
END;


DROP TRIGGER IF EXISTS change_private_versions_insert;
CREATE TRIGGER change_private_versions_insert
AFTER INSERT ON private_versions
WHEN EXISTS(SELECT 1 FROM items WHERE id=NEW.item_id AND status='private')
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET reading=reading+1 WHERE id=1;
END;

DROP TRIGGER IF EXISTS change_private_versions_delete;
CREATE TRIGGER change_private_versions_delete
AFTER DELETE ON private_versions
WHEN EXISTS(SELECT 1 FROM items WHERE id=OLD.item_id AND status='private')
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET reading=reading+1 WHERE id=1;
END;

DROP TRIGGER IF EXISTS change_private_versions_update;
CREATE TRIGGER change_private_versions_update
AFTER UPDATE ON private_versions
WHEN EXISTS(SELECT 1 FROM items WHERE (id=OLD.item_id OR id=NEW.item_id) AND status='private')
  AND (OLD.item_id IS NOT NEW.item_id OR OLD.version IS NOT NEW.version OR OLD.content_md IS NOT NEW.content_md OR OLD.content_html IS NOT NEW.content_html OR OLD.published_at IS NOT NEW.published_at OR OLD.note IS NOT NEW.note)
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET reading=reading+1 WHERE id=1;
END;


-- Hidden is not gone: inserting/deleting an own item can hide/reveal an
-- existing dangling membership. Track that response in hoppers, not Reading.

DROP TRIGGER IF EXISTS change_items_insert;
CREATE TRIGGER change_items_insert
AFTER INSERT ON items
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(1),
    hoppers=hoppers+(CASE WHEN (NEW.status='private' OR (NEW.status='draft' AND NEW.private_taint=1)) AND EXISTS(SELECT 1 FROM hopper_items WHERE subscription_id='~own' AND remote_id=NEW.id) THEN 1 ELSE 0 END),
    feed=feed+(1)
  WHERE id=1;
END;

DROP TRIGGER IF EXISTS change_items_delete;
CREATE TRIGGER change_items_delete
AFTER DELETE ON items
BEGIN
  SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);
  UPDATE change_state SET
    items=items+(1),
    reading=reading+(1),
    hoppers=hoppers+(CASE WHEN (OLD.status='private' OR (OLD.status='draft' AND OLD.private_taint=1)) AND EXISTS(SELECT 1 FROM hopper_items WHERE subscription_id='~own' AND remote_id=OLD.id) THEN 1 ELSE 0 END),
    feed=feed+(1)
  WHERE id=1;
END;

-- Future triggers cannot revoke receipts and cursors minted before this repair.
UPDATE reading_order_state SET generation = '' WHERE id=1;
UPDATE change_state SET reading=reading+1 WHERE id=1;
