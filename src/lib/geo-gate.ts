import { haversineDistance } from "@/lib/geo"

export interface FactoryLocation { lat: number; long: number; radius_m: number }

/** The gate only applies once a real factory location has been saved (0,0 means "not set yet"). */
export function isGateActive(loc: FactoryLocation | null | undefined): loc is FactoryLocation {
  return !!loc && Number.isFinite(loc.lat) && Number.isFinite(loc.long) && !(loc.lat === 0 && loc.long === 0)
}

export const MAX_GPS_ACCURACY_M = 300

export type GeoVerdict =
  | { ok: true; distance: number }
  | { ok: false; reason: "weak_signal" | "outside"; distance?: number }

/** Inside = measured distance is within the radius. A very imprecise reading is refused outright. */
export function checkInsideFactory(loc: FactoryLocation, lat: number, long: number, accuracy: number): GeoVerdict {
  if (![lat, long, accuracy].every(Number.isFinite) || lat < -90 || lat > 90 || long < -180 || long > 180) {
    return { ok: false, reason: "weak_signal" }
  }
  if (accuracy > MAX_GPS_ACCURACY_M) return { ok: false, reason: "weak_signal" }
  const distance = haversineDistance(loc.lat, loc.long, lat, long)
  return distance <= loc.radius_m ? { ok: true, distance } : { ok: false, reason: "outside", distance }
}
