#!/bin/zsh
# Duplicate-submission regression: concurrent identical creates make ONE record; a failed attempt can be retried;
# an identical request after the window is allowed. Disposable ZQA fixtures, cleaned up. Needs `npm run build`.
cd "$(dirname "$0")/../.."
set -a; . ./.env.local 2>/dev/null; set +a
U=$NEXT_PUBLIC_SUPABASE_URL; K=$SUPABASE_SERVICE_ROLE_KEY; B=http://localhost:3113; PW="Tst-$(date +%s)-Dp5!"
T=$(mktemp -d)
pkill -f "next start -p 3113" 2>/dev/null; sleep 1; (npx next start -p 3113 > $T/next.log 2>&1 &); until curl -s -o /dev/null $B/auth/login; do sleep 1; done
db(){ curl -s -X "$2" "$U/rest/v1/$3" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" -H "Prefer: return=representation" -H "Content-Profile: $1" -H "Accept-Profile: $1" ${4:+-d "$4"}; }
au(){ curl -s -X "$1" "$U/auth/v1/$2" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" ${3:+-d "$3"}; }
idof(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(d[0]['id'] if isinstance(d,list) and d else d)"; }
A=$(au POST admin/users "{\"email\":\"zqa-dup@example.com\",\"password\":\"$PW\",\"email_confirm\":true}" | python3 -c "import sys,json;print(json.load(sys.stdin)['id'])"); sleep 1
db public PATCH "profiles?auth_id=eq.$A" '{"role":"admin"}' >/dev/null
db cooker POST profiles "{\"full_name\":\"ZQA DUP\",\"role\":\"admin\",\"email\":\"zqa-dup@example.com\",\"auth_id\":\"$A\"}" >/dev/null
curl -s -c $T/j.txt -X POST $B/api/auth/login -H "Content-Type: application/json" -d "{\"email\":\"zqa-dup@example.com\",\"password\":\"$PW\"}" -o /dev/null
curl -s -b $T/j.txt -c $T/j.txt -X POST $B/cookers/api/geo/verify -H "Content-Type: application/json" -d '{"lat":12.8154,"long":77.6654,"accuracy":10}' -o /dev/null
ID=$(python3 - <<'PY'
import json
m=json.load(open(".next/server/server-reference-manifest.json"))
for env in ("node","edge"):
    for k,v in m.get(env,{}).items():
        if v.get("exportedName")=="createPurchaseOrder": print(k); raise SystemExit
PY
)
SUP=$(db cooker POST suppliers '{"name":"ZQA-DUP-SUP"}' | idof); M=$(db cooker POST materials '{"sku":"ZQA-DUP-1","name":"ZQA dup item","unit":"pcs"}' | idof)
good="[{\"supplier_id\":\"$SUP\",\"order_date\":\"2026-12-10\",\"expected_date\":\"\",\"tax_rate\":18,\"order_ids\":[],\"items\":[{\"material_id\":\"$M\",\"quantity_ordered\":5,\"unit_price\":10}]}]"
bad="[{\"supplier_id\":\"$SUP\",\"order_date\":\"2026-12-10\",\"expected_date\":\"\",\"tax_rate\":0,\"order_ids\":[],\"items\":[{\"material_id\":\"00000000-0000-0000-0000-000000000000\",\"quantity_ordered\":1,\"unit_price\":1}]}]"
post(){ curl -s -b $T/j.txt -X POST "$B/cookers/inventory/purchase-orders/new" -H "Next-Action: $ID" -H "Content-Type: text/plain;charset=UTF-8" -H "Accept: text/x-component" --data "$1" | grep -E '^1:' | head -c 160; echo; }
pos(){ db cooker GET "purchase_orders?supplier_name=eq.ZQA-DUP-SUP&select=id" | python3 -c "import sys,json;print(len(json.load(sys.stdin)))"; }
OK=1
echo "== 1. six identical requests at the same moment"
for i in 1 2 3 4 5 6; do post "$good" > $T/r$i.txt & done; wait
echo "   purchase orders created: $(pos) (expect 1) | refused as duplicate: $(cat $T/r*.txt | grep -c 'already submitted') (expect 5)"
[ "$(pos)" = "1" ] || OK=0
echo "== 2. a FAILED request twice in a row must fail for real both times (not be blocked as a duplicate), leaving nothing"
r1=$(post "$bad"); r2=$(post "$bad"); echo "   first : $r1"; echo "   second: $r2"
echo "$r2" | grep -q "already submitted" && OK=0
[ "$(pos)" = "1" ] || OK=0
echo "== 3. after the window an identical request is allowed again"
sleep 22; post "$good" | head -c 80; echo; echo "   purchase orders now: $(pos) (expect 2)"; [ "$(pos)" = "2" ] || OK=0
for id in $(db cooker GET "purchase_orders?supplier_name=eq.ZQA-DUP-SUP&select=id" | python3 -c "import sys,json;print(' '.join(p['id'] for p in json.load(sys.stdin)))"); do db cooker DELETE "purchase_order_items?purchase_order_id=eq.$id" >/dev/null; done
db cooker DELETE "purchase_orders?supplier_name=eq.ZQA-DUP-SUP" >/dev/null; db cooker DELETE "materials?sku=like.ZQA-DUP*" >/dev/null; db cooker DELETE "suppliers?name=eq.ZQA-DUP-SUP" >/dev/null
db cooker DELETE "request_dedupe?key=like.$A:*" >/dev/null; db cooker DELETE "audit_logs?changed_by=eq.$A" >/dev/null
db cooker DELETE "profiles?auth_id=eq.$A" >/dev/null; db public DELETE "profiles?auth_id=eq.$A" >/dev/null; au DELETE "admin/users/$A" >/dev/null
pkill -f "next start -p 3113"; rm -rf $T
[ $OK = 1 ] && echo "PASS" || { echo "FAIL"; exit 1; }
