-- Starter data for a fresh local database (run after schema.sql).
-- Logins (password for all: Admin@123):
--   superadmin@pos.local  → Super Admin (role 6)
--   admin@pos.local       → Company Admin (role 2), Demo Restaurant
--   branch@pos.local      → Branch Admin (role 1), Main Branch
--   cashier@pos.local     → Cashier (role 3), Main Branch
--
-- Run:  psql -h localhost -p 5433 -U postgres "POS-DB" -f Server/database/seed.sql

BEGIN;

-- Role ids must match ROLES in Server/middleware/authMiddleware.js
INSERT INTO "Role" (role_id, role_name) VALUES
  (1, 'Branch Admin'),
  (2, 'Admin'),
  (3, 'Cashier'),
  (6, 'Super Admin'),
  (8, 'Waiter'),
  (9, 'Kitchen Staff')
ON CONFLICT (role_id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('"Role"', 'role_id'), GREATEST(10, (SELECT MAX(role_id) FROM "Role")));

INSERT INTO "Package" (package_id, package_name, features) VALUES
  (1, 'Basic',    '{"max_users":5,"max_branches":2,"has_inventory":true,"has_kitchen":true}'),
  (2, 'Standard', '{"max_users":15,"max_branches":3,"has_inventory":true,"has_kitchen":true,"has_suppliers":true,"has_reports":true,"has_promotions":false,"has_delivery":false}'),
  (3, 'Premium',  '{"max_users":999,"max_branches":999,"has_inventory":true,"has_kitchen":true,"has_suppliers":true,"has_reports":true,"has_promotions":true,"has_delivery":true}')
ON CONFLICT (package_id) DO UPDATE SET package_name = EXCLUDED.package_name, features = EXCLUDED.features;
SELECT setval(pg_get_serial_sequence('"Package"', 'package_id'), (SELECT MAX(package_id) FROM "Package"));

INSERT INTO "Company" (com_name, c_status, c_email, location, phone, package_id, language_code)
SELECT 'Demo Restaurant', TRUE, 'company@pos.local', 'Colombo', '0110000000', 3, 'en'
WHERE NOT EXISTS (SELECT 1 FROM "Company" WHERE c_email = 'company@pos.local');

INSERT INTO "Branch" ("B_name", "B_email", "B_conNo", "B_address", com_id, "B_status")
SELECT 'Main Branch', 'branch@pos.local', '0110000001', 'Colombo', c.com_id, TRUE
FROM "Company" c
WHERE c.c_email = 'company@pos.local'
  AND NOT EXISTS (SELECT 1 FROM "Branch" b WHERE b.com_id = c.com_id AND b."B_email" = 'branch@pos.local');

WITH c AS (SELECT com_id FROM "Company" WHERE c_email = 'company@pos.local'),
     b AS (SELECT "B_id" FROM "Branch" WHERE "B_email" = 'branch@pos.local' AND com_id = (SELECT com_id FROM c))
INSERT INTO "User" (u_fname, u_lname, u_email, u_pw, u_connumber, role_id, "B_id", com_id, u_status) VALUES
  ('Super',   'Admin',   'superadmin@pos.local', '$2a$10$Zjt.2Iq/ZBLMu/e0MqZm9OgKBAjE3/UUoU3CGDggzL45xfT7r/kg2', '0770000000', 6, NULL, NULL, TRUE),
  ('Company', 'Admin',   'admin@pos.local',      '$2a$10$Zjt.2Iq/ZBLMu/e0MqZm9OgKBAjE3/UUoU3CGDggzL45xfT7r/kg2', '0770000001', 2, NULL, (SELECT com_id FROM c), TRUE),
  ('Branch',  'Admin',   'branch@pos.local',     '$2a$10$Zjt.2Iq/ZBLMu/e0MqZm9OgKBAjE3/UUoU3CGDggzL45xfT7r/kg2', '0770000002', 1, (SELECT "B_id" FROM b), (SELECT com_id FROM c), TRUE),
  ('Demo',    'Cashier', 'cashier@pos.local',    '$2a$10$Zjt.2Iq/ZBLMu/e0MqZm9OgKBAjE3/UUoU3CGDggzL45xfT7r/kg2', '0770000003', 3, (SELECT "B_id" FROM b), (SELECT com_id FROM c), TRUE)
ON CONFLICT (u_email) DO NOTHING;

COMMIT;
