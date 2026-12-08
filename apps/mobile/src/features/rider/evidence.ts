import type { DeliveryGpsEvidence } from '@worli-dairy/shared';

export type DeliveryEvidence = { deviceTimestamp: string; gps: DeliveryGpsEvidence };

export type ForegroundLocationProvider = {
  requestForegroundPermissionsAsync(): Promise<{ status: string }>;
  getCurrentPositionAsync(options: { accuracy: number }): Promise<{
    timestamp: number;
    coords: { latitude: number; longitude: number; accuracy: number | null };
  }>;
};

export async function captureEvidenceFromLocation(
  provider: ForegroundLocationProvider,
  highAccuracy: number,
): Promise<DeliveryEvidence> {
  const permission = await provider.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Location permission is required to record a delivered order.');
  const position = await provider.getCurrentPositionAsync({ accuracy: highAccuracy });
  return createDeliveryEvidence(position.timestamp, position.coords);
}

export function createDeliveryEvidence(
  timestamp: number,
  coords: { latitude: number; longitude: number; accuracy: number | null },
): DeliveryEvidence {
  const { latitude, longitude, accuracy } = coords;
  if (!Number.isFinite(timestamp) || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('The device returned invalid location evidence.');
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error('The device returned out-of-range location evidence.');
  }
  const gps: DeliveryGpsEvidence = { latitude, longitude };
  if (typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0) gps.accuracyMeters = accuracy;
  return { deviceTimestamp: new Date(timestamp).toISOString(), gps };
}
