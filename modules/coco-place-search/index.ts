import { requireOptionalNativeModule } from 'expo-modules-core';

export interface PlaceSuggestion {
  title: string;
  subtitle: string;
}

export interface ResolvedPlace {
  name: string;
  locality: string;
  lat: number;
  lng: number;
}

interface CocoPlaceSearchNative {
  // null when a newer query replaced this one before it answered
  complete(query: string, lat: number | null, lng: number | null): Promise<PlaceSuggestion[] | null>;
  resolve(title: string, subtitle: string, lat: number | null, lng: number | null): Promise<ResolvedPlace | null>;
}

// Apple Maps search (iOS builds from 1.1.7). Missing on Android and older
// builds; callers fall back to the OpenStreetMap search.
export const CocoPlaceSearch = requireOptionalNativeModule<CocoPlaceSearchNative>('CocoPlaceSearch');
