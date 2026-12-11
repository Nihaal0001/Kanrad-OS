#!/bin/zsh
# Portal-isolation regression for the dashboard. Needs a production build (npm run build) and .env.local.
# Seeds deliberately different disposable ZQA orders in Houseware and Cookers, then checks that each
# portal's dashboard shows its OWN counts (compared with the database truth). Cleans up after itself.
cd "$(dirname "$0")/../.."
# QA tests run against STAGING only. Refuses the production project.
set -a; . ./${ENVFILE:-.env.staging} 2>/dev/null; set +a
case "$NEXT_PUBLIC_SUPABASE_URL" in *bdskmkfubdmmzvntzzgu*) echo "refusing to run against production"; exit 1;; esac
case "$NEXT_PUBLIC_SUPABASE_URL" in *ntdalkznmbslsckaqzvr*) ;; *) echo "not the staging project"; exit 1;; esac
U=$NEXT_PUBLIC_SUPABASE_URL; K=$SUPABASE_SERVICE_ROLE_KEY; B=http://localhost:3112; PW="Tst-$(date +%s)-Ds4!"
T=$(mktemp -d)
pkill -f "next start -p 3112" 2>/dev/null; sleep 1; (npx next start -p 3112 > $T/next.log 2>&1 &); until curl -s -o /dev/null $B/auth/login; do sleep 1; done
db(){ curl -s -X "$2" "$U/rest/v1/$3" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" -H "Prefer: return=representation" -H "Content-Profile: $1" -H "Accept-Profile: $1" ${4:+-d "$4"}; }
au(){ curl -s -X "$1" "$U/auth/v1/$2" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" ${3:+-d "$3"}; }
A=$(au POST admin/users "{\"email\":\"zqa-dash@example.com\",\"password\":\"$PW\",\"email_confirm\":true}" | python3 -c "import sys,json;print(json.load(sys.stdin)['id'])"); sleep 1
db public PATCH "profiles?auth_id=eq.$A" '{"role":"admin"}' >/dev/null
db cooker POST profiles "{\"full_name\":\"ZQA DASH\",\"role\":\"admin\",\"email\":\"zqa-dash@example.com\",\"auth_id\":\"$A\"}" >/dev/null
curl -s -c $T/j.txt -X POST $B/api/auth/login -H "Content-Type: application/json" -d "{\"email\":\"zqa-dash@example.com\",\"password\":\"$PW\"}" -o /dev/null
for pf in "" /cookers; do curl -s -b $T/j.txt -c $T/j.txt -X POST $B$pf/api/geo/verify -H "Content-Type: application/json" -d '{"lat":12.8154,"long":77.6654,"accuracy":10}' -o /dev/null; done
D1=$(date -v+2d +%Y-%m-%d 2>/dev/null || date -d "+2 day" +%Y-%m-%d)
# Houseware gets 2 extra in-production orders; Cookers gets 3 confirmed + 1 in production
for i in 1 2; do db public POST orders "{\"style_name\":\"ZQA-DASH-H$i\",\"deadline\":\"$D1\",\"status\":\"in_production\"}" >/dev/null; done
for i in 1 2 3; do db cooker POST orders "{\"style_name\":\"ZQA-DASH-C$i\",\"deadline\":\"$D1\",\"status\":\"confirmed\"}" >/dev/null; done
db cooker POST orders "{\"style_name\":\"ZQA-DASH-C4\",\"deadline\":\"$D1\",\"status\":\"in_production\"}" >/dev/null
# Dashboard numbers are cached for up to 60 s and these fixtures are written straight to the database
# (not through an app action that revalidates), so wait for the cache window to pass.
sleep 65
count(){ curl -s -I "$U/rest/v1/orders?select=id&$2" -H "apikey: $K" -H "Authorization: Bearer $K" -H "Accept-Profile: $1" -H "Prefer: count=exact" | grep -i content-range | tr -d '\r' | sed 's/.*\///'; }
shown(){ curl -s -b $T/j.txt "$B$1" | python3 -c "
import sys,re
h=sys.stdin.read()
def v(t):
    i=h.find(t)
    m=re.search(r'>(\d+)<',h[i:i+1500]) if i>=0 else None
    return m.group(1) if m else '?'
print(v('Active Orders'),v('In Production'))"; }
HA=$(count public "status=in.(confirmed,in_production)"); HP=$(count public "status=eq.in_production")
CA=$(count cooker "status=in.(confirmed,in_production)"); CP=$(count cooker "status=eq.in_production")
echo "database truth  houseware: active=$HA in_production=$HP | cooker: active=$CA in_production=$CP"
# Cached data revalidates in the background after it expires (stale-while-revalidate): the first read
# can still show the old value. Warm both portals, give the background refresh a moment, then assert.
shown / >/dev/null; shown /cookers >/dev/null; sleep 5
SH=$(shown /); SC=$(shown /cookers)
echo "dashboard shows houseware: $SH   | cooker: $SC"
OK=1; [ "$SH" = "$HA $HP" ] || OK=0; [ "$SC" = "$CA $CP" ] || OK=0; [ "$HA" != "$CA" ] || OK=0
# a second read (served from cache) must still be portal-correct, in either order
SC2=$(shown /cookers); SH2=$(shown /)
[ "$SC2" = "$CA $CP" ] || OK=0; [ "$SH2" = "$HA $HP" ] || OK=0
db public DELETE "orders?style_name=like.ZQA-DASH*" >/dev/null; db cooker DELETE "orders?style_name=like.ZQA-DASH*" >/dev/null
db public DELETE "audit_logs?changed_by=eq.$A" >/dev/null
db cooker DELETE "profiles?auth_id=eq.$A" >/dev/null; db public DELETE "profiles?auth_id=eq.$A" >/dev/null; au DELETE "admin/users/$A" >/dev/null
pkill -f "next start -p 3112"; rm -rf $T
[ $OK = 1 ] && echo "PASS: dashboards are isolated" || { echo "FAIL: dashboard mismatch"; exit 1; }
