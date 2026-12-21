-- Fictional service visits for the disposable template preview.
INSERT INTO customers (id, name, email, address, city) VALUES
 ('00000000-0000-4000-8000-000000000001', 'Juniper House', 'facilities@example.test', '120 Sample Lane', 'Austin'),
 ('00000000-0000-4000-8000-000000000002', 'Harbor Coffee', 'coffee@example.test', '240 Sample Street', 'Austin'),
 ('00000000-0000-4000-8000-000000000003', 'Westhaven Studios', 'studio@example.test', '360 Sample Avenue', 'Austin');
INSERT INTO technicians (id, name, email, color) VALUES
 ('00000000-0000-4000-8000-000000000011', 'Alex Morgan', 'alex@example.test', '#528575'),
 ('00000000-0000-4000-8000-000000000012', 'Jordan Lee', 'jordan@example.test', '#6f79ac');
INSERT INTO service_types (id, name, description, default_duration, default_price) VALUES
 ('00000000-0000-4000-8000-000000000021', 'Maintenance', 'Routine equipment maintenance', '60', '125'),
 ('00000000-0000-4000-8000-000000000022', 'Inspection', 'On-site inspection', '45', '75'),
 ('00000000-0000-4000-8000-000000000023', 'Repair', 'Diagnose and repair a fault', '90', '180');
-- A water heater on file, so a repair can be booked from its equipment record
-- and the record shows the job in its history.
INSERT INTO sites (id, customer_id, name, address, contact_name, access_instructions) VALUES
 ('00000000-0000-4000-8000-000000000061', '00000000-0000-4000-8000-000000000003', 'Westhaven Studios, main building', '360 Sample Avenue, Austin', 'Front desk', 'Plant room is behind the loading door. Ask the front desk for the key.');
INSERT INTO assets (id, customer_id, site_id, name, serial_number, manufacturer, model, installation_date, warranty_end, notes) VALUES
 ('00000000-0000-4000-8000-000000000071', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000061', 'Water heater, plant room', 'WH-40-2291', 'Sample Heating Co.', '40 gal gas', '2019-04-12', '2027-04-12', 'Drain valve replaced once before.');
INSERT INTO jobs (id, identifier, customer_id, technician_id, service_type_id, status, scheduled_time, duration, price, notes) VALUES
 ('00000000-0000-4000-8000-000000000031', 'JOB-1', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000021', 'scheduled', '09:00', '60', '125', 'Check filters and test the controls.'),
 ('00000000-0000-4000-8000-000000000032', 'JOB-2', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000022', 'in_progress', '11:00', '45', '75', 'Ask reception for access.'),
 ('00000000-0000-4000-8000-000000000033', 'JOB-3', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000021', 'scheduled', '14:00', '60', '125', 'Annual maintenance visit.');
INSERT INTO jobs (id, identifier, customer_id, asset_id, technician_id, service_type_id, status, priority, scheduled_time, duration, price, address, notes) VALUES
 ('00000000-0000-4000-8000-000000000034', 'JOB-4', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000071', '00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000023', 'in_progress', 'high', '13:00', '90', '180', '360 Sample Avenue, Austin', 'Water under the tank. Customer called this morning.');
UPDATE jobs SET scheduled_date = date('now', '+1 day') WHERE identifier = 'JOB-3';
INSERT INTO job_checklist (id, job_id, label, checked, sort_order) VALUES
 ('00000000-0000-4000-8000-000000000041', '00000000-0000-4000-8000-000000000031', 'Inspect filters', '0', '0'),
 ('00000000-0000-4000-8000-000000000042', '00000000-0000-4000-8000-000000000031', 'Test controls', '0', '1'),
 ('00000000-0000-4000-8000-000000000043', '00000000-0000-4000-8000-000000000032', 'Confirm access', '1', '0'),
 ('00000000-0000-4000-8000-000000000044', '00000000-0000-4000-8000-000000000034', 'Shut off gas and water', '1', '0'),
 ('00000000-0000-4000-8000-000000000045', '00000000-0000-4000-8000-000000000034', 'Drain the tank', '1', '1'),
 ('00000000-0000-4000-8000-000000000046', '00000000-0000-4000-8000-000000000034', 'Replace the drain valve', '0', '2'),
 ('00000000-0000-4000-8000-000000000047', '00000000-0000-4000-8000-000000000034', 'Refill and test for leaks', '0', '3');
-- The app's own sample materials (DEMO_MATERIALS in src/server/index.ts, same ids,
-- which it adds only to an empty table) plus the part this repair uses.
INSERT INTO materials (id, name, unit, unit_cost, in_stock) VALUES
 ('4d7b2e93-24ed-4230-b56f-c7bbced6993d', 'Service Fee', 'ea', 0, 999),
 ('c0e9d6ae-cac3-4b10-955e-fb0c9f459f1e', 'Filter Replacement', 'ea', 25, 50),
 ('7fafaeef-2f0b-4706-8185-a88786aeff5b', 'Sealant', 'tube', 12, 30),
 ('9c14838e-2289-4dc6-a9a1-3f27f23d2ddf', 'Travel Surcharge', 'ea', 35, 999),
 ('278ff03f-8d20-4e0e-ba7c-93da37fdff60', 'Disposable Supplies', 'kit', 8, 100),
 ('00000000-0000-4000-8000-000000000081', 'Drain valve, brass', 'ea', 18, 6);
INSERT INTO job_materials (id, job_id, material_id, quantity, unit_cost) VALUES
 ('00000000-0000-4000-8000-000000000091', '00000000-0000-4000-8000-000000000034', '00000000-0000-4000-8000-000000000081', 1, 18),
 ('00000000-0000-4000-8000-000000000092', '00000000-0000-4000-8000-000000000034', '7fafaeef-2f0b-4706-8185-a88786aeff5b', 1, 12);
INSERT INTO job_notes (id, job_id, content) VALUES
 ('00000000-0000-4000-8000-000000000051', '00000000-0000-4000-8000-000000000031', 'Client requested a call on arrival.');
INSERT INTO _meta (key, value) VALUES
 ('job_counter', '4'),
 ('identifier_prefix', 'JOB'),
 ('invoice_counter', '0'),
 ('invoice_prefix', 'INV');
