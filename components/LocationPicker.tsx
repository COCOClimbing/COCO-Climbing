import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Modal, TextInput,
  FlatList, ActivityIndicator, KeyboardAvoidingView, Platform, Animated, Keyboard,
} from 'react-native';
import { GestureHandlerRootView, TouchableOpacity as GHTouchableOpacity } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import BoldIcon from './BoldIcon';
import PressGrow from './PressGrow';
import { FONTS, SPACING } from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';
import { useSlideSheet } from '../utils/useSlideSheet';
import { rememberLocationCoords } from '../utils/sessionCoords';
import { CocoPlaceSearch } from '../modules/coco-place-search';

const RECENT_KEY = 'coco_recent_locations';
const MAX_RECENT = 8;

interface SearchResult {
  id: string;
  primary: string;
  secondary: string;
  // OpenStreetMap results come with the saved name and coordinates; Apple
  // suggestions are looked up when tapped (resolvePlace)
  fullName?: string;
  lat?: number;
  lng?: number;
}

type Coords = { lat: number; lng: number };

// "Iron City Boulders, Pittsburgh": the same shape the OpenStreetMap search saves
function placeName(name: string, locality: string): string {
  return locality && locality !== name ? `${name}, ${locality}` : name;
}

// Apple Maps suggestions where available (iOS 1.1.7+), else OpenStreetMap.
// null = superseded by a newer query.
async function searchPlaces(query: string, near: Coords | null): Promise<SearchResult[] | null> {
  if (!CocoPlaceSearch) return searchNominatim(query);
  const rows = await CocoPlaceSearch.complete(query, near?.lat ?? null, near?.lng ?? null);
  if (!rows) return null;
  return rows.map((r, i) => ({ id: `a-${i}-${r.title}-${r.subtitle}`, primary: r.title, secondary: r.subtitle }));
}

// The name to save and its coordinates, for a tapped result
async function resolvePlace(item: SearchResult, near: Coords | null): Promise<{ name: string; coords?: Coords }> {
  if (item.fullName) {
    return { name: item.fullName, coords: item.lat != null && item.lng != null ? { lat: item.lat, lng: item.lng } : undefined };
  }
  try {
    const place = await CocoPlaceSearch?.resolve(item.primary, item.secondary, near?.lat ?? null, near?.lng ?? null);
    if (place) return { name: placeName(item.primary, place.locality), coords: { lat: place.lat, lng: place.lng } };
  } catch {}
  return { name: item.primary };
}

async function getRecentLocations(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function saveRecentLocation(name: string) {
  const recent = await getRecentLocations();
  const updated = [name, ...recent.filter(r => r !== name)].slice(0, MAX_RECENT);
  await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(updated));
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  name: string;
  address: {
    amenity?: string;
    building?: string;
    road?: string;
    house_number?: string;
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    country?: string;
  };
}

