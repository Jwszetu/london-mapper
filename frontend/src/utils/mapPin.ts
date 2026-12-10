import type { Listing } from '../services/apiClient';

/**
 * Coordinate the map draws. The API shifts this off the stored address and off
 * water. Commute matching keeps listing.lat / listing.lon.
 */
export function mapPin(
  listing: Pick<Listing, 'lat' | 'lon' | 'pinLat' | 'pinLon'>
): { lon: number; lat: number } {
  const { pinLon, pinLat } = listing;
  if (
    pinLon != null &&
    pinLat != null &&
    Number.isFinite(pinLon) &&
    Number.isFinite(pinLat) &&
    !(pinLon === 0 && pinLat === 0)
  ) {
    return { lon: pinLon, lat: pinLat };
  }
  return { lon: listing.lon, lat: listing.lat };
}
