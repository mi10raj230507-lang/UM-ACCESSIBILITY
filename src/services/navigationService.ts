import {
  atlasSearchDestinations,
  AtlasSearchDestination,
} from '../data/atlas/atlasDestinationsService';
import { destinations } from '../data/destinationData';

// ==========================================
// UNIFIED NAVIGATION SERVICE
// ==========================================
//
// One destination model for search and navigation. Sources:
//
//   1. Atlas buildings + faculty zones (atlasDestinationsService,
//      788 targets) — names carry an is-inferred flag from the
//      Atlas dataset; inferred names are displayed with a marker
//      and are NEVER presented as verified official names.
//   2. The legacy 3 hardcoded destinations (destinationData.ts) —
//      kept for continuity; their OSM-mapped entrances remain
//      usable as fallback coordinates.
//
// Routing is exclusively the existing offline Atlas engine
// (atlasRoutingService): Atlas graph is the network, OSM data
// (via atlasOsmService) enriches edges with accessibility
// attributes. There is no second OSM route. Building entrance
// nodes (Atlas node indices) are used when present; destinations
// without a usable entrance fall back to coordinate snapping,
// and unrouteable ones surface a clear explanation.
//
// ==========================================
// TYPES
// ==========================================

export type NavigationDestination = {
  /** Stable unique id. */
  id: string;
  /** Display name. */
  name: string;
  /** Display category (building category or zone kind). */
  category: string;
  /**
   * Disambiguating context for the search-result subtitle, derived
   * only from real dataset fields (faculty id, building code) —
   * never invented names. Empty when no context exists.
   */
  context: string;
  /** True when the name is inferred by the Atlas pipeline. */
  nameIsInferred: boolean;
  /** Display coordinates (centre). */
  latitude: number;
  longitude: number;
  /**
   * Atlas graph node index of the building entrance. Routes use
   * this exactly when present; otherwise the coordinate snaps to
   * the nearest pedestrian-preferred node.
   */
  entranceNode: number | undefined;
  /** True when this destination came from the legacy 3-item list. */
  isLegacy: boolean;
};

export type SearchOutcome =
  | { kind: 'ok'; results: NavigationDestination[] }
  | { kind: 'too-short' };

// ==========================================
// BUILD THE UNIFIED LIST
// ==========================================

// Meaningless Atlas building names that must not appear as normal
// search results. These are pipeline artifacts ("Block" piece
// labels, unnamed appendages, utility structures with no
// distinguishing context) rather than real destinations.
const HIDDEN_NAME_PATTERNS = [
  /covered walkway canopy/i,
  /^wing \d+$/i,
  /^block$/i,
  // Utility structures: numerous near-identical records with no
  // disambiguating context (e.g. 49 "PPUM Clinical Wing" pieces,
  // multiple "Tempat Sampah" garbage spots). Real buildings keep
  // their faculty/code context; these do not.
  /^ppum clinical wing$/i,
  /^tempat sampah$/i,
];

function isSearchableAtlasDestination(
  destination: AtlasSearchDestination
): boolean {
  // Unnamed or empty
  if (!destination.name || destination.name.trim() === '') {
    return false;
  }
  // Canopy walkway segments (already excluded from
  // destinationBuildings, but double-guard here).
  if (HIDDEN_NAME_PATTERNS.some((p) => p.test(destination.name))) {
    return false;
  }
  return true;
}

function toNavigationDestination(
  destination: AtlasSearchDestination
): NavigationDestination {
  // Disambiguating context from REAL dataset fields only: the
  // building's faculty id and/or code. Faculty ids like 'FK',
  // 'FSKTM' come from the Atlas faculties dataset; codes like
  // 'B-G-DK1' from the buildings dataset. Never invented.
  const building = destination.building;
  const contextParts: string[] = [];
  if (building?.facultyId && building.facultyId.trim() !== '') {
    contextParts.push(building.facultyId);
  }
  if (building?.code && building.code.trim() !== '') {
    contextParts.push(building.code);
  }
  return {
    id: destination.id,
    name: destination.name,
    category: destination.category,
    context: contextParts.join(' · '),
    nameIsInferred: destination.nameIsInferred,
    latitude: destination.latitude,
    longitude: destination.longitude,
    entranceNode: destination.entranceNode,
    isLegacy: false,
  };
}

