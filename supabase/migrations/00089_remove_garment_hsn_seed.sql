-- Remove the clothing template's HSN seed (cotton/synthetic fabrics, garments, accessories) from both
-- portals. Nothing references these rows; Kanrad's own HSN codes are entered where they are used.
-- Keeps the two generic service codes (9988, 9997).
DELETE FROM public.hsn_master WHERE code ~ '^(52|54|55|56|62)[0-9]{2}$';
DELETE FROM cooker.hsn_master WHERE code ~ '^(52|54|55|56|62)[0-9]{2}$';

DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hsn_master WHERE code ~ '^(52|54|55|56|62)[0-9]{2}$')
     OR EXISTS (SELECT 1 FROM cooker.hsn_master WHERE code ~ '^(52|54|55|56|62)[0-9]{2}$') THEN
    RAISE EXCEPTION 'garment HSN rows still present';
  END IF;
END
$check$;
