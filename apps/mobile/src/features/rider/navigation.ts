/** Builds a Google Maps search URL from the address supplied for a rider stop. */
export function getStopMapsUrl(address: unknown): string | null {
  if (typeof address !== 'string') return null;
  const normalizedAddress = address.trim();
  if (!normalizedAddress) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(normalizedAddress)}`;
}