async function searchNominatim(query: string): Promise<SearchResult[]> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=6&addressdetails=1`;
  const res = await fetch(url, { headers: { 'User-Agent': 'COCO-ClimbingApp/1.0' } });
  const data: NominatimResult[] = await res.json();
  const seen = new Set<string>();
  return data
    .map(r => {
      const a = r.address;
      const placeName = a.amenity || a.building || r.name || '';
      const streetLine = [a.house_number, a.road].filter(Boolean).join(' ');
      const cityLine = [a.city || a.town || a.village, a.state].filter(Boolean).join(', ');
      const primary = placeName || streetLine || cityLine || r.display_name.split(',')[0];
      const secondary = [placeName ? streetLine : '', cityLine].filter(Boolean).join(', ');
      const fullName = placeName
        ? `${placeName}${a.city || a.town ? `, ${a.city || a.town}` : ''}`
        : [streetLine, a.city || a.town].filter(Boolean).join(', ');
      return { id: `n-${r.place_id}`, primary, secondary, fullName: fullName || primary, lat: parseFloat(r.lat), lng: parseFloat(r.lon) };
    })
    .filter(r => {
      const key = r.fullName.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  // Told when the picker sheet opens/closes (e.g. to highlight its card).
  onOpenChange?: (open: boolean) => void;
  // Grey block with no outline, to match the Log Climb form
  filled?: boolean;
}

export default function LocationPicker({ value, onChange, onOpenChange, filled }: Props) {
  const { colors } = useTheme();
  const [modalVisible, setModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [recentLocations, setRecentLocations] = useState<string[]>([]);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const inputRef = useRef<TextInput>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Where the last picked place is (map result or GPS), so saving that name
  // also records its coordinates for "Climbers at your gyms"
  const pickedRef = useRef<{ name: string; lat: number; lng: number } | null>(null);
  // Last known position, so nearby places rank first (only if already allowed:
  // opening the picker never asks for location)
  const nearRef = useRef<Coords | null>(null);
  // Only the newest search's answer is shown; slower, older ones are dropped
  const searchSeq = useRef(0);
  // Set when a pick fills the box, so that text doesn't start a new search
  // and pop the results list back up
  const skipSearch = useRef(false);
  const insets = useSafeAreaInsets();
  const { translateY, close } = useSlideSheet(modalVisible, () => setModalVisible(false));
  useEffect(() => { onOpenChange?.(modalVisible); }, [modalVisible]);

  useEffect(() => {
    if (modalVisible) {
      setSearchText(value);
      setLocationError('');
      setSearchResults([]);
      getRecentLocations().then(setRecentLocations);
      setTimeout(() => inputRef.current?.focus(), 100);
      Location.getForegroundPermissionsAsync()
        .then(p => (p.granted ? Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 }) : null))
        .then(pos => { if (pos) nearRef.current = { lat: pos.coords.latitude, lng: pos.coords.longitude }; })
        .catch(() => {});
    }
  }, [modalVisible]);

  // Debounced place search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const seq = ++searchSeq.current;
    if (skipSearch.current) {
      skipSearch.current = false;
      setSearching(false);
      return;
    }

    // Apple suggests from 2 letters; OpenStreetMap needs more to be useful
    if (searchText.trim().length < (CocoPlaceSearch ? 2 : 3)) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      let results: SearchResult[] | null;
      try {
        results = await searchPlaces(searchText.trim(), nearRef.current);
      } catch {
        results = [];
      }
      if (seq !== searchSeq.current || results === null) return; // a newer search owns the list
      setSearchResults(results);
      setSearching(false);
    }, CocoPlaceSearch ? 150 : 400);
  }, [searchText]);

  const filteredRecent = recentLocations.filter(
    r => r.toLowerCase().includes(searchText.toLowerCase()) && r !== searchText
  );

  async function handleUseCurrentLocation() {
    setLocating(true);
    setLocationError('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationError('Location permission denied.');
        setLocating(false);
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const results = await Location.reverseGeocodeAsync({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      });
      if (results.length > 0) {
        const r = results[0];
        const placeName = r.name && !r.name.match(/^\d/) ? r.name : null;
        const formatted = placeName
          ? `${placeName}${r.city ? `, ${r.city}` : ''}`
          : [[r.streetNumber, r.street].filter(Boolean).join(' '), r.city].filter(Boolean).join(', ');
        setSearchText(formatted || '');
        if (formatted) pickedRef.current = { name: formatted, lat: pos.coords.latitude, lng: pos.coords.longitude };
      }
    } catch {
      setLocationError('Could not get location. Try again.');
    }
    setLocating(false);
  }

  function handleConfirm(text: string) {
    const trimmed = text.trim();
    if (trimmed) saveRecentLocation(trimmed);
    const picked = pickedRef.current;
    if (trimmed && picked && picked.name.trim() === trimmed) {
      rememberLocationCoords(trimmed, picked.lat, picked.lng);
    }
    onChange(trimmed);
    close();
  }

  // Picking a result only fills the box; the checkmark saves it
  function handleSelect(name: string) {
    if (name !== searchText) skipSearch.current = true;
    setSearchText(name);
    setSearchResults([]);
    Keyboard.dismiss();
  }

  function handleClear() {
    onChange('');
    close();
  }

  const showSearchResults = searchResults.length > 0;
  const showRecent = !showSearchResults && filteredRecent.length > 0;

  return (
    <>
      <TouchableOpacity
        style={[styles.field, { backgroundColor: colors.bgCard, borderColor: colors.border }, filled && { backgroundColor: colors.bgElevated, borderColor: 'transparent' }]}
        onPress={() => setModalVisible(true)}
        activeOpacity={0.7}
      >
        <Ionicons name="location-outline" size={16} color={value ? colors.textSecondary : colors.textMuted} />
        <Text
          style={[styles.fieldText, { color: value ? colors.textPrimary : colors.textMuted, fontFamily: FONTS.family.regular }]}
          numberOfLines={1}
        >
          {value || 'Location / gym / crag'}
        </Text>
        {value ? (
          <TouchableOpacity
            onPress={(e) => { e.stopPropagation(); onChange(''); }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close-circle" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        ) : (
          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
        )}
      </TouchableOpacity>

      <Modal
        visible={modalVisible}
        transparent
        animationType="none"
        onRequestClose={close}
      >
        <GestureHandlerRootView style={styles.backdrop}>
          <GHTouchableOpacity style={styles.backdropSpacer} activeOpacity={1} onPress={close} />
          <Animated.View
            style={[
              styles.sheetCard,
              { backgroundColor: colors.bg, transform: [{ translateY }] },
            ]}
          >
          <KeyboardAvoidingView
            style={styles.modal}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
          {/* Header */}
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <View style={styles.headerBtn}>
              {/* Back cancels; the checkmark saves */}
              <PressGrow gh onPress={close} style={[styles.backBtn, { backgroundColor: colors.bgCard }]} accessibilityLabel="Back">
                {pressed => <BoldIcon name="chevron-back" size={24} color={colors.textPrimary} weight={pressed ? 0.5 : 0} />}
              </PressGrow>
            </View>
            <Text style={[styles.modalTitle, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]}>
              Location
            </Text>
            <View style={[styles.headerBtn, styles.headerBtnRight]}>
              <PressGrow gh onPress={() => handleConfirm(searchText)} style={[styles.backBtn, { backgroundColor: colors.accent }]} accessibilityLabel="Save">
                {pressed => <BoldIcon name="checkmark" size={24} color="#fff" weight={pressed ? 0.5 : 0} />}
              </PressGrow>
            </View>
          </View>

          {/* Search input */}
          <View style={[styles.searchRow, { backgroundColor: colors.bgCard, borderColor: colors.border }]}>
            {searching ? (
              <ActivityIndicator size="small" color={colors.textMuted} />
            ) : (
              <Ionicons name="search" size={16} color={colors.textMuted} />
            )}
            <View style={styles.searchInputWrap}>
              {/* Our own placeholder: iOS drew the native one a few points below the
                  centred text and cursor with this font */}
              {searchText.length === 0 && (
                <Text
                  style={[styles.searchPlaceholder, { color: colors.textMuted, fontFamily: FONTS.family.regular }]}
                  numberOfLines={1}
                  pointerEvents="none"
                >
                  Search gym, crag, or address...
                </Text>
              )}
              <TextInput
                ref={inputRef}
                style={[styles.searchInput, { color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                value={searchText}
                onChangeText={setSearchText}
                returnKeyType="done"
                onSubmitEditing={() => Keyboard.dismiss()}
                autoCorrect={false}
              />
            </View>
            {searchText.length > 0 && (
              <GHTouchableOpacity onPress={() => setSearchText('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close-circle" size={16} color={colors.textMuted} />
              </GHTouchableOpacity>
            )}
          </View>

          {/* GPS button */}
          <GHTouchableOpacity
            style={[styles.gpsBtn, { backgroundColor: colors.bgCard, borderColor: colors.border }]}
            onPress={handleUseCurrentLocation}
            activeOpacity={0.7}
            disabled={locating}
          >
            {locating ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="navigate-outline" size={18} color={colors.accent} />
            )}
            <Text style={[styles.gpsBtnText, { color: colors.accent, fontFamily: FONTS.family.semibold }]}>
              {locating ? 'Finding location…' : 'Use current location'}
            </Text>
          </GHTouchableOpacity>

          {locationError ? (
            <Text style={[styles.errorText, { color: colors.danger }]}>{locationError}</Text>
          ) : null}

          {/* Search results */}
          {showSearchResults && (
            <>
              <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>RESULTS</Text>
              <FlatList
                data={searchResults}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="always"
                renderItem={({ item }) => (
                  <GHTouchableOpacity
                    style={[styles.resultRow, { borderBottomColor: colors.border }]}
                    onPress={async () => {
                      searchSeq.current++; // drop any search still in flight
                      const { name, coords } = await resolvePlace(item, nearRef.current);
                      pickedRef.current = coords ? { name, ...coords } : null;
                      handleSelect(name);
                    }}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="location-outline" size={16} color={colors.textMuted} style={styles.resultIcon} />
                    <View style={styles.resultText}>
                      <Text style={[styles.resultPrimary, { color: colors.textPrimary, fontFamily: FONTS.family.regular }]}>
                        {item.primary}
                      </Text>
                      {item.secondary ? (
                        <Text style={[styles.resultSecondary, { color: colors.textMuted, fontFamily: FONTS.family.regular }]}>
                          {item.secondary}
                        </Text>
                      ) : null}
                    </View>
                  </GHTouchableOpacity>
                )}
              />
            </>
          )}

          {/* Recent locations */}
          {showRecent && (
            <>
              <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>
                {searchText ? 'RECENT' : 'RECENT LOCATIONS'}
              </Text>
              <FlatList
                data={filteredRecent}
                keyExtractor={(item) => item}
                keyboardShouldPersistTaps="always"
                renderItem={({ item }) => (
                  <GHTouchableOpacity
                    style={[styles.resultRow, { borderBottomColor: colors.border }]}
                    onPress={() => handleSelect(item)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="time-outline" size={16} color={colors.textMuted} style={styles.resultIcon} />
                    <View style={styles.resultText}>
                      <Text style={[styles.resultPrimary, { color: colors.textPrimary, fontFamily: FONTS.family.regular }]}>
                        {item}
                      </Text>
                    </View>
                  </GHTouchableOpacity>
                )}
              />
            </>
          )}

          {/* Clear location option */}
          {value ? (
            <GHTouchableOpacity style={styles.clearLocation} onPress={handleClear} activeOpacity={0.7}>
              <Text style={[styles.clearLocationText, { color: colors.danger, fontFamily: FONTS.family.regular }]}>
                Remove location
              </Text>
            </GHTouchableOpacity>
          ) : null}
          <View style={{ height: Math.max(insets.bottom, 20) }} />
          </KeyboardAvoidingView>
          </Animated.View>
        </GestureHandlerRootView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  fieldText: { flex: 1, fontSize: FONTS.sizes.md },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  backdropSpacer: {
    height: 60,
  },
  sheetCard: {
    flex: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  modal: { flex: 1 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
  },
  headerBtn: { minWidth: 60 },
  headerBtnRight: { alignItems: 'flex-end' },
  // Same look as the app's round back button (FloatingBackButton), but a gesture-handler
  // touchable so it works inside this sheet like its other buttons
  backBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  modalTitle: { fontSize: FONTS.sizes.lg },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.lg,
    paddingHorizontal: SPACING.md,
    // Fixed-feel height with the input filling it (below), same as the friend search, so iOS
    // centres the text; padding around the input left the text sitting a few points low.
    // minHeight lets it grow with larger text sizes.
    minHeight: 50,
    gap: SPACING.sm,
  },
  searchInputWrap: { flex: 1, alignSelf: 'stretch', justifyContent: 'center' },
  searchInput: { flex: 1, fontSize: FONTS.sizes.md, paddingVertical: 0 },
  searchPlaceholder: { position: 'absolute', left: 0, right: 0, fontSize: FONTS.sizes.md },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    borderRadius: 10,
    borderWidth: 1,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
  },
  gpsBtnText: { fontSize: FONTS.sizes.md },
  errorText: { fontSize: FONTS.sizes.sm, marginHorizontal: SPACING.lg, marginTop: SPACING.sm },
  sectionLabel: {
    fontSize: FONTS.sizes.xs,
    letterSpacing: 1.5,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  resultIcon: { marginRight: SPACING.md },
  resultText: { flex: 1 },
  resultPrimary: { fontSize: FONTS.sizes.md },
  resultSecondary: { fontSize: FONTS.sizes.sm, marginTop: 2 },
  clearLocation: { padding: SPACING.lg, alignItems: 'center', marginTop: SPACING.md },
  clearLocationText: { fontSize: FONTS.sizes.md },
});
