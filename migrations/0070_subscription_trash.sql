-- Unsubscribe trash (ROADMAP row 182, session 96). Unsubscribing used to
-- delete at once; now the subscription and the owner's own marks on its items
-- (hopper memberships, thumbs, read state) move here for 30 days, like an
-- email trash. Restoring, or subscribing to the same source again, copies them
-- back and re-imports the items, which are not kept: the source still has them.
-- The daily tick deletes what is older (src/importer/trash.ts).
--
-- Shadow tables rather than a trashed flag on `subscriptions`, which some fifty
-- queries read: nothing outside trash.ts reads these. Columns are explicit, so a
-- column later added to a source table is not kept here until added here too.
-- Numbered 0070: 0069 is taken by blygger-studio#223.
CREATE TABLE subscription_trash (
  id TEXT PRIMARY KEY,                  -- the subscription's own id, kept so restored rows key the same
  kind TEXT NOT NULL,
  origin TEXT NOT NULL,
  feed_url TEXT NOT NULL,
  hopper_feed TEXT,
  title TEXT NOT NULL,
  title_auto INTEGER NOT NULL,
  status TEXT NOT NULL,
  in_blogroll INTEGER NOT NULL,
  surface TEXT,
  background INTEGER NOT NULL,
  created TEXT NOT NULL,
  trashed_at TEXT NOT NULL
);
CREATE INDEX subscription_trash_age ON subscription_trash(trashed_at);

CREATE TABLE trash_hopper_items (
  hopper_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (subscription_id, hopper_id, remote_id)
);

CREATE TABLE trash_signals (
  subscription_id TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  thumb INTEGER NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (subscription_id, remote_id)
);

CREATE TABLE trash_read_state (
  subscription_id TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  read_version INTEGER,
  updated TEXT NOT NULL,
  unread_at TEXT,
  PRIMARY KEY (subscription_id, remote_id)
);
