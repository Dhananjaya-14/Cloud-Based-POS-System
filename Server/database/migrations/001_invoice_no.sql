-- Invoice numbers: <company>-<branch>-<sequence>, e.g. MON-KAN-000001.
-- The database assigns them when an order is created, so every screen that
-- creates orders gets one. Safe to run more than once.

BEGIN;

-- One counter per branch. The prefix is fixed on first use, so renaming a
-- company or branch does not change the series.
CREATE TABLE IF NOT EXISTS invoice_counter (
  b_id     UUID PRIMARY KEY REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  prefix   TEXT NOT NULL UNIQUE,
  last_no  BIGINT NOT NULL DEFAULT 0
);

ALTER TABLE "ORDER" ADD COLUMN IF NOT EXISTS invoice_no TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS order_invoice_no_key ON "ORDER"(invoice_no);

CREATE OR REPLACE FUNCTION next_invoice_no(branch UUID) RETURNS TEXT AS $$
DECLARE
  counter  invoice_counter%ROWTYPE;
  base     TEXT;
  attempt  INT := 1;
BEGIN
  LOOP
    -- The row lock makes simultaneous orders of a branch take turns
    UPDATE invoice_counter SET last_no = last_no + 1 WHERE b_id = branch RETURNING * INTO counter;
    IF FOUND THEN
      RETURN counter.prefix || '-' || lpad(counter.last_no::text, greatest(6, length(counter.last_no::text)), '0');
    END IF;

    -- First order of this branch: first 3 letters of the company and branch names
    SELECT COALESCE(NULLIF(upper(left(regexp_replace(c.com_name, '[^A-Za-z0-9]', '', 'g'), 3)), ''), 'COM')
           || '-' ||
           COALESCE(NULLIF(upper(left(regexp_replace(b."B_name", '[^A-Za-z0-9]', '', 'g'), 3)), ''), 'BR')
      INTO base
      FROM "Branch" b LEFT JOIN "Company" c ON c.com_id = b.com_id
     WHERE b."B_id" = branch;
    IF base IS NULL THEN RETURN NULL; END IF;

    BEGIN
      INSERT INTO invoice_counter (b_id, prefix)
      VALUES (branch, base || CASE WHEN attempt > 1 THEN attempt::text ELSE '' END);
    EXCEPTION WHEN unique_violation THEN
      -- Another branch has this prefix (MON-KAN2, ...), unless it was this one
      IF NOT EXISTS (SELECT 1 FROM invoice_counter WHERE b_id = branch) THEN
        attempt := attempt + 1;
      END IF;
    END;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION set_invoice_no() RETURNS trigger AS $$
BEGIN
  IF NEW.invoice_no IS NULL AND NEW.b_id IS NOT NULL THEN
    NEW.invoice_no := next_invoice_no(NEW.b_id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_invoice_no ON "ORDER";
CREATE TRIGGER order_invoice_no BEFORE INSERT ON "ORDER"
  FOR EACH ROW EXECUTE FUNCTION set_invoice_no();

-- Number the orders that already exist, oldest first
DO $$
DECLARE o RECORD;
BEGIN
  FOR o IN SELECT or_id, b_id FROM "ORDER"
            WHERE invoice_no IS NULL AND b_id IS NOT NULL
            ORDER BY or_date, or_time, or_id
  LOOP
    UPDATE "ORDER" SET invoice_no = next_invoice_no(o.b_id) WHERE or_id = o.or_id;
  END LOOP;
END $$;

COMMIT;