const atlasNavigationDestinations: NavigationDestination[] =
  atlasSearchDestinations
    .filter(isSearchableAtlasDestination)
    .map(toNavigationDestination);

// Legacy destinations, minus any that duplicate an Atlas
// destination (same entrance coordinates or same name+location).
const legacyNavigationDestinations: NavigationDestination[] = destinations
  .map((destination): NavigationDestination => ({
    id: `legacy-${destination.id}`,
    name: destination.name,
    category: destination.category,
    context: '',
    nameIsInferred: false,
    latitude: destination.latitude,
    longitude: destination.longitude,
    // Legacy entrances are OSM node coordinates, NOT Atlas node
    // indices — they cannot be used as entranceNode. Routing
    // snaps these by coordinate.
    entranceNode: undefined,
    isLegacy: true,
  }))
  .filter((legacy) => {
  // Skip legacy items whose centre is near an Atlas destination
  // of the same place — the Atlas version (with its entrance
  // node) supersedes the legacy copy. "Main Library" (legacy)
  // sits ~8 m from "Perpustakaan Utama (Main Library)" (Atlas,
  // entrance node 7888), so the legacy copy is dropped.
  const nearbyAtlas = atlasNavigationDestinations.find(
    (atlasDestination) =>
      Math.abs(atlasDestination.latitude - legacy.latitude) < 0.0005 &&
      Math.abs(atlasDestination.longitude - legacy.longitude) < 0.0005
    );
  return nearbyAtlas === undefined;
  });

/** All searchable navigation destinations (buildings, faculties, legacy). */
export const navigationDestinations: NavigationDestination[] = [
  ...atlasNavigationDestinations,
  ...legacyNavigationDestinations,
];

// ==========================================
// SEARCH
// ==========================================

const MIN_QUERY_LENGTH = 2;
const RESULT_LIMIT = 12;

/**
 * Case-insensitive partial-name search across all destinations.
 * Ranked: exact match > prefix match > substring match; confirmed
 * (non-inferred) names rank above inferred names at equal rank.
 */
export function searchDestinations(query: string): SearchOutcome {
  const trimmed = query.trim();

  if (trimmed.length < MIN_QUERY_LENGTH) {
    return { kind: 'too-short' };
  }

  const q = trimmed.toLowerCase();

  const scored = navigationDestinations
    .map((destination) => {
      const n = destination.name.toLowerCase();
      let score = 0;
      if (n === q) {
        score = 100;
      } else if (n.startsWith(q)) {
        score = 80;
      } else {
        const idx = n.indexOf(q);
        if (idx >= 0) {
          score = 50 - Math.min(idx, 20);
        }
      }
      return { destination, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      if (a.destination.nameIsInferred !== b.destination.nameIsInferred) {
        return a.destination.nameIsInferred ? 1 : -1;
      }
      return a.destination.name.localeCompare(b.destination.name);
    })
    .slice(0, RESULT_LIMIT)
    .map((entry) => entry.destination);

  return { kind: 'ok', results: scored };
}

// ==========================================
// ROUTING TARGET RESOLUTION
// ==========================================

import {
  getEntranceNodeLocation,
} from '../data/atlas/atlasGraphService';

export type RouteTarget =
  | {
      kind: 'entrance-node';
      /** Atlas graph node index — used exactly by the router. */
      entranceNode: number;
    }
  | {
      kind: 'coordinates';
      latitude: number;
      longitude: number;
      note: 'no-usable-entrance';
    };

/**
 * Resolves a destination into a routing target. Uses the Atlas
 * entrance node when present and valid; otherwise falls back to
 * the destination's coordinates (snapped by the router).
 */
export function resolveRouteTarget(
  destination: NavigationDestination
): RouteTarget {
  if (
    destination.entranceNode !== undefined &&
    getEntranceNodeLocation(destination.entranceNode) !== undefined
  ) {
    return {
      kind: 'entrance-node',
      entranceNode: destination.entranceNode,
    };
  }
  return {
    kind: 'coordinates',
    latitude: destination.latitude,
    longitude: destination.longitude,
    note: 'no-usable-entrance',
  };
}

// ==========================================
// SUMMARY
// ==========================================

export function getNavigationSummary() {
  return {
    totalDestinations: navigationDestinations.length,
    atlasBuildings: navigationDestinations.filter((d) => !d.isLegacy && d.category !== 'faculty' && d.category !== 'college' && d.category !== 'institute' && d.category !== 'landmark' && d.category !== 'medical').length,
    atlasZones: navigationDestinations.filter(
      (d) =>
        !d.isLegacy &&
        ['faculty', 'college', 'institute', 'landmark', 'medical'].includes(d.category)
    ).length,
    legacy: navigationDestinations.filter((d) => d.isLegacy).length,
    withEntranceNodes: navigationDestinations.filter(
      (d) => d.entranceNode !== undefined
    ).length,
    withoutEntranceNodes: navigationDestinations.filter(
      (d) => d.entranceNode === undefined
    ).length,
  };
}

// ==========================================
// VOICE DESTINATION MATCHING (STT-aware)
// ==========================================
//
// Spoken building codes reach STT in many shapes: "KK1", "KK 1",
// "K K 1", "K.K.1", "KK one". The recogniser may also spell out
// letters and map digits to words. Matching normalises the
// transcript and the destination's code context (faculty id or
// building code) so short codes match reliably, with a strict
// priority: exact code > normalised code > existing name search.
// Fuzzy name search never overrides a strong code match.

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  ten: '10', eleven: '11', twelve: '12', thirteen: '13',
  fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17',
  eighteen: '18', nineteen: '19', twenty: '20',
};

