-- Cooker portal file storage: its own private buckets, so Houseware and Cooker files never share a bucket.
INSERT INTO storage.buckets (id, name, public)
VALUES ('cooker-order-photos', 'cooker-order-photos', false),
       ('cooker-finance-documents', 'cooker-finance-documents', false)
ON CONFLICT (id) DO NOTHING;
