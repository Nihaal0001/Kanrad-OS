import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from production_lib import *
import statistics
cleanup(); admin = login(ENV["QA_ADMIN_EMAIL"])
for label, per in (("3 materials", (2, .5, 1)), ("12 materials", (1,)*12)):
    old, new = [], []
    for r in range(4):
        f = fixture("public", per_piece=per, wastage=(0,)*len(per)); t = time.time(); legacy_log(f, "2026-12-11", 10); old.append(time.time()-t)
        g = fixture("public", per_piece=per, wastage=(0,)*len(per)); t = time.time()
        svc("GET","public","orders",qs=f"?id=eq.{g['order']}&select=order_number,product_variant")
        svc("GET","public","bom_headers",qs=f"?product_name=eq.{g['product'].replace(' ','%20')}&select=id,product_sku")
        svc("GET","public","bom_items",qs=f"?bom_id=eq.{g['bom_id']}&select=qty_required,unit,material:materials(id)")
        s,d = rpc("public","log_production_atomic",{"p_order_id":g["order"],"p_log_date":"2026-12-11","p_produced":10,"p_rejected":0,"p_notes":"","p_lines":[{"material_id":m,"per_piece":p} for m,p in zip(g["mats"],g["per_piece"])],"p_product_sku":g["sku"]},admin)
        assert s==200,d; new.append(time.time()-t)
    print(f"{label}: current logic median {statistics.median(old)*1000:.0f} ms  ->  single transaction median {statistics.median(new)*1000:.0f} ms")
cleanup()
