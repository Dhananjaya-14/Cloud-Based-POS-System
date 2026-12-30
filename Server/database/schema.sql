-- Cloud-Based POS System: database schema for a fresh local database.
-- Reconstructed from the SQL used in Server/ (the original tables were created
-- directly in Neon). Column names keep the exact quoting the code uses:
-- "B_id", "Com_id", "Bpro_id" etc. are case-sensitive.
--
-- IDs are UUIDv7 (time-ordered, needs PostgreSQL 18+). role_id and package_id
-- stay integers: they are fixed lookup values the code checks by number.
--
-- Run:  psql -h localhost -p 5433 -U postgres "POS-DB" -f Server/database/schema.sql

BEGIN;

-- ─── Plans, roles, companies, branches, users ──────────────────────────────

CREATE TABLE IF NOT EXISTS "Package" (
  package_id    SERIAL PRIMARY KEY,
  package_name  VARCHAR(255) NOT NULL,
  features      JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS "Role" (
  role_id    SERIAL PRIMARY KEY,
  role_name  VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS "Company" (
  com_id                  UUID PRIMARY KEY DEFAULT uuidv7(),
  com_name                VARCHAR(255) NOT NULL,
  c_status                BOOLEAN NOT NULL DEFAULT TRUE,
  c_email                 VARCHAR(255),
  reg_date                DATE DEFAULT CURRENT_DATE,
  location                TEXT,
  phone                   VARCHAR(50),
  package_id              INTEGER REFERENCES "Package"(package_id) ON DELETE SET NULL,
  bill_greeting           TEXT,
  bill_logo               TEXT,
  language_code           VARCHAR(10) DEFAULT 'en',
  service_charge_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  service_charge_rate     NUMERIC(5,2) NOT NULL DEFAULT 0,
  tax_enabled             BOOLEAN NOT NULL DEFAULT FALSE,
  tax_rate                NUMERIC(5,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "Branch" (
  "B_id"       UUID PRIMARY KEY DEFAULT uuidv7(),
  "B_name"     VARCHAR(255) NOT NULL,
  "B_email"    VARCHAR(255),
  "B_conNo"    VARCHAR(50),
  "B_address"  TEXT,
  com_id       UUID REFERENCES "Company"(com_id) ON DELETE CASCADE,
  "B_status"   BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE UNIQUE INDEX IF NOT EXISTS "Branch_email_per_company" ON "Branch" (com_id, "B_email");
CREATE UNIQUE INDEX IF NOT EXISTS "Branch_conNo_per_company" ON "Branch" (com_id, "B_conNo");

CREATE TABLE IF NOT EXISTS "User" (
  u_id          UUID PRIMARY KEY DEFAULT uuidv7(),
  u_fname       VARCHAR(100),
  u_lname       VARCHAR(100),
  u_email       VARCHAR(255) NOT NULL UNIQUE,
  u_pw          TEXT NOT NULL,
  u_connumber   VARCHAR(50),
  role_id       INTEGER REFERENCES "Role"(role_id),
  "B_id"        UUID REFERENCES "Branch"("B_id") ON DELETE SET NULL,
  com_id        UUID REFERENCES "Company"(com_id) ON DELETE SET NULL,
  u_status      BOOLEAN NOT NULL DEFAULT TRUE,
  language_code VARCHAR(10)
);

CREATE TABLE IF NOT EXISTS "Terminal" (
  "Ter_id"    UUID PRIMARY KEY DEFAULT uuidv7(),
  "Ter_name"  VARCHAR(255) NOT NULL,
  "B_id"      UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE
);

-- ─── Customers, tables, reservations ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS "CUSTOMER" (
  cust_id         UUID PRIMARY KEY DEFAULT uuidv7(),
  cust_name       VARCHAR(255),
  cust_email      VARCHAR(255),
  cust_phone      VARCHAR(50),
  cust_address    TEXT,
  loyalty_points  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "TABLES" (
  table_id        UUID PRIMARY KEY DEFAULT uuidv7(),
  table_number    VARCHAR(50) NOT NULL,
  table_capacity  INTEGER,
  table_status    VARCHAR(30) NOT NULL DEFAULT 'available',
  branch_id       UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  area            VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS "TABLE_ASSIGNMENT" (
  assign_id      UUID PRIMARY KEY DEFAULT uuidv7(),
  table_id       UUID REFERENCES "TABLES"(table_id) ON DELETE CASCADE,
  u_id           UUID REFERENCES "User"(u_id) ON DELETE CASCADE,
  assigned_date  DATE DEFAULT CURRENT_DATE,
  shift          VARCHAR(50),
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "RESERVATION" (
  reserv_id         UUID PRIMARY KEY DEFAULT uuidv7(),
  cust_id           UUID REFERENCES "CUSTOMER"(cust_id) ON DELETE SET NULL,
  table_id          UUID REFERENCES "TABLES"(table_id) ON DELETE SET NULL,
  branch_id         UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  reserv_date       DATE,
  reserv_time       TIME,
  duration_minutes  INTEGER DEFAULT 60,
  pay_date          TIMESTAMPTZ
);

-- ─── Catalogue ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS category (
  cat_id    UUID PRIMARY KEY DEFAULT uuidv7(),
  cat_name  VARCHAR(255) NOT NULL,
  "Com_id"  UUID REFERENCES "Company"(com_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "Product" (
  pro_id        UUID PRIMARY KEY DEFAULT uuidv7(),
  pro_name      VARCHAR(255) NOT NULL,
  pro_price     NUMERIC(12,2) NOT NULL DEFAULT 0,
  pro_qty       NUMERIC(12,3),
  " pro_image"  TEXT,          -- leading space is in the original column name
  cat_id        UUID REFERENCES category(cat_id) ON DELETE SET NULL,
  "Com_id"      UUID REFERENCES "Company"(com_id) ON DELETE CASCADE,
  product_type  VARCHAR(50) DEFAULT 'made_to_order',
  add_ons       JSONB DEFAULT '{}'::jsonb,
  stations      JSONB DEFAULT '{"Kitchen": true, "Bar": true}'::jsonb
);

CREATE TABLE IF NOT EXISTS "Branch_Product" (
  "Bpro_id"        UUID PRIMARY KEY DEFAULT uuidv7(),
  pro_id           UUID REFERENCES "Product"(pro_id) ON DELETE CASCADE,
  "B_id"           UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  "Cat_id"         UUID REFERENCES category(cat_id) ON DELETE SET NULL,
  pro_name         VARCHAR(255),
  " pro_shortname" VARCHAR(100),  -- leading spaces are in the original column names
  " pro_des"       TEXT,
  " pro_image"     TEXT,
  " Pro_Price"     NUMERIC(12,2) DEFAULT 0,
  pro_quantity     NUMERIC(12,3) DEFAULT 0,
  stock            NUMERIC(12,3) DEFAULT 0,
  remain           NUMERIC(12,3) DEFAULT 0,
  low_stock_limit  NUMERIC(12,3) DEFAULT 0
);

-- ─── Inventory ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "Raw_Material" (
  rm_id         UUID PRIMARY KEY DEFAULT uuidv7(),
  rm_name       VARCHAR(255) NOT NULL,
  unit          VARCHAR(30),
  stock_qty     NUMERIC(12,3) NOT NULL DEFAULT 0,
  record_level  NUMERIC(12,3) DEFAULT 0,
  rm_status     BOOLEAN NOT NULL DEFAULT TRUE,
  b_id          UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  "Com_id"      UUID REFERENCES "Company"(com_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "RECIPE" (
  recipe_id        UUID PRIMARY KEY DEFAULT uuidv7(),
  pro_id           UUID REFERENCES "Product"(pro_id) ON DELETE CASCADE,
  "rawmaterial_ID" UUID REFERENCES "Raw_Material"(rm_id) ON DELETE CASCADE,
  quantity_req     NUMERIC(12,3) NOT NULL DEFAULT 0,
  unit             VARCHAR(30),
  b_id             UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "SUPPLIER" (
  sup_id       UUID PRIMARY KEY DEFAULT uuidv7(),
  sup_name     VARCHAR(255) NOT NULL,
  sup_contact  VARCHAR(50),
  sup_email    VARCHAR(255),
  sup_address  TEXT,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  "Com_id"     UUID REFERENCES "Company"(com_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "Branch_Supplier" (
  b_id    UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  sup_id  UUID REFERENCES "SUPPLIER"(sup_id) ON DELETE CASCADE,
  PRIMARY KEY (b_id, sup_id)
);

CREATE TABLE IF NOT EXISTS purchase_order (
  po_id          UUID PRIMARY KEY DEFAULT uuidv7(),
  sup_id         UUID REFERENCES "SUPPLIER"(sup_id) ON DELETE SET NULL,
  b_id           UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  status         VARCHAR(30) NOT NULL DEFAULT 'pending',
  order_date     DATE DEFAULT CURRENT_DATE,
  received_date  DATE
);

CREATE TABLE IF NOT EXISTS purchase_item (
  pi_id       UUID PRIMARY KEY DEFAULT uuidv7(),
  po_id       UUID REFERENCES purchase_order(po_id) ON DELETE CASCADE,
  rm_id       UUID REFERENCES "Raw_Material"(rm_id) ON DELETE SET NULL,
  pro_id      UUID REFERENCES "Product"(pro_id) ON DELETE SET NULL,
  qty         NUMERIC(12,3) NOT NULL DEFAULT 0,
  unit_price  NUMERIC(12,2) NOT NULL DEFAULT 0,
  price       NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS supplier_payment (
  pay_id        UUID PRIMARY KEY DEFAULT uuidv7(),
  po_id         UUID REFERENCES purchase_order(po_id) ON DELETE SET NULL,
  sup_id        UUID REFERENCES "SUPPLIER"(sup_id) ON DELETE SET NULL,
  amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
  method        VARCHAR(50),
  payment_date  DATE DEFAULT CURRENT_DATE
);

CREATE TABLE IF NOT EXISTS "Waste" (
  waste_id        UUID PRIMARY KEY DEFAULT uuidv7(),
  rm_id           UUID REFERENCES "Raw_Material"(rm_id) ON DELETE SET NULL,
  pro_id          UUID REFERENCES "Product"(pro_id) ON DELETE SET NULL,
  po_id           UUID REFERENCES purchase_order(po_id) ON DELETE SET NULL,
  b_id            UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  waste_qty       NUMERIC(12,3) NOT NULL DEFAULT 0,
  gross_received  NUMERIC(12,3),
  net_received    NUMERIC(12,3),
  wastage_type    VARCHAR(50),
  wastage_value   NUMERIC(12,2),
  reason          TEXT,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "Returns" (
  return_id     UUID PRIMARY KEY DEFAULT uuidv7(),
  po_id         UUID REFERENCES purchase_order(po_id) ON DELETE SET NULL,
  sup_id        UUID REFERENCES "SUPPLIER"(sup_id) ON DELETE SET NULL,
  rm_id         UUID REFERENCES "Raw_Material"(rm_id) ON DELETE SET NULL,
  pro_id        UUID REFERENCES "Product"(pro_id) ON DELETE SET NULL,
  b_id          UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  qty_returned  NUMERIC(12,3) NOT NULL DEFAULT 0,
  reason        TEXT,
  status        VARCHAR(30) NOT NULL DEFAULT 'pending',
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fulfilled_at  TIMESTAMPTZ
);

-- ─── Orders, payments, deliveries, discounts ───────────────────────────────

CREATE TABLE IF NOT EXISTS "ORDER" (
  or_id               UUID PRIMARY KEY DEFAULT uuidv7(),
  or_date             DATE NOT NULL DEFAULT CURRENT_DATE,
  or_time             TIME NOT NULL DEFAULT LOCALTIME,
  or_status           VARCHAR(30) NOT NULL DEFAULT 'pending',
  or_type             VARCHAR(30),
  or_notes            TEXT,
  or_addons           TEXT,
  or_addons_price     NUMERIC(12,2) DEFAULT 0,
  or_allergies        TEXT,
  or_subtotal         NUMERIC(12,2) DEFAULT 0,
  or_discount_pct     NUMERIC(5,2) DEFAULT 0,
  or_discount_amount  NUMERIC(12,2) DEFAULT 0,
  or_service_fee      NUMERIC(12,2) DEFAULT 0,
  or_tax              NUMERIC(5,2) DEFAULT 0,
  or_tax_amount       NUMERIC(12,2) DEFAULT 0,
  or_totalcost        NUMERIC(12,2) DEFAULT 0,
  "or_totalCostWtax"  NUMERIC(12,2) DEFAULT 0,
  u_id                UUID REFERENCES "User"(u_id) ON DELETE SET NULL,
  b_id                UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  cust_id             UUID REFERENCES "CUSTOMER"(cust_id) ON DELETE SET NULL,
  table_id            UUID REFERENCES "TABLES"(table_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS "ORDER_ITEM" (
  "orderItem_id"  UUID PRIMARY KEY DEFAULT uuidv7(),
  order_id        UUID REFERENCES "ORDER"(or_id) ON DELETE CASCADE,
  "Bpro_id"       UUID REFERENCES "Branch_Product"("Bpro_id") ON DELETE SET NULL,
  pro_quantity    NUMERIC(12,3) NOT NULL DEFAULT 1,
  unit_price      NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_price     NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "Payment" (
  p_id                 UUID PRIMARY KEY DEFAULT uuidv7(),
  or_id                UUID REFERENCES "ORDER"(or_id) ON DELETE CASCADE,
  pay_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
  pay_amount_received  NUMERIC(12,2),
  pay_balance          NUMERIC(12,2),
  pay_method           VARCHAR(30),
  pay_status           VARCHAR(30) DEFAULT 'pending',
  pay_date             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "DELIVERY" (
  delivery_id       UUID PRIMARY KEY DEFAULT uuidv7(),
  or_id             UUID REFERENCES "ORDER"(or_id) ON DELETE CASCADE,
  delivery_address  TEXT,
  contact_number    VARCHAR(50),
  delivery_partner  VARCHAR(100),
  delivery_fee      NUMERIC(12,2) DEFAULT 0,
  delivery_status   VARCHAR(30) DEFAULT 'pending',
  estimated_time    VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS discount (
  discount_id       UUID PRIMARY KEY DEFAULT uuidv7(),
  discount_name     VARCHAR(255),
  discount_type     VARCHAR(30),
  value_type        VARCHAR(30),
  discount_value    NUMERIC(12,2) DEFAULT 0,
  discount_amount   NUMERIC(12,2),
  coupon_code       VARCHAR(100),
  min_order_amount  NUMERIC(12,2),
  max_uses          INTEGER,
  uses_count        INTEGER NOT NULL DEFAULT 0,
  points_required   INTEGER,
  start_date        DATE,
  end_date          DATE,
  start_time        TIME,
  end_time          TIME,
  apply_monday      BOOLEAN NOT NULL DEFAULT TRUE,
  apply_tuesday     BOOLEAN NOT NULL DEFAULT TRUE,
  apply_wednesday   BOOLEAN NOT NULL DEFAULT TRUE,
  apply_thursday    BOOLEAN NOT NULL DEFAULT TRUE,
  apply_friday      BOOLEAN NOT NULL DEFAULT TRUE,
  apply_saturday    BOOLEAN NOT NULL DEFAULT TRUE,
  apply_sunday      BOOLEAN NOT NULL DEFAULT TRUE,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  "Bpro_id"         UUID REFERENCES "Branch_Product"("Bpro_id") ON DELETE CASCADE,
  b_id              UUID REFERENCES "Branch"("B_id") ON DELETE CASCADE,
  "Com_id"          UUID REFERENCES "Company"(com_id) ON DELETE CASCADE,
  cust_id           UUID REFERENCES "CUSTOMER"(cust_id) ON DELETE SET NULL,
  or_id             UUID REFERENCES "ORDER"(or_id) ON DELETE SET NULL
);

-- ─── Auth & audit (also created by the server on start) ────────────────────

CREATE TABLE IF NOT EXISTS "RefreshToken" (
  rt_id        UUID PRIMARY KEY DEFAULT uuidv7(),
  u_id         UUID NOT NULL REFERENCES "User"(u_id) ON DELETE CASCADE,
  token_hash   CHAR(64) NOT NULL UNIQUE,
  family_id    UUID NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ,
  replaced_by  CHAR(64),
  user_agent   TEXT,
  ip_address   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_token_user   ON "RefreshToken"(u_id);
CREATE INDEX IF NOT EXISTS idx_refresh_token_family ON "RefreshToken"(family_id);

CREATE TABLE IF NOT EXISTS public.activity_log (
  log_id       UUID PRIMARY KEY DEFAULT uuidv7(),
  u_id         UUID REFERENCES "User"(u_id) ON DELETE SET NULL,
  com_id       UUID,
  b_id         UUID,
  action_type  VARCHAR(50) NOT NULL,
  module_name  VARCHAR(100) NOT NULL,
  record_id    UUID,
  description  TEXT,
  ip_address   VARCHAR(60),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;

-- Invoice numbers (MON-KAN-000001)
\ir migrations/001_invoice_no.sql