/**
 * Normalises spoken text for code matching: lowercase, strips
 * punctuation, converts number words to digits ("KK one" → "kk1"),
 * and removes ALL spaces ("K K 1" → "kk1"). Pure — no data access.
 */
export function normaliseSpokenCode(text: string): string {
  let t = text.toLowerCase().trim();
  // "K.K.1" → "k k 1" (dots become separators, handled below)
  t = t.replace(/[.,\-_/]+/g, ' ');
  // number words → digits (word-bounded)
  for (const [word, digit] of Object.entries(NUMBER_WORDS)) {
    t = t.replace(new RegExp(`\\b${word}\\b`, 'g'), digit);
  }
  // collapse everything: remove spaces entirely so "kk 12" == "kk12"
  return t.replace(/\s+/g, '');
}

/** A destination's code tokens (faculty id, building code) — real data only. */
function destinationCodeTokens(destination: NavigationDestination): string[] {
  const tokens: string[] = [];
  if (destination.context) {
    for (const part of destination.context.split('·')) {
      const token = normaliseSpokenCode(part);
      if (token.length >= 2) {
        tokens.push(token);
      }
    }
  }
  return tokens;
}

export type VoiceDestinationMatch = {
  /** Ranked results, strongest first. */
  results: NavigationDestination[];
  /** True when an exact/normalised code match drove the result. */
  matchedByCode: boolean;
};

/**
 * Matches SPOKEN destination text against the existing UM
 * destinations. Priority (strict — fuzzy never overrides code):
 *   1. Exact spoken code == destination code (e.g. "kk1").
 *   2. Normalised code (number words, spacing, punctuation).
 *   3. The existing name/alias search (searchDestinations).
 */
export function matchSpokenDestination(
  spokenText: string
): VoiceDestinationMatch {
  const spoken = normaliseSpokenCode(spokenText);

  if (spoken.length >= 2) {
    // 1+2: code match (exact after normalisation — both sides use
    // the same normaliser, so "KK one" and "kk1" are identical).
    const codeMatches = navigationDestinations.filter((destination) =>
      destinationCodeTokens(destination).some((token) => token === spoken)
    );
    if (codeMatches.length > 0) {
      return { results: codeMatches.slice(0, 12), matchedByCode: true };
    }
    // Prefix code match ("kk1" spoken may also match "kk12" codes
    // partially; keep it weaker than exact and capped).
    const prefixMatches = navigationDestinations.filter((destination) =>
      destinationCodeTokens(destination).some(
        (token) => token.startsWith(spoken) && token !== spoken
      )
    );
    if (prefixMatches.length > 0 && prefixMatches.length <= 6) {
      return { results: prefixMatches.slice(0, 6), matchedByCode: true };
    }
  }

  // 3: fall back to the existing name search (aliases included).
  const outcome = searchDestinations(spokenText);
  if (outcome.kind === 'ok') {
    return { results: outcome.results, matchedByCode: false };
  }
  return { results: [], matchedByCode: false };
}
