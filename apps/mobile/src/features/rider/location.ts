import * as Location from 'expo-location';

import { captureEvidenceFromLocation, type DeliveryEvidence } from './evidence';

export async function captureDeliveryEvidence(): Promise<DeliveryEvidence> {
  return captureEvidenceFromLocation(Location, Location.Accuracy.High);
}
