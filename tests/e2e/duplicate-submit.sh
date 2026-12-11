#!/bin/zsh
# Per-submission request-ID idempotency regression (real server action, both portals). Needs `npm run build`.
# Disposable ZQA fixtures, cleaned up afterwards.
cd "$(dirname "$0")/../.."
# QA tests run against STAGING only. Refuses the production project.
set -a; . ./${ENVFILE:-.env.staging} 2>/dev/null; set +a
case "$NEXT_PUBLIC_SUPABASE_URL" in *bdskmkfubdmmzvntzzgu*) echo "refusing to run against production"; exit 1;; esac
case "$NEXT_PUBLIC_SUPABASE_URL" in *ntdalkznmbslsckaqzvr*) ;; *) echo "not the staging project"; exit 1;; esac
U=$NEXT_PUBLIC_SUPABASE_URL; K=$SUPABASE_SERVICE_ROLE_KEY; B=http://localhost:3113; PW="Tst-$(date +%s)-Dp5!"
T=$(mktemp -d)
pkill -f "next start -p 3113" 2>/dev/null; sleep 1; (npx next start -p 3113 > $T/next.log 2>&1 &); until curl -s -o /dev/null $B/auth/login; do sleep 1; done
db(){ curl -s -X "$2" "$U/rest/v1/$3" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" -H "Prefer: return=representation" -H "Content-Profile: $1" -H "Accept-Profile: $1" ${4:+-d "$4"}; }
au(){ curl -s -X "$1" "$U/auth/v1/$2" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" ${3:+-d "$3"}; }
idof(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(d[0]['id'] if isinstance(d,list) and d else d)"; }
uuid(){ python3 -c "import uuid;print(uuid.uuid4())"; }
A=$(au POST admin/users "{\"email\":\"zqa-dup@example.com\",\"password\":\"$PW\",\"email_confirm\":true}" | python3 -c "import sys,json;print(json.load(sys.stdin)['id'])"); sleep 1
db public PATCH "profiles?auth_id=eq.$A" '{"role":"admin"}' >/dev/null
db cooker POST profiles "{\"full_name\":\"ZQA DUP\",\"role\":\"admin\",\"email\":\"zqa-dup@example.com\",\"auth_id\":\"$A\"}" >/dev/null
curl -s -c $T/j.txt -X POST $B/api/auth/login -H "Content-Type: application/json" -d "{\"email\":\"zqa-dup@example.com\",\"password\":\"$PW\"}" -o /dev/null
for pf in "" /cookers; do curl -s -b $T/j.txt -c $T/j.txt -X POST $B$pf/api/geo/verify -H "Content-Type: application/json" -d '{"lat":12.8154,"long":77.6654,"accuracy":10}' -o /dev/null; done
ID=$(python3 - <<'PY'
import json
m=json.load(open(".next/server/server-reference-manifest.json"))
for env in ("node","edge"):
    for k,v in m.get(env,{}).items():
        if v.get("exportedName")=="createPurchaseOrder": print(k); raise SystemExit
PY
)
OK=1
check(){ if [ "$2" = "$3" ]; then echo "   ok   $1: $2"; else echo "   FAIL $1: got $2, expected $3"; OK=0; fi }
for S in public cooker; do PF=""; [ $S = cooker ] && PF=/cookers
  echo "===== portal $S"
  SUP=$(db $S POST suppliers '{"name":"ZQA-DUP-SUP"}' | idof); M=$(db $S POST materials '{"sku":"ZQA-DUP-1","name":"ZQA dup item","unit":"pcs"}' | idof)
  body(){ echo "[{\"request_id\":\"$1\",\"supplier_id\":\"$SUP\",\"order_date\":\"2026-12-10\",\"expected_date\":\"\",\"tax_rate\":18,\"order_ids\":[],\"items\":[{\"material_id\":\"$2\",\"quantity_ordered\":5,\"unit_price\":10}]}]"; }
  post(){ curl -s -b $T/j.txt -X POST "$B$PF/inventory/purchase-orders/new" -H "Next-Action: $ID" -H "Content-Type: text/plain;charset=UTF-8" -H "Accept: text/x-component" --data "$1" | grep -E '^1:' | head -c 6000; echo; }
  pos(){ db $S GET "purchase_orders?supplier_name=eq.ZQA-DUP-SUP&select=id" | python3 -c "import sys,json;print(len(json.load(sys.stdin)))"; }
  R1=$(uuid)
  echo "-- double click / concurrent retries: 6 requests, same request ID"
  for i in 1 2 3 4 5 6; do post "$(body $R1 $M)" > $T/c$i.txt & done; wait
  check "purchase orders" "$(pos)" 1
  # every duplicate is either told it is still being saved, or handed the record that was created; none is a failure
  check "duplicates answered honestly (processing or the created record)" "$(cat $T/c*.txt | grep -cE 'still being saved|alreadySaved')" 5
  echo "-- network retry after the first one succeeded (same ID, later)"
  post "$(body $R1 $M)" > $T/retry.txt; check "still one purchase order" "$(pos)" 1; grep -q '"alreadySaved":true' $T/retry.txt && grep -q '"data"' $T/retry.txt && echo "   ok   retry returned the previously created record" || { echo "   FAIL retry reply: $(head -c 150 $T/retry.txt)"; OK=0; }
  echo "-- two INTENTIONAL identical records (different request IDs, identical contents), sent at the same moment"
  R2=$(uuid); R3=$(uuid)
  post "$(body $R2 $M)" > $T/i2.txt & post "$(body $R3 $M)" > $T/i3.txt & wait
  check "purchase orders (1 + 2 intentional)" "$(pos)" 3
  echo "-- failed request, then retry of the same submission (same ID)"
  R4=$(uuid)
  post "$(body $R4 00000000-0000-0000-0000-000000000000)" > $T/f1.txt; post "$(body $R4 00000000-0000-0000-0000-000000000000)" > $T/f2.txt
  grep -qE "already saved|alreadySaved|still being saved" $T/f2.txt && { echo "   FAIL failed attempt was treated as saved/processing"; OK=0; } || echo "   ok   second failure is a real failure, not 'already saved' or 'processing'"
  check "purchase orders after failures" "$(pos)" 3
  post "$(body $R4 $M)" > $T/f3.txt; check "retry with the same ID now succeeds" "$(pos)" 4
  echo "-- server crash between claim and write: fresh claim = still processing; stale claim = recoverable"
  R5=$(uuid); KEY="${A}:createPurchaseOrder:${R5}"
  db $S POST request_dedupe "{\"key\":\"$KEY\",\"action\":\"createPurchaseOrder\",\"status\":\"in_progress\"}" >/dev/null
  post "$(body $R5 $M)" > $T/p1.txt
  grep -q "still being saved" $T/p1.txt && echo "   ok   in-progress retry says it is still being saved" || { echo "   FAIL in-progress reply: $(head -c 150 $T/p1.txt)"; OK=0; }
  check "no record written while another request holds the claim" "$(pos)" 4
  db $S PATCH "request_dedupe?key=eq.$KEY" "{\"updated_at\":\"2020-01-01T00:00:00Z\"}" >/dev/null
  post "$(body $R5 $M)" > $T/p2.txt; check "stale claim is recovered and the record is written once" "$(pos)" 5
  post "$(body $R5 $M)" > $T/p3.txt; check "retry after recovery returns the record, no second copy" "$(pos)" 5
  for id in $(db $S GET "purchase_orders?supplier_name=eq.ZQA-DUP-SUP&select=id" | python3 -c "import sys,json;print(' '.join(p['id'] for p in json.load(sys.stdin)))"); do db $S DELETE "purchase_order_items?purchase_order_id=eq.$id" >/dev/null; done
  db $S DELETE "purchase_orders?supplier_name=eq.ZQA-DUP-SUP" >/dev/null; db $S DELETE "materials?sku=like.ZQA-DUP*" >/dev/null; db $S DELETE "suppliers?name=eq.ZQA-DUP-SUP" >/dev/null
done
echo "===== portal isolation of request IDs: the SAME ID used in Houseware and Cookers creates one record in each"
SHARED=$(uuid)
for S in public cooker; do PF=""; [ $S = cooker ] && PF=/cookers
  SUP=$(db $S POST suppliers '{"name":"ZQA-DUP-SUP"}' | idof); M=$(db $S POST materials '{"sku":"ZQA-DUP-1","name":"ZQA dup item","unit":"pcs"}' | idof)
  curl -s -b $T/j.txt -X POST "$B$PF/inventory/purchase-orders/new" -H "Next-Action: $ID" -H "Content-Type: text/plain;charset=UTF-8" -H "Accept: text/x-component" --data "[{\"request_id\":\"$SHARED\",\"supplier_id\":\"$SUP\",\"order_date\":\"2026-12-10\",\"expected_date\":\"\",\"tax_rate\":0,\"order_ids\":[],\"items\":[{\"material_id\":\"$M\",\"quantity_ordered\":1,\"unit_price\":1}]}]" -o /dev/null
  check "$S has its own purchase order" "$(db $S GET "purchase_orders?supplier_name=eq.ZQA-DUP-SUP&select=id" | python3 -c "import sys,json;print(len(json.load(sys.stdin)))")" 1
done
for S in public cooker; do
  for id in $(db $S GET "purchase_orders?supplier_name=eq.ZQA-DUP-SUP&select=id" | python3 -c "import sys,json;print(' '.join(p['id'] for p in json.load(sys.stdin)))"); do db $S DELETE "purchase_order_items?purchase_order_id=eq.$id" >/dev/null; done
  db $S DELETE "purchase_orders?supplier_name=eq.ZQA-DUP-SUP" >/dev/null; db $S DELETE "materials?sku=like.ZQA-DUP*" >/dev/null; db $S DELETE "suppliers?name=eq.ZQA-DUP-SUP" >/dev/null
  db $S DELETE "request_dedupe?key=like.$A:*" >/dev/null; db $S DELETE "audit_logs?changed_by=eq.$A" >/dev/null
done
db cooker DELETE "profiles?auth_id=eq.$A" >/dev/null; db public DELETE "profiles?auth_id=eq.$A" >/dev/null; au DELETE "admin/users/$A" >/dev/null
pkill -f "next start -p 3113"; rm -rf $T
[ $OK = 1 ] && echo "PASS" || { echo "FAIL"; exit 1; }
