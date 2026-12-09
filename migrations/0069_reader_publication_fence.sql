-- Migrations run while a predecessor Worker can still have a ranking
-- publication in flight. Clearing its receipt alone leaves its input fence
-- valid. Advance that fence, including when the old Worker saw no state row.
INSERT INTO reading_order_state (id, generation, inputs) VALUES (1, '', 1)
ON CONFLICT (id) DO UPDATE SET generation = '', inputs = inputs + 1;

-- A previously accepted cursor may have been built from those stale positions.
UPDATE change_state SET reading = reading + 1 WHERE id = 1;
