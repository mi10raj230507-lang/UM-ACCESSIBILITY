import React, { useEffect, useRef, useState } from 'react';

import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';

import MapView, {
  Marker,
  Polygon,
  Polyline,
  Region,
} from 'react-native-maps';

import * as Location from 'expo-location';

import DestinationSearch from './src/components/DestinationSearch';

import {
  NavigationDestination,
  resolveRouteTarget,
} from './src/services/navigationService';

import {
  calculateAtlasRoute,
  calculateAtlasRouteToEntrance,
  AtlasRoute,
} from './src/services/atlasRoutingService';

import {
  buildNavigationInstructions,
  NavigationInstruction,
  estimateWalkingMinutes,
  formatDistance,
} from './src/services/navigationInstructionsService';

import {
  startProgress,
  updateProgress,
  ProgressState,
  NavigationProgress,
} from './src/services/navigationProgressService';

import {
  startArrivalTracking,
  checkArrival,
  resolveArrivalCentre,
  ArrivalState,
} from './src/services/navigationArrivalService';

import {
  startVoiceHaptics,
  stopVoiceHaptics,
  announce,
  pulse,
  cancelSpeech,
  instructionAnnouncement,
  VoiceHapticState,
} from './src/services/voiceHapticsService';

import {
  createCameraControllerState,
  suspendFollowing,
  resumeFollowing,
  processCameraFix,
  overviewCamera,
  GpsFix,
  CameraControllerState,
  CameraTarget,
} from './src/services/navigationCameraService';

import {
  createSimulationState,
  startSimulation,
  pauseSimulation,
  resumeSimulation,
  advanceSimulation,
  remainingDistanceMetres,
  DEFAULT_SIMULATION_SPEED_METRES_PER_SECOND,
  SimulationState,
} from './src/services/demoSimulationService';

import {
  createOffRouteState,
  checkOffRoute,
  resetOffRoute,
  OffRouteState,
} from './src/services/offRouteService';

import {
  updateNavigationMarker,
  markerRotationDegrees,
  clearNavigationMarker,
  NavigationMarkerState,
} from './src/services/navigationMarkerService';


import {
  getPathComponentId,
} from './src/services/networkService';

import { campusPaths } from './src/services/pathService';

import {
  atlasEdges,
  atlasNodes,
  AtlasEdge,
} from './src/data/atlas/atlasGraphService';

import {
  atlasBuildings,
  AtlasBuilding,
} from './src/data/atlas/atlasBuildingsService';

import {
  tactileSurveyPaths,
  verifiedTactilePaths,
  findNearestTactilePaving,
  NearestTactileResult,
  TACTILE_SURVEY_INFO,
} from './src/services/tactileSurveyService';

import campusBoundaryRaw from './src/data/umCampusBoundary.json';

// ==========================================
// MAP CONFIGURATION
// ==========================================

const UM_REGION: Region = {
  latitude: 3.1200,
  longitude: 101.6544,
  latitudeDelta: 0.012,
  longitudeDelta: 0.012,
};

// Simulated starting location for testing.
// This is NOT the user's real GPS location.
const UM_DEMO_LOCATION = {
  latitude: 3.1200,
  longitude: 101.6544,
};

// ==========================================
// CAMPUS BOUNDARY (OSM relation 4046604)
// ==========================================

type BoundaryRing = { latitude: number; longitude: number }[];

const campusBoundaryRings = (campusBoundaryRaw as { rings?: BoundaryRing[] })
  .rings ?? [];


// ==========================================
// ATLAS WALKING NETWORK (Stage 1: display only)
// ==========================================

// The Atlas graph stores walking edges as individual node pairs.
// Rendering ~6,400 two-point polylines would hurt map performance,
// so consecutive edges are merged into longer polylines first:
// a chain continues while the tail node has degree 2 in the
// walking subgraph (i.e. it is a pass-through vertex with exactly
// one onward edge). Parallel edges (same node pair) and self-loop
// edges are skipped so no geometry is rendered twice. This reduces
// the layer from 6,474 edges to ~1,850 polylines. Node indices are
// preserved â€” coordinates are read directly from the Atlas nodes.

type AtlasPolyline = {
  id: string;
  coordinates: { latitude: number; longitude: number }[];
};

function buildAtlasWalkingPolylines(
  edges: AtlasEdge[],
  nodes: { latitude: number; longitude: number }[]
): AtlasPolyline[] {
  // Degree of each node within the walking subgraph.
  const walkingDegree = new Map<number, number>();
  for (const edge of edges) {
    walkingDegree.set(edge.from, (walkingDegree.get(edge.from) ?? 0) + 1);
    walkingDegree.set(edge.to, (walkingDegree.get(edge.to) ?? 0) + 1);
  }

  // Deduplicate: one entry per unordered node pair (parallel edges
  // and self-loops would render duplicate geometry).
  const uniqueEdges = new Map<string, AtlasEdge>();
  for (const edge of edges) {
    if (edge.from === edge.to) {
      continue;
    }
    const key = edge.from < edge.to
      ? `${edge.from}:${edge.to}`
      : `${edge.to}:${edge.from}`;
    if (!uniqueEdges.has(key)) {
      uniqueEdges.set(key, edge);
    }
  }

  // Adjacency index over unique edges for O(V+E) chain merging.
  const adjacency = new Map<number, { key: string; other: number }[]>();
  for (const [key, edge] of uniqueEdges) {
    let entries = adjacency.get(edge.from);
    if (!entries) {
      entries = [];
      adjacency.set(edge.from, entries);
    }
    entries.push({ key, other: edge.to });

    entries = adjacency.get(edge.to);
    if (!entries) {
      entries = [];
      adjacency.set(edge.to, entries);
    }
    entries.push({ key, other: edge.from });
  }

  // Merge chains of degree-2 pass-through nodes.
  const visited = new Set<string>();
  const polylines: AtlasPolyline[] = [];

  for (const [startKey, startEdge] of uniqueEdges) {
    if (visited.has(startKey)) {
      continue;
    }

    const nodeIds = [startEdge.from, startEdge.to];
    visited.add(startKey);

    // Extend forwards from the tail while it is a pass-through node.
    let tail = startEdge.to;
    while ((walkingDegree.get(tail) ?? 0) === 2) {
      let extended = false;
      for (const { key, other } of adjacency.get(tail) ?? []) {
        if (visited.has(key)) {
          continue;
        }
        nodeIds.push(other);
        visited.add(key);
        tail = other;
        extended = true;
        break;
      }
      if (!extended) {
        break;
      }
    }

    const coordinates = nodeIds
      .map((nodeId) => nodes[nodeId])
      .filter(
        (node): node is { latitude: number; longitude: number } =>
          node !== undefined
      );

    if (coordinates.length >= 2) {
      polylines.push({ id: startKey, coordinates });
    }
  }

  return polylines;
}

// Walking edges only: footpaths, covered walkways and stairways.
// Road/driveway edges (kind 'road') are deliberately excluded from
// the pedestrian walking overlay.
const ATLAS_WALKING_KINDS = new Set(['footpath', 'coveredWalkway', 'stairway']);

const atlasWalkingPolylines: AtlasPolyline[] = buildAtlasWalkingPolylines(
  atlasEdges.filter((edge) => ATLAS_WALKING_KINDS.has(edge.kind)),
  atlasNodes.map((node) => ({
    latitude: node.latitude,
    longitude: node.longitude,
  }))
);

// ==========================================
// ATLAS BUILDING FOOTPRINTS (Stage 2: display only)
// ==========================================

// Building footprints from atlasBuildingsService, converted once
// at module load into react-native-maps coordinate arrays so the
// map layer never recomputes on re-render. Covered walkway canopy
// segments (the 138 "â€¦ â€” Covered Walkway Canopy" features) are
// excluded â€” they are walkway pieces, not buildings; landmark
// canopies (shelters, dining canopies) are kept. Only closed rings
// with >= 4 unique valid positions are rendered; anything else is
// skipped and counted. Building ids/names are preserved for map
// callouts but do NOT create destination-selection behaviour.

type AtlasBuildingPolygon = {
  id: string;
  name: string;
  coordinates: { latitude: number; longitude: number }[];
};

const COVERED_WALKWAY_CANOPY_PATTERN = /covered walkway/i;

function isValidPosition(
  pair: unknown
): pair is [number, number] {
  return (
    Array.isArray(pair) &&
    pair.length >= 2 &&
    typeof pair[0] === 'number' &&
    Number.isFinite(pair[0]) &&
    typeof pair[1] === 'number' &&
    Number.isFinite(pair[1])
  );
}

function buildAtlasBuildingPolygons(
  buildings: AtlasBuilding[]
): AtlasBuildingPolygon[] {
  const polygons: AtlasBuildingPolygon[] = [];
  let skippedInvalid = 0;

  for (const building of buildings) {
    if (
      building.isCanopy &&
      COVERED_WALKWAY_CANOPY_PATTERN.test(building.name)
    ) {
      continue;
    }

    const ring = building.footprint?.coordinates;
    if (!Array.isArray(ring)) {
      skippedInvalid++;
      continue;
    }

    const positions = ring.filter(isValidPosition);
    if (positions.length < 4) {
      skippedInvalid++;
      continue;
    }

    const coordinates = positions.map(
      ([longitude, latitude]) => ({ latitude, longitude })
    );

    polygons.push({
      id: building.id,
      name: building.name,
      coordinates,
    });
  }

  return polygons;
}

const atlasBuildingPolygons: AtlasBuildingPolygon[] =
  buildAtlasBuildingPolygons(atlasBuildings);

// ==========================================
// MAIN APP
// ==========================================

export default function App() {
  const mapRef = useRef<MapView>(null);

  // GPS STATES
  const [permission, setPermission] = useState(false);
  const [location, setLocation] =
    useState<Location.LocationObject | null>(null);
  const [status, setStatus] = useState('Waiting for GPS...');
  const [useDemoLocation, setUseDemoLocation] = useState(false);

  const activeCoordinates = useDemoLocation
    ? UM_DEMO_LOCATION
    : location
      ? {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        }
      : null;

  // UI STATES
  const [selectedPathId, setSelectedPathId] = useState<number | null>(null);
  const [selectedDestination, setSelectedDestination] =
    useState<NavigationDestination | null>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [legendExpanded, setLegendExpanded] = useState(false);
  const [panelExpanded, setPanelExpanded] = useState(true);
  // Optional accessibility overlays default OFF (bug-fix stage):
  // the default map prioritises user location, destination and the
  // single selected route. The underlying tactile survey data is
  // unchanged — the layer is only hidden until toggled on.
  const [showTactileSurvey, setShowTactileSurvey] = useState(false);
  // Atlas walking network overlay (Stage 1: display only).
  const [showAtlasWalking, setShowAtlasWalking] = useState(false);
  // Atlas building footprints overlay (Stage 2: display only).
  const [showAtlasBuildings, setShowAtlasBuildings] = useState(false);
  // OSM path inspector (Stage 8E-1): the 413-path OSM network with
  // its rainbow component colours is a debugging/inspection tool,
  // not a navigation layer. Hidden by default; enabling it shows
  // the full inspection network (tap-to-inspect preserved).
  const [showPathInspector, setShowPathInspector] = useState(false);
  // Campus boundary outline (Stage 8E-1): optional context layer,
  // hidden by default for a clean navigation view.
  const [showCampusBoundary, setShowCampusBoundary] = useState(false);

  // ROUTE STATES â€” the single unified navigation route (Atlas
  // engine; OSM data enriches edges, never a second route).
  const [route, setRoute] = useState<AtlasRoute | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [instructions, setInstructions] = useState<NavigationInstruction[]>([]);
  const [loadingRoute, setLoadingRoute] = useState(false);
  // Which lookup the current route belongs to: 'destination' (a
  // selected building/faculty) or 'tactile' (nearest tactile
  // paving). Prevents clearing an unrelated route by mistake.
  const [routePurpose, setRoutePurpose] = useState<'destination' | 'tactile' | null>(null);

  // LIVE NAVIGATION (Stage 8E / L3): tracking state for the L1
  // progress service and L2 arrival service. Refs hold the opaque
  // service states (mutated per GPS fix without re-rendering);
  // mirrored display state drives the live panel.
  const [navigationActive, setNavigationActive] = useState(false);
  const progressStateRef = useRef<ProgressState | null>(null);
  const arrivalStateRef = useRef<ArrivalState | null>(null);
  const [liveProgress, setLiveProgress] = useState<NavigationProgress | null>(null);
  const [arrivalNotified, setArrivalNotified] = useState(false);
  // Guard against stale GPS fixes: session id increments on every
  // navigation start/reset; fixes from an old session are ignored.
  const navigationSessionRef = useRef(0);
  // Voice + haptic guidance (Stage 8F): independently mutable
  // settings, on by default; state carried per navigation session.
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const voiceHapticsRef = useRef<VoiceHapticState | null>(null);
  // Navigation camera (Stage 8G-1): Google-Maps-style tilted
  // forward-facing camera while navigating. Controller state is a
  // ref (mutated per fix without re-render); the mode flag drives
  // the recenter button's visibility.
  const cameraStateRef = useRef<CameraControllerState>(
    createCameraControllerState()
  );
  const [navigationCameraMode, setNavigationCameraMode] = useState(false);
  // DEMO SIMULATION (Stage 8G-2): walks the route geometry so the
  // navigation camera (and the whole pipeline) can be tested
  // without physically walking. Always labelled DEMO — synthetic
  // fixes are never presented as real GPS.
  const [simulationActive, setSimulationActive] = useState(false);
  const simulationStateRef = useRef<SimulationState>(createSimulationState());
  const [simulationRunning, setSimulationRunning] = useState(false);
  const [simulationSpeed, setSimulationSpeed] = useState(
    DEFAULT_SIMULATION_SPEED_METRES_PER_SECOND
  );
  const simulationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Off-route detection (Stage 8H): consumes L1's
  // distanceToRouteMetres. Manual reroute only — no automatic
  // rerouting (per 8B risk register R3 gating).
  const offRouteStateRef = useRef<OffRouteState>(createOffRouteState());
  const [offRoute, setOffRoute] = useState(false);
  // Navigation position marker (Stage 8I): the blue navigation
  // puck shown only during active navigation. Position follows the
  // SAME fixes as the navigation pipeline (live GPS or demo
  // simulation); rotation comes from the camera controller's
  // authoritative heading — one shared policy, no double rotation.
  // A ref mirrors the state so fix-driven updates read the current
  // marker state without depending on render timing.
  const [navigationMarker, setNavigationMarker] =
    useState<NavigationMarkerState | null>(null);
  const navigationMarkerRef = useRef<NavigationMarkerState | null>(null);

  // Location mode separation (mode-separation stage): the mode flag
  // and simulation flag are mirrored into refs so the single GPS
  // watcher (created once in an empty-deps effect closure) can read
  // their CURRENT values. Previously the watcher closure captured
  // `simulationActive` as stale state — real GPS fixes kept feeding
  // the navigation pipeline during an active simulation.
  const useDemoLocationRef = useRef(useDemoLocation);
  const simulationActiveRef = useRef(simulationActive);
  useEffect(() => {
    useDemoLocationRef.current = useDemoLocation;
  }, [useDemoLocation]);
  useEffect(() => {
    simulationActiveRef.current = simulationActive;
  }, [simulationActive]);

  // NEAREST TACTILE PAVING STATES
  const [nearestTactile, setNearestTactile] =
    useState<NearestTactileResult | null>(null);
  const [loadingNearestTactile, setLoadingNearestTactile] = useState(false);
  // Walking route from the user to the nearest tactile point.
  // (tactile route reuses the unified route state)
  const [loadingTactileRoute, setLoadingTactileRoute] = useState(false);

  // NAVIGATION TARGET: resolved from the selected destination â€”
  // Atlas entrance node when present, coordinates otherwise.
  const routeTarget = selectedDestination
    ? resolveRouteTarget(selectedDestination)
    : null;

  const hasUsableEntrance =
    routeTarget !== null && routeTarget.kind === 'entrance-node';

  // SELECTED PATH INFORMATION
  const selectedPath = campusPaths.find(
    (path) => path.id === selectedPathId
  );

  const selectedComponentId = selectedPath
    ? getPathComponentId(selectedPath.nodeIds)
    : undefined;

  // ==========================================
  // GPS INITIALISATION
  // ==========================================

  // Latest-ref pattern (Stage 8I): the GPS watcher effect below
  // runs once with [] deps, so its closure holds FIRST-render
  // function instances. Any state read inside those functions
  // (navigationActive, route, ...) would be frozen at mount
  // values — real-GPS fixes were silently dropped after navigation
  // started (demo simulation worked because its timer is created
  // from a current-render handler). These refs always point at
  // the CURRENT render's handlers so live fixes reach live state.
  const processLiveNavigationFixRef = useRef(processLiveNavigationFix);
  const processCameraUpdateRef = useRef(processCameraUpdate);
  const updateNavigationMarkerFromFixRef = useRef(
    updateNavigationMarkerFromFix
  );
  useEffect(() => {
    processLiveNavigationFixRef.current = processLiveNavigationFix;
    processCameraUpdateRef.current = processCameraUpdate;
    updateNavigationMarkerFromFixRef.current = updateNavigationMarkerFromFix;
  });

  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let mounted = true;

    async function initializeGPS() {
      try {
        const { status: permissionStatus } =
          await Location.requestForegroundPermissionsAsync();

        if (!mounted) return;

        if (permissionStatus !== 'granted') {
          setStatus('Location permission denied');
          return;
        }

        setPermission(true);

        const initialLocation = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });

        if (!mounted) return;

        setLocation(initialLocation);
        setStatus('GPS connected');

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 3000,
            distanceInterval: 5,
          },
          (newLocation) => {
            if (!mounted) return;
            // Location mode separation: in DEMO LOCATION mode the
            // device GPS is suspended as the active source — real
            // fixes must not update `location` (which drives
            // route starts, markers and the "GPS" status), and
            // during an active simulation they must never overwrite
            // simulated coordinates. The refs carry the current
            // mode/simulation state into this long-lived closure.
            if (useDemoLocationRef.current) {
              return;
            }
            setLocation(newLocation);
            // Live navigation (Stage 8E): feed the SAME fix to the
            // L1/L2 services — no duplicate subscriptions. GPS
            // errors surface through coords validity; stale-session
            // fixes are ignored inside processLiveNavigationFix.
            try {
              const accuracy = newLocation.coords.accuracy ?? undefined;
              if (
                Number.isFinite(newLocation.coords.latitude) &&
                Number.isFinite(newLocation.coords.longitude)
              ) {
                processLiveNavigationFixRef.current(
                  newLocation.coords.latitude,
                  newLocation.coords.longitude,
                  accuracy,
                  navigationSessionRef.current
                );
                // Camera (Stage 8G-1): same fix drives the tilted
                // navigation camera — reads only, never affects
                // progress/arrival. Heading/speed passed for
                // reliable rotation.
                processCameraUpdateRef.current({
                  latitude: newLocation.coords.latitude,
                  longitude: newLocation.coords.longitude,
                  heading: newLocation.coords.heading ?? undefined,
                  speed: newLocation.coords.speed ?? undefined,
                  accuracyMetres: accuracy,
                });
                // Navigation position marker (Stage 8I): update
                // AFTER the camera so the marker reads the
                // controller's authoritative (gated) heading, not
                // the raw fix heading.
                updateNavigationMarkerFromFixRef.current({
                  latitude: newLocation.coords.latitude,
                  longitude: newLocation.coords.longitude,
                });
              }
            } catch (error) {
              // A GPS fix must never crash the navigation UI.
              console.error('Live navigation fix error:', error);
            }
          }
        );
      } catch (error) {
        console.error('GPS error:', error);

        if (mounted) {
          setStatus('Unable to get GPS location');
        }
      }
    }

    initializeGPS();

    return () => {
      mounted = false;
      subscription?.remove();
    };
  }, []);

  // ==========================================
  // LOCATION MODE
  // ==========================================

  function toggleLocationMode() {
    const nextMode = !useDemoLocation;

    if (!nextMode && !location) {
      Alert.alert(
        'GPS unavailable',
        'Wait for your live GPS location before switching to Live GPS.'
      );
      return;
    }

    setUseDemoLocation(nextMode);
    setRoute(null);
    setRouteError(null);
    setInstructions([]);
    setRoutePurpose(null);
    setNearestTactile(null);
    // Location mode separation: the previous mode's navigation
    // session used coordinates from that source. Stopping it resets
    // L1/L2 progress+arrival, cancels queued speech, exits the
    // navigation camera and clears off-route state, so no stale
    // session survives a mode switch.
    stopLiveNavigation();
    // Demo simulation (Stage 8G-2): leaving demo mode (or entering
    // it fresh) stops any running simulation explicitly. This
    // clears the timer and synthetic state before the new source
    // (device GPS or UM_DEMO_LOCATION) becomes active.
    stopDemoSimulation();

    const nextCoordinates = nextMode
      ? UM_DEMO_LOCATION
      : {
          latitude: location!.coords.latitude,
          longitude: location!.coords.longitude,
        };

    mapRef.current?.animateToRegion(
      {
        latitude: nextCoordinates.latitude,
        longitude: nextCoordinates.longitude,
        latitudeDelta: 0.004,
        longitudeDelta: 0.004,
      },
      800
    );
  }

  function centerOnUser() {
    if (!activeCoordinates) return;

    mapRef.current?.animateToRegion(
      {
        latitude: activeCoordinates.latitude,
        longitude: activeCoordinates.longitude,
        latitudeDelta: 0.004,
        longitudeDelta: 0.004,
      },
      800
    );
  }

  // ==========================================
  // DESTINATION SELECTION
  // ==========================================

  function selectDestination(destination: NavigationDestination) {
    // Selecting a destination continues from wherever the user is,
    // including after a nearest-tactile lookup. The tactile marker
    // stays visible; only the route to the tactile point is cleared
    // so the new destination route is unambiguous.
    setSelectedDestination(destination);
    setRoute(null);
    setRouteError(null);
    setInstructions([]);
    // Live navigation (Stage 8E): a new destination invalidates
    // the previous session — both L1/L2 services reset, and stale
    // GPS fixes from the old session are ignored.
    stopLiveNavigation();
    setSelectedPathId(null);
    setSearchExpanded(false);
    setPanelExpanded(true);

    const targetLatitude = destination.latitude;
    const targetLongitude = destination.longitude;

    mapRef.current?.animateToRegion(
      {
        latitude: targetLatitude,
        longitude: targetLongitude,
        latitudeDelta: 0.004,
        longitudeDelta: 0.004,
      },
      800
    );
  }

  // ==========================================
  // LIVE NAVIGATION SESSION (Stage 8E / L3)
  // ==========================================

  // ==========================================
  // NAVIGATION CAMERA (Stage 8G-1)
  // ==========================================

  /** Animates the map to a camera target with a gentle duration. */
  function animateNavigationCamera(camera: CameraTarget) {
    mapRef.current?.animateCamera(camera, { duration: 600 });
  }

  /**
   * Processes a GPS fix for the navigation camera (tilted,
   * forward-facing, following). Called from the same watcher fix
   * as progress/arrival — never a second subscription. Camera
   * updates cannot affect GPS progress: they only read the fix.
   */
  function processCameraUpdate(fix: GpsFix) {
    if (!navigationCameraMode) {
      return;
    }
    const { camera, state } = processCameraFix(
      fix,
      cameraStateRef.current,
      Date.now()
    );
    cameraStateRef.current = state;
    if (camera !== null) {
      animateNavigationCamera(camera);
    }
  }

  /**
   * Navigation position marker (Stage 8I): updates the marker from
   * an accepted fix. Position is stored verbatim; rotation uses
   * the camera controller's authoritative heading (the camera
   * update for this fix has already run). No-op outside active
   * navigation.
   */
  function updateNavigationMarkerFromFix(
    fix: Pick<GpsFix, 'latitude' | 'longitude'>
  ) {
    if (!navigationActive) {
      return;
    }
    const nextMarker = updateNavigationMarker(
      fix,
      cameraStateRef.current,
      navigationMarkerRef.current
    );
    navigationMarkerRef.current = nextMarker;
    setNavigationMarker(nextMarker);
  }

  /** Enters navigation camera mode (tilted, following). */
  function enterNavigationCamera(firstFix: GpsFix | null) {
    cameraStateRef.current = createCameraControllerState();
    setNavigationCameraMode(true);
    if (firstFix !== null) {
      // Immediate first framing — no throttle on start.
      const { camera, state } = resumeFollowing(
        cameraStateRef.current,
        firstFix
      );
      cameraStateRef.current = state;
      if (camera !== null) {
        animateNavigationCamera(camera);
      }
    }
  }

  /** Exits navigation camera mode and restores the normal overview. */
  function exitNavigationCamera() {
    setNavigationCameraMode(false);
    cameraStateRef.current = createCameraControllerState();
    // Restore the overview: frame the route when present, else a
    // plain region around the user/demo location.
    if (route !== null && route.coordinates.length > 0) {
      mapRef.current?.fitToCoordinates(route.coordinates, {
        edgePadding: { top: 130, right: 45, bottom: 300, left: 45 },
        animated: true,
      });
    } else if (activeCoordinates !== null) {
      mapRef.current?.animateToRegion(
        {
          latitude: activeCoordinates.latitude,
          longitude: activeCoordinates.longitude,
          latitudeDelta: 0.012,
          longitudeDelta: 0.012,
        },
        600
      );
    }
  }

  /**
   * Recenter button: restores the tilted navigation camera at the
   * user's current position and resumes automatic following.
   */
  function recenterNavigationCamera() {
    if (!navigationCameraMode) {
      return;
    }
    const fix: GpsFix | null =
      location !== null
        ? {
            latitude: location.coords.latitude,
            longitude: location.coords.longitude,
            heading: location.coords.heading ?? undefined,
            speed: location.coords.speed ?? undefined,
            accuracyMetres: location.coords.accuracy ?? undefined,
          }
        : activeCoordinates !== null
          ? {
              latitude: activeCoordinates.latitude,
              longitude: activeCoordinates.longitude,
            }
          : null;
    const { camera, state } = resumeFollowing(
      cameraStateRef.current,
      fix
    );
    cameraStateRef.current = state;
    if (camera !== null) {
      animateNavigationCamera(camera);
    }
  }

  /**
   * Manual map pan during navigation suspends automatic following
   * until recenter is pressed.
   */
  function onMapPanDuringNavigation() {
    if (navigationCameraMode && cameraStateRef.current.following) {
      cameraStateRef.current = suspendFollowing(cameraStateRef.current);
    }
  }

  // Stops live navigation and resets both tracking services. Also
  // used when a route is replaced, a destination changes, or the
  // panel closes — the L1/L2 services never see stale state.
  function stopLiveNavigation() {
    navigationSessionRef.current += 1; // invalidate in-flight fixes
    setNavigationActive(false);
    setLiveProgress(null);
    setArrivalNotified(false);
    progressStateRef.current = null; // resetProgress contract
    arrivalStateRef.current = null;  // resetArrival() contract
    // Voice/haptics (Stage 8F): stop speech immediately and clear
    // the announcement dedup state.
    voiceHapticsRef.current = stopVoiceHaptics();
    // Camera (Stage 8G-1): leave navigation camera mode, restore
    // the normal map overview.
    exitNavigationCamera();
    // Demo simulation (Stage 8G-2): stop any running simulation.
    stopDemoSimulation();
    // Off-route (Stage 8H): clear tracking on navigation stop.
    offRouteStateRef.current = resetOffRoute();
    setOffRoute(false);
    // Navigation position marker (Stage 8I): remove the navigation
    // puck immediately — the normal location presentation
    // (showsUserLocation blue dot) returns once navigation stops.
    navigationMarkerRef.current = clearNavigationMarker();
    setNavigationMarker(null);
  }

  // ==========================================
  // DEMO NAVIGATION SIMULATION (Stage 8G-2)
  // ==========================================

  /** Stops the simulation timer and resets simulation state. */
  function stopDemoSimulation() {
    if (simulationTimerRef.current !== null) {
      clearInterval(simulationTimerRef.current);
      simulationTimerRef.current = null;
    }
    lastSimTickRef.current = 0;
    simulationStateRef.current = createSimulationState();
    setSimulationActive(false);
    setSimulationRunning(false);
  }

  /**
   * One simulation tick: advances the simulated walker and feeds
   * the SYNTHETIC fix through the EXISTING pipeline — progress,
   * arrival, camera — exactly like a real GPS fix. No duplicated
   * navigation logic; the arrival pipeline triggers naturally.
   */
  // Speed-accuracy audit (Stage 8G-2): the tick interval is
  // NOMINALLY 1 s, but JS timers fire late under load. Measuring
  // the REAL elapsed time and passing it as dt keeps simulated
  // speed accurate despite delayed or missed ticks (previously a
  // hardcoded dt=1 made the simulation ~23% slower than the
  // selected speed under 1.3 s average gaps).
  const lastSimTickRef = useRef<number>(0);

  function runSimulationTick() {
    if (route === null || !useDemoLocation) {
      return;
    }
    // Location mode separation: simulated fixes are only legal in
    // DEMO LOCATION mode. If the mode was switched while a timer
    // was somehow still pending, drop the fix and clean up instead
    // of letting synthetic coordinates into the live pipeline.
    if (!useDemoLocationRef.current) {
      stopDemoSimulation();
      return;
    }
    const now = Date.now();
    // First tick after start/reset: lastSimTickRef is 0 — use the
    // nominal interval so the first step is not one huge jump.
    const elapsedSeconds =
      lastSimTickRef.current === 0
        ? 1
        : Math.min((now - lastSimTickRef.current) / 1000, 5);
    lastSimTickRef.current = now;
    const { state, fix } = advanceSimulation(
      route,
      simulationStateRef.current,
      elapsedSeconds,
      simulationSpeed
    );
    simulationStateRef.current = state;
    if (fix !== null) {
      try {
        processLiveNavigationFix(
          fix.latitude,
          fix.longitude,
          fix.accuracyMetres,
          navigationSessionRef.current
        );
        processCameraUpdate({
          latitude: fix.latitude,
          longitude: fix.longitude,
          heading: fix.heading,
          speed: fix.speed,
          accuracyMetres: fix.accuracyMetres,
        });
        // Navigation position marker (Stage 8I): same fix, after
        // the camera — the simulated heading flows through the
        // camera controller's gating first.
        updateNavigationMarkerFromFix({
          latitude: fix.latitude,
          longitude: fix.longitude,
        });
      } catch (error) {
        console.error('Demo simulation tick error:', error);
      }
    }
    if (state.finished) {
      // Walk reached the destination: stop the timer (arrival is
      // handled by the L2 pipeline from the last fixes).
      if (simulationTimerRef.current !== null) {
        clearInterval(simulationTimerRef.current);
        simulationTimerRef.current = null;
      }
      setSimulationRunning(false);
    }
  }

  /** Starts the demo simulation from the route start. */
  function startDemoSimulation() {
    if (route === null || !useDemoLocation) {
      return;
    }
    stopDemoSimulation();
    lastSimTickRef.current = 0; // first tick uses the nominal interval
    simulationStateRef.current = startSimulation();
    setSimulationActive(true);
    setSimulationRunning(true);
    simulationTimerRef.current = setInterval(runSimulationTick, 1000);
  }

  /** Pauses the simulation (position kept). */
  function pauseDemoSimulation() {
    if (simulationTimerRef.current !== null) {
      clearInterval(simulationTimerRef.current);
      simulationTimerRef.current = null;
    }
    simulationStateRef.current = pauseSimulation(simulationStateRef.current);
    setSimulationRunning(false);
  }

  /** Resumes the paused simulation. */
  function resumeDemoSimulation() {
    if (simulationStateRef.current.finished) {
      return;
    }
    lastSimTickRef.current = 0; // resume restarts the clock cleanly
    simulationStateRef.current = resumeSimulation(simulationStateRef.current);
    if (simulationStateRef.current.running && simulationTimerRef.current === null) {
      simulationTimerRef.current = setInterval(runSimulationTick, 1000);
    }
    setSimulationRunning(true);
  }

  /** Cycles the simulated walking speed. */
  function cycleSimulationSpeed() {
    const speeds = [0.8, 1.2, 2.0, 3.5];
    const idx = speeds.indexOf(simulationSpeed);
    setSimulationSpeed(speeds[(idx + 1) % speeds.length]);
  }

  // Starts tracking after a successful route calculation. Mirrors
  // the L1/L2 start contracts; increments the session id so any GPS
  // fix still referencing the old session is ignored.
  function startLiveNavigation(route: AtlasRoute, destination: NavigationDestination) {
    stopLiveNavigation(); // also cancels queued speech
    const { state: progressState } = startProgress(
      route,
      buildNavigationInstructions(route)
    );
    progressStateRef.current = progressState;

    // L2 arrival centre: the destination's entrance node when
    // present, else its coordinates.
    const arrivalDestination =
      destination.entranceNode !== undefined
        ? {
            latitude: destination.latitude,
            longitude: destination.longitude,
            entranceNode: destination.entranceNode,
          }
        : {
            latitude: destination.latitude,
            longitude: destination.longitude,
          };
    arrivalStateRef.current = startArrivalTracking(arrivalDestination);

    // Voice/haptics (Stage 8F): fresh session state (cancels
    // previous speech, resets dedup so a new route can announce).
    voiceHapticsRef.current = startVoiceHaptics();

    navigationSessionRef.current += 1;
    setNavigationActive(true);
    setArrivalNotified(false);
    setLiveProgress(null);

    // Navigation position marker (Stage 8I): seed the puck at the
    // current position (live GPS or demo location) so it is
    // visible immediately — before the first fix arrives. Rotation
    // starts null (no heading yet) and is set by the first fix.
    if (activeCoordinates !== null) {
      navigationMarkerRef.current = updateNavigationMarker(
        activeCoordinates,
        cameraStateRef.current,
        navigationMarkerRef.current
      );
      setNavigationMarker(navigationMarkerRef.current);
    } else {
      navigationMarkerRef.current = clearNavigationMarker();
      setNavigationMarker(null);
    }

    // Camera (Stage 8G-1): enter tilted navigation camera mode at
    // the user's current position (or demo location).
    enterNavigationCamera(
      activeCoordinates !== null
        ? {
            latitude: activeCoordinates.latitude,
            longitude: activeCoordinates.longitude,
            heading: location?.coords?.heading ?? undefined,
            speed: location?.coords?.speed ?? undefined,
            accuracyMetres: location?.coords?.accuracy ?? undefined,
          }
        : null
    );

    // Off-route (Stage 8H): fresh tracking for the new route.
    offRouteStateRef.current = resetOffRoute();
    setOffRoute(false);

    // Initial announcement: navigation started + first instruction.
    if (voiceHapticsRef.current !== null && instructions.length > 0) {
      announce(
        {
          kind: 'start',
          text: `Navigation started to ${destination.name}. ${instructions[0].text}.`,
        },
        voiceHapticsRef.current,
        voiceEnabled
      );
    }
  }

  // Processes one GPS fix against both services. Invoked from the
  // existing watcher effect — no duplicate subscriptions.
  function processLiveNavigationFix(
    latitude: number,
    longitude: number,
    accuracy: number | undefined,
    session: number
  ) {
    // Stale fix from a previous session: ignore entirely.
    if (session !== navigationSessionRef.current) {
      return;
    }
    if (!navigationActive || route === null) {
      return;
    }
    if (instructions.length === 0) {
      return;
    }

    // ---- L1 progress ----
    if (progressStateRef.current !== null) {
      const previousIndex = progressStateRef.current.currentInstructionIndex;
      const { state, progress: p } = updateProgress(
        route,
        instructions,
        { latitude, longitude, accuracyMetres: accuracy },
        progressStateRef.current
      );
      progressStateRef.current = state;
      setLiveProgress(p);

      // Off-route detection (Stage 8H): consumes the L1 reading's
      // distanceToRouteMetres — no separate GPS handling.
      const offRouteResult = checkOffRoute(p, offRouteStateRef.current);
      offRouteStateRef.current = offRouteResult.state;
      if (offRouteResult.offRoute !== offRoute) {
        setOffRoute(offRouteResult.offRoute);
      }

      // Voice/haptics (Stage 8F): when a new instruction becomes
      // active, announce it once (bucketed by distance-to-action)
      // and fire a light haptic. Dedup lives in the service, so
      // duplicate GPS updates cannot re-trigger either.
      if (
        voiceHapticsRef.current !== null &&
        p.instructionAdvanced &&
        p.currentInstructionIndex > previousIndex
      ) {
        const idx = p.currentInstructionIndex;
        const instruction = instructions[idx];
        if (instruction) {
          const event = instructionAnnouncement(
            idx,
            instruction,
            p.distanceToNextInstructionMetres
          );
          announce(event, voiceHapticsRef.current, voiceEnabled);
        }
        pulse(`instruction:${idx}`, 'instruction', voiceHapticsRef.current, hapticsEnabled);
      }
    }

    // ---- L2 arrival ----
    if (
      arrivalStateRef.current !== null &&
      selectedDestination !== null &&
      !arrivalNotified
    ) {
      const { state, result } = checkArrival(
        { latitude, longitude, accuracyMetres: accuracy },
        selectedDestination.entranceNode !== undefined
          ? {
              latitude: selectedDestination.latitude,
              longitude: selectedDestination.longitude,
              entranceNode: selectedDestination.entranceNode,
            }
          : {
              latitude: selectedDestination.latitude,
              longitude: selectedDestination.longitude,
            },
        arrivalStateRef.current
      );
      arrivalStateRef.current = state;
      if (result.arrived && !arrivalNotified) {
        // One-time arrival notification (latched by L2).
        setArrivalNotified(true);
        // Voice/haptics (Stage 8F): arrival announced once with a
        // success haptic. Proximity-labelled wording.
        if (voiceHapticsRef.current !== null) {
          announce(
            {
              kind: 'arrival',
              text: `You have arrived near ${selectedDestination?.name ?? 'your destination'}. This arrival is based on GPS proximity.`,
            },
            voiceHapticsRef.current,
            voiceEnabled
          );
          pulse('arrival', 'arrival', voiceHapticsRef.current, hapticsEnabled);
        }
      }
    }
  }

  // ==========================================
  // WALKING ROUTE (unified Atlas engine)
  // ==========================================

  /**
   * Manual reroute (Stage 8H): re-runs the EXISTING Atlas routing
   * from the user's CURRENT position to the same destination —
   * identical engine, safeguards, and costs; no new routing logic.
   * Triggered only from the off-route warning (never automatic).
   */
  function rerouteFromCurrentPosition() {
    if (!selectedDestination) {
      return;
    }
    // Reuse the entire existing route calculation by calling
    // getWalkingRoute — it routes from activeCoordinates (which is
    // the live GPS position) to the selected destination, restarts
    // navigation, camera, and voice via startLiveNavigation.
    getWalkingRoute();
  }

  function getWalkingRoute() {
    if (!activeCoordinates || !selectedDestination || !routeTarget) {
      Alert.alert(
        'Missing information',
        'Please wait for your location and select a destination.'
      );
      return;
    }

    setLoadingRoute(true);
    setRoute(null);
    setRouteError(null);
    setInstructions([]);
    setRoutePurpose('destination');

    try {
      const origin = {
        latitude: activeCoordinates.latitude,
        longitude: activeCoordinates.longitude,
      };

      // ONE unified route: the offline Atlas engine. OSM data
      // (via atlasOsmService) enriches matched edges with
      // accessibility attributes inside this calculation â€”
      // it never produces a second route.
      const result =
        routeTarget.kind === 'entrance-node'
          ? calculateAtlasRouteToEntrance(
              origin.latitude,
              origin.longitude,
              routeTarget.entranceNode
            )
          : calculateAtlasRoute(
              origin.latitude,
              origin.longitude,
              routeTarget.latitude,
              routeTarget.longitude
            );

      if (result.error || result.route === null) {
        // Clear explanation instead of silent failure.
        const reason = result.error ?? 'No route was found.';
        const guidance =
          routeTarget.kind === 'coordinates'
            ? ' This destination has no mapped Atlas entrance; the route may not reach the exact building.'
            : '';
        setRouteError(`${reason}${guidance}`);
        setPanelExpanded(true);
        return;
      }

      setRoute(result.route);
      setInstructions(buildNavigationInstructions(result.route));
      setPanelExpanded(true);

      // Live navigation (Stage 8E): begin tracking immediately
      // after a successful route calculation.
      startLiveNavigation(result.route, selectedDestination);

      if (result.route.coordinates.length > 0) {
        mapRef.current?.fitToCoordinates(result.route.coordinates, {
          edgePadding: {
            top: 130,
            right: 45,
            bottom: 300,
            left: 45,
          },
          animated: true,
        });
      }
    } catch (error) {
      console.error('Walking routing error:', error);
      setRouteError(
        error instanceof Error
          ? error.message
          : 'Unable to calculate walking route.'
      );
    } finally {
      setLoadingRoute(false);
    }
  }

  // ==========================================
  // NEAREST TACTILE PAVING
  // ==========================================

  function clearNearestTactile() {
    setNearestTactile(null);
    // Clear the route ONLY when it belongs to this tactile lookup —
    // never an unrelated building-destination route.
    if (routePurpose === 'tactile') {
      setRoute(null);
      setInstructions([]);
      setRouteError(null);
      setRoutePurpose(null);
    }
  }

  async function findNearestTactile() {
    // TASK 2.9: handle GPS permission errors explicitly.
    if (!activeCoordinates) {
      const { status: permissionStatus } =
        await Location.getForegroundPermissionsAsync();

      Alert.alert(
        permissionStatus !== 'granted'
          ? 'Location permission required'
          : 'Location unavailable',
        permissionStatus !== 'granted'
          ? 'Enable location permission in Settings to find the nearest tactile paving.'
          : 'Waiting for a GPS fix. Try again in a moment, or use the demo location.'
      );
      return;
    }

    if (loadingNearestTactile) return;

    // TASK 2.10: handle the no-data case up front.
    if (verifiedTactilePaths.length === 0) {
      Alert.alert(
        'No tactile paving data',
        'No verified tactile paving paths are available. Check the tactile paving dataset.'
      );
      return;
    }

    try {
      setLoadingNearestTactile(true);
      setNearestTactile(null);
  
      // TASK 2.2â€“2.4: shortest distance to every verified
      // LineString, nearest point on each line (not just vertices).
      const result = findNearestTactilePaving(
        {
          latitude: activeCoordinates.latitude,
          longitude: activeCoordinates.longitude,
        },
        verifiedTactilePaths
      );

      if (!result) {
        Alert.alert(
          'No tactile paving found',
          'No valid verified tactile paving paths are available to search.'
        );
        return;
      }

      setNearestTactile(result);
      setPanelExpanded(true);

      mapRef.current?.animateToRegion(
        {
          latitude: result.point.latitude,
          longitude: result.point.longitude,
          latitudeDelta: 0.004,
          longitudeDelta: 0.004,
        },
        800
      );
    } catch (error) {
      console.error('Nearest tactile paving error:', error);

      Alert.alert(
        'Search failed',
        error instanceof Error
          ? error.message
          : 'Unable to find the nearest tactile paving.'
      );
    } finally {
      setLoadingNearestTactile(false);
    }
  }

  // ==========================================
  // WALKING ROUTE TO NEAREST TACTILE PAVING
  // ==========================================

  // Uses the same unified offline Atlas routing engine as the
  // destination route — never a second routing system. Showing a
  // tactile route clears the destination route so the map only
  // ever displays ONE route line.
  function getRouteToNearestTactile() {
    if (!activeCoordinates || !nearestTactile) {
      Alert.alert(
        'Missing information',
        'Find the nearest tactile paving first, and wait for your location.'
      );
      return;
    }

    setLoadingTactileRoute(true);

    try {
      const origin = {
        latitude: activeCoordinates.latitude,
        longitude: activeCoordinates.longitude,
      };

      const destination = {
        latitude: nearestTactile.point.latitude,
        longitude: nearestTactile.point.longitude,
      };

      // Clear any previous route so only one route renders.
      setRoute(null);
      setInstructions([]);
      setRouteError(null);
      // Live navigation (Stage 8E): tactile routes do not track.
      stopLiveNavigation();
      setRoutePurpose('tactile');

      const result = calculateAtlasRoute(
        origin.latitude,
        origin.longitude,
        destination.latitude,
        destination.longitude
      );

      if (result.error || result.route === null) {
        Alert.alert(
          'No walking route available',
          result.error ??
            'No walking route was found from your location to the nearest tactile paving. The mapped tactile paths may not connect to the pedestrian network at that point.'
        );
        return;
      }

      // Reuse the same route state (single route rendering).
      setRoute(result.route);
      setPanelExpanded(true);

      if (result.route.coordinates.length > 0) {
        mapRef.current?.fitToCoordinates(result.route.coordinates, {
          edgePadding: {
            top: 130,
            right: 45,
            bottom: 300,
            left: 45,
          },
          animated: true,
        });
      }
    } catch (error) {
      console.error('Tactile walking routing error:', error);

      Alert.alert(
        'No walking route available',
        error instanceof Error
          ? error.message
          : 'No walking route was found from your location to the nearest tactile paving.'
      );
    } finally {
      setLoadingTactileRoute(false);
    }
  }

  // ==========================================
  // CLEAR / CLOSE INFORMATION
  // ==========================================

  function closeInformationPanel() {
    setSelectedPathId(null);
    setSelectedDestination(null);
    setRoute(null);
    setRouteError(null);
    setInstructions([]);
    setRoutePurpose(null);
    setNearestTactile(null);
    setPanelExpanded(false);
    // Live navigation (Stage 8E): closing the panel stops tracking.
    stopLiveNavigation();
  }

  // ==========================================
  // MAP INTERFACE
  // ==========================================

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={UM_REGION}
        showsUserLocation={permission && !useDemoLocation && !navigationActive}
        showsMyLocationButton={false}
        showsCompass
        // Navigation camera (Stage 8G-1): a manual drag during
        // navigation suspends automatic following until recenter.
        onPanDrag={onMapPanDuringNavigation}
      >
        {/* PEDESTRIAN PATH NETWORK — OSM path inspector (Stage 8E-1).
            Uniform light grey for ALL ordinary walkways (no
            component-based rainbow); tap-to-inspect preserved.
            Hidden by default for a clean navigation view. */}
        {showPathInspector &&
          campusPaths.map((path) => {
          const componentId = getPathComponentId(path.nodeIds);

          const isSelectedComponent =
            selectedComponentId !== undefined &&
            componentId === selectedComponentId;

          const routeIsActive = route !== null;
          const isDimmed =
            routeIsActive ||
            (selectedPath !== undefined && !isSelectedComponent);

          return (
            <Polyline
              key={path.id}
              coordinates={path.coordinates}
              strokeColor={
                isDimmed
                  ? '#D9DDE3'
                  : '#9E9E9E'
              }
              strokeWidth={isSelectedComponent && !routeIsActive ? 7 : 2}
              tappable
              onPress={() => {
                setSelectedPathId(path.id);
                setSelectedDestination(null);
                setRoute(null);
                setPanelExpanded(true);
              }}
            />
          );
        })}
        {/* ATLAS BUILDING FOOTPRINTS (Stage 2: display-only overlay.
            Semi-transparent amber fill with a clear outline so
            building shapes stay visible without obscuring the
            walking paths rendered above them. Non-tappable so
            building shapes never block the OSM path layer. */}
        {showAtlasBuildings &&
          atlasBuildingPolygons.map((polygon) => (
            <Polygon
              key={`atlas-building-${polygon.id}`}
              coordinates={polygon.coordinates}
              fillColor="rgba(245, 158, 11, 0.18)"
              strokeColor="#D97706"
              strokeWidth={1.5}
              zIndex={-2}
            />
          ))}

        {/* ATLAS WALKING NETWORK (Stage 1: display-only overlay.
            Merged edge chains rendered in violet so they can be
            visually compared against the OSM path network.
            Non-tappable so it never blocks the OSM path layer. */}
        {showAtlasWalking &&
          atlasWalkingPolylines.map((polyline) => (
            <Polyline
              key={`atlas-walking-${polyline.id}`}
              coordinates={polyline.coordinates}
              strokeColor="#7C3AED"
              strokeWidth={2.5}
              zIndex={-1}
            />
          ))}

        {/* CAMPUS BOUNDARY OUTLINE (OSM relation 4046604; subtle, non-tappable).
            Optional context layer — hidden by default (Stage 8E-1). */}
        {showCampusBoundary &&
          campusBoundaryRings.map((ring, index) => (
          <Polyline
            key={`campus-boundary-${index}`}
            coordinates={ring}
            strokeColor="#7A8AA0"
            strokeWidth={1.5}
            lineDashPattern={[6, 6]}
          />
        ))}

        {/* TACTILE PAVING OVERLAY (field-verified survey, one
            independent LineString per feature, non-tappable so it
            does not block interaction with the path network) */}
        {showTactileSurvey &&
          tactileSurveyPaths.map((path) => {
            const isNearestPath =
              nearestTactile !== null && nearestTactile.path.id === path.id;

            return (
              <Polyline
                key={`tactile-survey-${path.id}`}
                coordinates={path.coordinates}
                strokeColor="#22D3EE"
                strokeWidth={isNearestPath ? 6 : 4}
                zIndex={isNearestPath ? 10 : 0}
              />
            );
          })}

        {/* NEAREST TACTILE PAVING POINT */}
        {nearestTactile && (
          <Marker
            coordinate={{
              latitude: nearestTactile.point.latitude,
              longitude: nearestTactile.point.longitude,
            }}
            title="Nearest tactile paving"
            description={`Field-verified tactile paving, ${Math.round(nearestTactile.distanceMetres)} m away (straight-line).`}
            pinColor="cyan"
          />
        )}

        {/* DEMO STARTING LOCATION */}
        {/* Demo marker suppressed while a route is active (Stage
            8E-1): the route-start marker already shows the origin,
            avoiding two identical blue pins. */}
        {useDemoLocation && route === null && (
          <Marker
            coordinate={UM_DEMO_LOCATION}
            title="UM Demo Starting Location"
            description="Simulated location for testing. Not live GPS."
            pinColor="blue"
          />
        )}

        {/* BUILDING CENTRE */}
        {selectedDestination && (
          <Marker
            coordinate={{
              latitude: selectedDestination.latitude,
              longitude: selectedDestination.longitude,
            }}
            title={selectedDestination.name}
            description="Building location"
            pinColor="red"
          />
        )}


        {/* THE SELECTED NAVIGATION ROUTE (single unified Atlas
            route â€” never an OSM duplicate) */}
        {route && (
          <Polyline
            coordinates={route.coordinates}
            strokeColor="#1976D2"
            strokeWidth={6}
            zIndex={5}
          />
        )}

        {/* ROUTE START / DESTINATION MARKERS */}
        {route && activeCoordinates && !navigationActive && (
          <Marker
            coordinate={{
              latitude: activeCoordinates.latitude,
              longitude: activeCoordinates.longitude,
            }}
            title="Start"
            description="Your starting location"
            pinColor="blue"
          />
        )}

        {/* LIVE NAVIGATION POSITION MARKER (Stage 8I): the blue
            navigation puck. Shown ONLY during active navigation;
            replaces the static "Start" pin (hidden above) and the
            platform blue dot (showsUserLocation suppressed while
            navigating). Flat + rotation = map-space rotation: the
            tilted, rotating navigation camera renders it correctly
            without compounding angles (no double rotation).
            Heading comes from the camera controller's
            reliable-heading policy. */}
        {navigationActive && navigationMarker !== null && (
          <Marker
            coordinate={{
              latitude: navigationMarker.latitude,
              longitude: navigationMarker.longitude,
            }}
            anchor={{ x: 0.5, y: 0.5 }}
            flat
            rotation={markerRotationDegrees(navigationMarker)}
            zIndex={10}
            tracksViewChanges={false}
            title="Your current location"
          >
            <View
              style={styles.navigationMarkerPuck}
              accessibilityLabel="Your current walking location"
              accessibilityRole="image"
            >
              <View style={styles.navigationMarkerArrow} />
            </View>
          </Marker>
        )}
      </MapView>

      {/* ================================== */}
      {/* COMPACT HEADER */}
      {/* ================================== */}
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>UM ACCESS</Text>
          <Text style={styles.subtitle}>Accessible Campus Navigation</Text>
        </View>

        <View style={styles.headerStatus}>
          <View
            style={[
              styles.statusDot,
              useDemoLocation ? styles.demoDot : null,
              !activeCoordinates ? styles.inactiveDot : null,
            ]}
          />
          <Text style={styles.headerStatusText}>
            {useDemoLocation
              ? 'DEMO'
              : activeCoordinates
                ? 'GPS'
                : 'WAITING'}
          </Text>
        </View>
      </View>

      {/* DESTINATION SEARCH */}
      <View style={styles.searchContainer}>
        <DestinationSearch
          onSelect={selectDestination}
          expanded={searchExpanded}
          onToggle={() => setSearchExpanded((previous) => !previous)}
        />
      </View>

      {/* COMPACT LOCATION MODE SWITCH */}
      <TouchableOpacity
        style={[
          styles.modeButton,
          useDemoLocation ? styles.demoModeButton : styles.liveModeButton,
        ]}
        onPress={toggleLocationMode}
      >
        <Text style={styles.modeButtonText}>
          {useDemoLocation ? 'DEMO LOCATION  â–¾' : 'LIVE GPS  â–¾'}
        </Text>
      </TouchableOpacity>

      {/* COLLAPSIBLE MAP LEGEND */}
      <View style={styles.legendContainer}>
        <TouchableOpacity
          style={styles.legendToggle}
          onPress={() => setLegendExpanded((previous) => !previous)}
        >
          <Text style={styles.legendToggleText}>
            {legendExpanded ? 'Hide map guide  âˆ’' : 'Map guide  +'}
          </Text>
        </TouchableOpacity>

        {legendExpanded && (
          <View style={styles.legend}>
            <Text style={styles.legendText}>Blue (bold): Selected navigation route</Text>
            <Text style={styles.legendText}>Grey base: campus path network (path inspector)</Text>
            <Text style={styles.legendText}>Red: Building location</Text>
            <Text style={styles.legendText}>Green: Mapped entrance</Text>
            <Text style={styles.legendText}>Cyan: Field-verified tactile paving</Text>
            <Text style={styles.legendText}>Cyan marker: Nearest tactile paving point</Text>
            <Text style={styles.legendText}>Violet: Atlas walking network (unverified, display-only)</Text>
            <Text style={styles.legendText}>Amber: Atlas building footprints (display-only)</Text>
            <Text style={styles.legendText}>Dashed grey line: campus boundary (optional toggle)</Text>
            <Text style={styles.legendHint}>{TACTILE_SURVEY_INFO}</Text>
            <View style={styles.legendDivider} />
            <Text style={styles.legendHint}>
              Path inspector (optional): rainbow colours show connected
              networks; tap a path to inspect it.
            </Text>
          </View>
        )}
      </View>

      {/* ATLAS BUILDINGS TOGGLE (Stage 2: display-only overlay) */}
      <TouchableOpacity
        style={[
          styles.atlasBuildingsToggle,
          showAtlasBuildings ? styles.atlasBuildingsToggleActive : null,
        ]}
        onPress={() => setShowAtlasBuildings((previous) => !previous)}
      >
        <Text style={styles.atlasBuildingsToggleText}>
          {showAtlasBuildings ? 'Atlas Buildings  â—' : 'Atlas Buildings  â—‹'}
        </Text>
      </TouchableOpacity>

      {/* ATLAS WALKING NETWORK TOGGLE (Stage 1: display-only overlay) */}
      <TouchableOpacity
        style={[
          styles.atlasWalkingToggle,
          showAtlasWalking ? styles.atlasWalkingToggleActive : null,
        ]}
        onPress={() => setShowAtlasWalking((previous) => !previous)}
      >
        <Text style={styles.atlasWalkingToggleText}>
          {showAtlasWalking ? 'Atlas Walking Network  â—' : 'Atlas Walking Network  â—‹'}
        </Text>
      </TouchableOpacity>

      {/* TACTILE PAVING TOGGLE (user-supplied survey draft layer) */}
      <TouchableOpacity
        style={[
          styles.tactileToggle,
          showTactileSurvey ? styles.tactileToggleActive : null,
        ]}
        onPress={() =>
          setShowTactileSurvey((previous) => !previous)
        }
      >
        <Text style={styles.tactileToggleText}>
          {showTactileSurvey ? 'Tactile paving  â—' : 'Tactile paving  â—‹'}
        </Text>
      </TouchableOpacity>

      
      {/* OSM PATH INSPECTOR TOGGLE (Stage 8E-1): optional
          debugging overlay — rainbow component colours with
          tap-to-inspect. Hidden by default. */}
      <TouchableOpacity
        style={[
          styles.pathInspectorToggle,
          showPathInspector ? styles.pathInspectorToggleActive : null,
        ]}
        onPress={() => setShowPathInspector((previous) => !previous)}
        accessibilityRole="button"
        accessibilityLabel="Toggle OSM path inspector overlay"
      >
        <Text style={styles.pathInspectorToggleText}>
          {showPathInspector ? 'Path inspector  ON' : 'Path inspector  OFF'}
        </Text>
      </TouchableOpacity>

      {/* CAMPUS BOUNDARY TOGGLE (Stage 8E-1): optional context. */}
      <TouchableOpacity
        style={[
          styles.boundaryToggle,
          showCampusBoundary ? styles.boundaryToggleActive : null,
        ]}
        onPress={() => setShowCampusBoundary((previous) => !previous)}
        accessibilityRole="button"
        accessibilityLabel="Toggle campus boundary overlay"
      >
        <Text style={styles.boundaryToggleText}>
          {showCampusBoundary ? 'Campus boundary  ON' : 'Campus boundary  OFF'}
        </Text>
      </TouchableOpacity>
{/* FIND NEAREST TACTILE PAVING */}
      <TouchableOpacity
        style={styles.nearestTactileButton}
        onPress={findNearestTactile}
        disabled={loadingNearestTactile}
      >
        {loadingNearestTactile ? (
          <ActivityIndicator color="white" />
        ) : (
          <Text style={styles.nearestTactileButtonText}>
            Find nearest tactile paving
          </Text>
        )}
      </TouchableOpacity>

      {/* CURRENT LOCATION BUTTON */}
      <TouchableOpacity
        style={styles.locationButton}
        onPress={centerOnUser}
        disabled={!activeCoordinates}
      >
        <Text style={styles.locationButtonText}>â—Ž</Text>
      </TouchableOpacity>

      {/* NAVIGATION RECENTER BUTTON (Stage 8G-1): visible only in
          navigation camera mode. Restores the tilted, following
          camera at the user's position after a manual map move. */}
      {navigationCameraMode && (
        <TouchableOpacity
          style={styles.recenterButton}
          onPress={recenterNavigationCamera}
          accessibilityRole="button"
          accessibilityLabel="Recenter navigation camera on my location"
        >
          <Text style={styles.recenterButtonText}>â†</Text>
        </TouchableOpacity>
      )}

      {/* ================================== */}
      {/* SINGLE BOTTOM INFORMATION PANEL */}
      {/* ================================== */}
      {(selectedDestination || selectedPath || nearestTactile) && (
        <View
          style={[
            styles.bottomPanel,
            panelExpanded ? styles.bottomPanelExpanded : styles.bottomPanelCollapsed,
          ]}
        >
          <View style={styles.panelHeader}>
            <TouchableOpacity
              style={styles.panelTitleArea}
              onPress={() => setPanelExpanded((previous) => !previous)}
            >
              <View style={styles.panelHandle} />
              <Text style={styles.panelHeading}>
                {selectedPath
                  ? 'PATH INFORMATION'
                  : selectedDestination
                    ? 'DESTINATION & ROUTE'
                    : 'NEAREST TACTILE PAVING'}
              </Text>
              <Text style={styles.panelSubheading}>
                {panelExpanded ? 'Tap to minimise' : 'Tap to view details'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.panelCloseButton}
              onPress={closeInformationPanel}
            >
              <Text style={styles.panelCloseText}>âœ•</Text>
            </TouchableOpacity>
          </View>

          {panelExpanded && (
            <ScrollView
              style={styles.panelScroll}
              contentContainerStyle={styles.panelContent}
              showsVerticalScrollIndicator
              nestedScrollEnabled
            >
              {/* NEAREST TACTILE PAVING RESULT */}
              {nearestTactile && (
                <View style={styles.tactileResultCard}>
                  <Text style={styles.tactileResultTitle}>
                    NEAREST TACTILE PAVING
                  </Text>
                  <Text style={styles.resultText}>
                    Distance: {Math.round(nearestTactile.distanceMetres)} metres (straight-line)
                  </Text>
                  <Text style={styles.resultText}>
                    Feature: {nearestTactile.path.name ?? 'Tactile paving'} ({nearestTactile.path.id})
                  </Text>
                  <Text style={styles.resultText}>
                    Status: Field-verified tactile paving
                  </Text>
                  <Text style={styles.resultText}>
                    From: {useDemoLocation ? 'UM Demo Location' : 'Live GPS'}
                  </Text>
                  <Text style={styles.resultText}>
                    Nearest point: {nearestTactile.point.latitude.toFixed(6)},{' '}
                    {nearestTactile.point.longitude.toFixed(6)}
                  </Text>

                  {/* Walking route to tactile paving via the unified
                      Atlas engine (reuses the single route state so
                      only one route renders). */}
                  <View style={styles.routeButtonRow}>
                    <TouchableOpacity
                      style={[
                        styles.routeButton,
                        styles.tactileRouteButton,
                      ]}
                      onPress={getRouteToNearestTactile}
                      disabled={loadingTactileRoute || !activeCoordinates}
                    >
                      {loadingTactileRoute ? (
                        <ActivityIndicator color="white" />
                      ) : (
                        <Text style={styles.routeButtonText}>
                          Walking route to tactile paving
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.routeWarning}>
                    Only the mapped cyan sections themselves are verified
                    tactile paving — the walking route follows the general
                    campus network, not a tactile route.
                  </Text>

                  <TouchableOpacity
                    style={styles.tactileClearButton}
                    onPress={clearNearestTactile}
                  >
                    <Text style={styles.tactileClearButtonText}>
                      Clear nearest tactile paving
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* SELECTED DESTINATION */}
              {selectedDestination && (
                <>
                  <Text style={styles.destinationName}>
                    {selectedDestination.name}
                    {selectedDestination.nameIsInferred ? ' ~' : ''}
                  </Text>
                  <Text style={styles.destinationCategory}>
                    {selectedDestination.category}
                  </Text>

                  {selectedDestination.nameIsInferred && (
                    <Text style={styles.entranceWarning}>
                      Name is inferred from campus data, not an official
                      verified label.
                    </Text>
                  )}

                  <View style={styles.entranceInfo}>
                    <Text style={styles.sectionLabel}>NAVIGATION TARGET</Text>

                    {hasUsableEntrance && routeTarget?.kind === 'entrance-node' ? (
                      <Text style={styles.entranceInfoText}>
                        Routing to the mapped building entrance
                      </Text>
                    ) : (
                      <Text style={styles.entranceWarning}>
                        No mapped entrance available for this destination.
                        Navigation targets the approximate centre, so the route
                        may end near â€” not at â€” the exact building.
                      </Text>
                    )}
                  </View>

                  {/* ROUTE ACTIONS */}
                  <View style={styles.routeButtonRow}>
                    <TouchableOpacity
                      style={[styles.routeButton, styles.walkingButton]}
                      onPress={getWalkingRoute}
                      disabled={loadingRoute || !activeCoordinates}
                    >
                      {loadingRoute ? (
                        <ActivityIndicator color="white" />
                      ) : (
                        <Text style={styles.routeButtonText}>Walking Route</Text>
                      )}
                    </TouchableOpacity>
                  </View>

                  {/* DEMO SIMULATION CONTROLS (Stage 8G-2): camera
                      and pipeline testing without walking. Clearly
                      labelled DEMO — synthetic GPS, never real. */}
                  {useDemoLocation && route !== null && navigationActive && (
                    <View style={styles.demoSimCard}>
                      <Text style={styles.demoSimTitle}>
                        ⚠ DEMO SIMULATION — synthetic GPS, not real location
                      </Text>
                      <View style={styles.demoSimRow}>
                        {!simulationActive ? (
                          <TouchableOpacity
                            style={styles.demoSimButton}
                            onPress={startDemoSimulation}
                            accessibilityRole="button"
                            accessibilityLabel="Start demo simulation"
                          >
                            <Text style={styles.demoSimButtonText}>
                              ▶ Start
                            </Text>
                          </TouchableOpacity>
                        ) : simulationRunning ? (
                          <TouchableOpacity
                            style={styles.demoSimButton}
                            onPress={pauseDemoSimulation}
                            accessibilityRole="button"
                            accessibilityLabel="Pause demo simulation"
                          >
                            <Text style={styles.demoSimButtonText}>
                              ⏸ Pause
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity
                            style={styles.demoSimButton}
                            onPress={resumeDemoSimulation}
                            accessibilityRole="button"
                            accessibilityLabel="Resume demo simulation"
                          >
                            <Text style={styles.demoSimButtonText}>
                              ▶ Resume
                            </Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.demoSimButton}
                          onPress={stopDemoSimulation}
                          accessibilityRole="button"
                          accessibilityLabel="Reset demo simulation"
                        >
                          <Text style={styles.demoSimButtonText}>↺ Reset</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.demoSimSpeedButton}
                          onPress={cycleSimulationSpeed}
                          accessibilityRole="button"
                          accessibilityLabel={`Simulated walking speed ${simulationSpeed} metres per second. Tap to change.`}
                        >
                          <Text style={styles.demoSimButtonText}>
                            {simulationSpeed} m/s
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* ROUTE FAILURE EXPLANATION */}
                  {routeError && !route && (
                    <View style={styles.routeInfo}>
                      <Text style={styles.routeWarningTitle}>
                        NO ROUTE FOUND
                      </Text>
                      <Text style={styles.resultText}>{routeError}</Text>
                    </View>
                  )}

                  {/* WALKING ROUTE RESULT */}
                  {route && (
                    <View style={styles.routeInfo}>
                      <Text style={styles.resultTitle}>WALKING ROUTE</Text>
                      <Text style={styles.resultText}>
                        Distance: {formatDistance(route.distanceMetres)}
                      </Text>
                      <Text style={styles.resultText}>
                        Estimated time:{' '}
                        {estimateWalkingMinutes(route.distanceMetres) ?? 'â€”'}{' '}
                        minutes (estimate at ~4.3 km/h, not guaranteed)
                      </Text>
                      <Text style={styles.resultText}>
                        Starting point: {useDemoLocation ? 'UM Demo Location' : 'Live GPS'}
                      </Text>
                      <Text style={styles.resultText}>
                        Destination: {hasUsableEntrance ? 'Mapped entrance' : 'Approximate centre'}
                      </Text>
                      <Text style={styles.routeProvenance}>
                        Route follows the campus network. Accessibility along
                        the route is not verified â€” some segments have unknown
                        accessibility.
                      </Text>
                    </View>
                  )}

                  {/* LIVE NAVIGATION PANEL (Stage 8E / L3) */}
                  {navigationActive && route && instructions.length > 0 && (
                    <View style={styles.liveNavCard}>
                      {/* Arrival notification (once, proximity-based) */}
                      {arrivalNotified && (
                        <View style={styles.arrivalCard}>
                          <Text style={styles.arrivalTitle}>
                            ◉ NEAR YOUR DESTINATION
                          </Text>
                          <Text style={styles.arrivalText}>
                            You appear to have arrived near{' '}
                            {selectedDestination?.name}. Arrival is based on GPS
                            proximity (within 20 m) and may not be the exact
                            building entrance.
                          </Text>
                          <TouchableOpacity
                            style={styles.liveNavStopButton}
                            onPress={stopLiveNavigation}
                            accessibilityRole="button"
                            accessibilityLabel="Stop navigation"
                          >
                            <Text style={styles.liveNavStopButtonText}>
                              ⏹ STOP NAVIGATION
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}

                      {!arrivalNotified && (
                        <>
                          {/* Status row: GPS reliability + progress */}
                          <View style={styles.liveNavStatusRow}>
                            <Text
                              style={styles.liveNavStatusText}
                              accessibilityRole="text"
                              accessibilityLabel={
                                liveProgress?.gpsReliable === false
                                  ? 'Navigation active. GPS accuracy is low. Instruction updates paused.'
                                  : 'Navigation active.'
                              }
                            >
                              {liveProgress?.gpsReliable === false
                                ? '⚠ GPS accuracy low — updates paused'
                                : '● Navigating'}
                            </Text>
                            <Text style={styles.liveNavProgressText}>
                              {liveProgress?.alongRouteMetres != null
                                ? `${Math.min(
                                    100,
                                    Math.round(
                                      (liveProgress.alongRouteMetres /
                                        route.distanceMetres) *
                                        100
                                    )
                                  )}%`
                                : '0%'}
                            </Text>
                          </View>

                          {/* Current instruction */}
                          <Text style={styles.liveNavCurrentLabel}>
                            CURRENT INSTRUCTION
                          </Text>
                          <Text
                            style={styles.liveNavCurrentText}
                            accessibilityRole="text"
                            accessibilityLabel={`Current instruction: ${
                              instructions[
                                Math.min(
                                  liveProgress?.currentInstructionIndex ?? 0,
                                  instructions.length - 1
                                )
                              ]?.text ?? ''
                            }`}
                          >
                            {instructionIcon(
                              instructions[
                                Math.min(
                                  liveProgress?.currentInstructionIndex ?? 0,
                                  instructions.length - 1
                                )
                              ]?.type ?? 'start'
                            )}{' '}
                            {instructions[
                              Math.min(
                                liveProgress?.currentInstructionIndex ?? 0,
                                instructions.length - 1
                              )
                            ]?.text ?? 'Start navigation'}
                          </Text>

                          {/* Distance to next instruction */}
                          {liveProgress?.nextInstructionIndex != null &&
                            liveProgress.nextInstructionIndex !==
                              liveProgress.currentInstructionIndex && (
                              <Text style={styles.liveNavNextDistance}>
                                Next action in{' '}
                                {liveProgress.distanceToNextInstructionMetres ??
                                  '—'}{' '}
                                m
                              </Text>
                            )}

                          {/* Next instruction preview */}
                          {(() => {
                            const nextIdx = Math.min(
                              (liveProgress?.currentInstructionIndex ?? 0) + 1,
                              instructions.length - 1
                            );
                            const next = instructions[nextIdx];
                            if (!next || nextIdx <= (liveProgress?.currentInstructionIndex ?? 0)) {
                              return null;
                            }
                            return (
                              <Text style={styles.liveNavNextPreview}>
                                Then: {next.text}
                              </Text>
                            );
                          })()}

                          {/* Remaining distance + ETA */}
                          <Text style={styles.liveNavRemaining}>
                            Remaining:{' '}
                            {liveProgress?.alongRouteMetres != null
                              ? formatDistance(
                                  Math.max(
                                    0,
                                    route.distanceMetres -
                                      liveProgress.alongRouteMetres
                                  )
                                )
                              : formatDistance(route.distanceMetres)}{' '}
                            · ~
                            {liveProgress?.alongRouteMetres != null
                              ? estimateWalkingMinutes(
                                  Math.max(
                                    0,
                                    route.distanceMetres -
                                      liveProgress.alongRouteMetres
                                  )
                                ) ?? '—'
                              : estimateWalkingMinutes(route.distanceMetres) ??
                                '—'}{' '}
                            min (estimate)
                          </Text>

                          {/* OFF-ROUTE WARNING (Stage 8H): detected
                              via L1's distance-to-route (40 m x 3
                              readings). MANUAL reroute only. */}
                          {offRoute && (
                            <View style={styles.offRouteCard}>
                              <Text style={styles.offRouteTitle}>
                                ⚠ YOU APPEAR TO BE OFF THE ROUTE
                              </Text>
                              <Text style={styles.offRouteText}>
                                You are more than 40 metres from the
                                calculated route. Recalculate a new route from
                                your current position, or return to the
                                highlighted route.
                              </Text>
                              <TouchableOpacity
                                style={styles.offRouteButton}
                                onPress={rerouteFromCurrentPosition}
                                accessibilityRole="button"
                                accessibilityLabel="Recalculate route from current position"
                              >
                                <Text style={styles.offRouteButtonText}>
                                  ↻ RECALCULATE ROUTE
                                </Text>
                              </TouchableOpacity>
                            </View>
                          )}

                          {/* Voice + haptic settings (Stage 8F): two
                              independent, text-labelled controls. */}
                          <View style={styles.liveNavSettingsRow}>
                            <TouchableOpacity
                              style={[
                                styles.liveNavSettingButton,
                                voiceEnabled ? styles.liveNavSettingOn : null,
                              ]}
                              onPress={() => {
                                const next = !voiceEnabled;
                                setVoiceEnabled(next);
                                // Muting stops current speech immediately.
                                if (!next) {
                                  cancelSpeech();
                                }
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={
                                voiceEnabled
                                  ? 'Voice guidance on. Tap to mute.'
                                  : 'Voice guidance muted. Tap to unmute.'
                              }
                            >
                              <Text style={styles.liveNavSettingText}>
                                {voiceEnabled ? '🔊 Voice ON' : '🔇 Voice OFF'}
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[
                                styles.liveNavSettingButton,
                                hapticsEnabled ? styles.liveNavSettingOn : null,
                              ]}
                              onPress={() =>
                                setHapticsEnabled((previous) => !previous)
                              }
                              accessibilityRole="button"
                              accessibilityLabel={
                                hapticsEnabled
                                  ? 'Haptic feedback on. Tap to disable.'
                                  : 'Haptic feedback off. Tap to enable.'
                              }
                            >
                              <Text style={styles.liveNavSettingText}>
                                {hapticsEnabled ? '📳 Haptics ON' : 'Haptics OFF'}
                              </Text>
                            </TouchableOpacity>
                          </View>

                          {/* Stop control — large, clear */}
                          <TouchableOpacity
                            style={styles.liveNavStopButton}
                            onPress={stopLiveNavigation}
                            accessibilityRole="button"
                            accessibilityLabel="Stop navigation"
                          >
                            <Text style={styles.liveNavStopButtonText}>
                              ⏹ STOP NAVIGATION
                            </Text>
                          </TouchableOpacity>
                        </>
                      )}
                    </View>
                  )}

                  {/* NAVIGATION INSTRUCTIONS (static list — shown when
                      live navigation is inactive; includes post-arrival
                      reference) */}
                  {route &&
                    instructions.length > 0 &&
                    !navigationActive && (
                    <View style={styles.instructionsCard}>
                      <Text style={styles.resultTitle}>DIRECTIONS</Text>
                      {instructions.map((instruction, index) => (
                        <View key={index} style={styles.instructionRow}>
                          <Text style={styles.instructionIcon}>
                            {instructionIcon(instruction.type)}
                          </Text>
                          <View style={styles.instructionTextColumn}>
                            <Text style={styles.instructionText}>
                              {instruction.text}
                            </Text>
                            {instruction.distanceToNextMetres > 0 && (
                              <Text style={styles.instructionMeta}>
                                {formatDistance(instruction.distanceToNextMetres)}{' '}
                                to next turn
                              </Text>
                            )}
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </>
              )}

              {/* SELECTED PATH INFORMATION */}
              {selectedPath && (
                <View style={styles.pathInfoCard}>
                  <Text style={styles.pathInfoText}>
                    Access permission: {selectedPath.accessStatus}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Foot access: {selectedPath.foot ?? 'Not specified'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    OSM Way ID: {selectedPath.id}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Connected component: {selectedComponentId ?? 'Unknown'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Classification: {selectedPath.classification}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Wheelchair: {selectedPath.wheelchair ?? 'Unknown'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Path type: {selectedPath.highway ?? 'Unknown'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Ramp: {selectedPath.ramp ?? 'Not specified'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Surface: {selectedPath.surface ?? 'Not specified'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Incline: {selectedPath.incline ?? 'Not specified'}
                  </Text>
                  <Text style={styles.pathInfoText}>
                    Handrail: {selectedPath.handrail ?? 'Not specified'}
                  </Text>
                </View>
              )}

              <View style={styles.panelFooter}>
                <Text style={styles.footerStatus}>
                  {useDemoLocation ? 'Testing from UM Demo Location' : status}
                </Text>
                {activeCoordinates && (
                  <Text style={styles.coordinates}>
                    {activeCoordinates.latitude.toFixed(6)}, {activeCoordinates.longitude.toFixed(6)}
                  </Text>
                )}
                {useDemoLocation && (
                  <Text style={styles.demoNotice}>
                    Simulated coordinates. Not your actual location.
                  </Text>
                )}
              </View>
            </ScrollView>
          )}
        </View>
      )}

      {/* COMPACT GPS STATUS WHEN NO BOTTOM PANEL IS OPEN */}
      {!selectedDestination && !selectedPath && !nearestTactile && (
        <View style={styles.gpsChip}>
          <View
            style={[
              styles.statusDot,
              useDemoLocation ? styles.demoDot : null,
              !activeCoordinates ? styles.inactiveDot : null,
            ]}
          />
          <Text style={styles.gpsChipText}>
            {useDemoLocation
              ? 'UM Demo Location'
              : activeCoordinates
                ? 'GPS connected'
                : status}
          </Text>
        </View>
      )}
    </View>
  );
}

// ==========================================
// NAVIGATION INSTRUCTION ICONS
// ==========================================

function instructionIcon(type: string): string {
  switch (type) {
    case 'start':
      return 'â—';
    case 'turn-left':
      return 'â†°';
    case 'turn-right':
      return 'â†±';
    case 'slight-left':
      return 'â†–';
    case 'slight-right':
      return 'â†—';
    case 'arrive':
      return 'â—‰';
    default:
      return 'â€¢';
  }
}

// ==========================================
// STYLES
// ==========================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#E9EEF5',
  },
  map: {
    flex: 1,
  },

  // HEADER
  header: {
    position: 'absolute',
    top: 42,
    left: 14,
    right: 14,
    backgroundColor: 'white',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    elevation: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: '#153E75',
    letterSpacing: 0.3,
  },
  subtitle: {
    fontSize: 11,
    color: '#667085',
    marginTop: 2,
  },
  headerStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F2F5F9',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  headerStatusText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#344054',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22AA66',
  },
  demoDot: {
    backgroundColor: '#2563EB',
  },
  inactiveDot: {
    backgroundColor: '#D97706',
  },

  // SEARCH
  searchContainer: {
    position: 'absolute',
    top: 112,
    left: 14,
    right: 14,
    // Search-bar unresponsiveness fix: the expanded search panel
    // (up to ~300px tall) was overlapped by later-rendered
    // siblings (mode button, legend, bottom info panel) that
    // intercepted touches over its results list. zIndex lifts the
    // search above those overlays; no layout or state change.
    zIndex: 100,
    elevation: 100,
  },

  // LOCATION MODE
  modeButton: {
    position: 'absolute',
    top: 174,
    left: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  liveModeButton: {
    backgroundColor: '#E8F1FF',
    borderWidth: 1,
    borderColor: '#93B8F5',
  },
  demoModeButton: {
    backgroundColor: '#FFF3D6',
    borderWidth: 1,
    borderColor: '#F0C36D',
  },
  modeButtonText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#153E75',
  },

  // MAP LEGEND
  legendContainer: {
    position: 'absolute',
    top: 174,
    right: 14,
    alignItems: 'flex-end',
  },
  legendToggle: {
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  legendToggleText: {
    color: '#344054',
    fontSize: 10,
    fontWeight: '700',
  },
  legend: {
    width: 175,
    backgroundColor: 'white',
    padding: 11,
    borderRadius: 11,
    marginTop: 7,
    elevation: 5,
  },
  legendText: {
    fontSize: 10,
    color: '#344054',
    marginVertical: 3,
  },
  legendDivider: {
    height: 1,
    backgroundColor: '#E5E7EB',
    marginVertical: 6,
  },
  legendHint: {
    fontSize: 9,
    color: '#667085',
    lineHeight: 13,
  },

  // LOCATION BUTTON
  locationButton: {
    position: 'absolute',
    right: 15,
    bottom: 35,
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'white',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 5,
  },
  locationButtonText: {
    fontSize: 26,
    color: '#153E75',
  },

  // NAVIGATION RECENTER BUTTON (Stage 8G-1)
  recenterButton: {
    position: 'absolute',
    right: 14,
    bottom: 330,
    backgroundColor: '#1976D2',
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  recenterButtonText: {
    fontSize: 22,
    color: 'white',
    fontWeight: '800',
  },

  // BOTTOM PANEL
  bottomPanel: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    backgroundColor: 'white',
    borderRadius: 18,
    elevation: 10,
    overflow: 'hidden',
  },
  bottomPanelExpanded: {
    maxHeight: '52%',
  },
  bottomPanelCollapsed: {
    height: 76,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingTop: 8,
    paddingBottom: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF0F3',
  },
  panelTitleArea: {
    flex: 1,
  },
  panelHandle: {
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#C8CDD5',
    alignSelf: 'center',
    marginBottom: 8,
  },
  panelHeading: {
    color: '#153E75',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  panelSubheading: {
    color: '#98A2B3',
    fontSize: 9,
    marginTop: 2,
  },
  panelCloseButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F2F4F7',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  panelCloseText: {
    fontSize: 15,
    color: '#667085',
  },
  panelScroll: {
    flexGrow: 0,
  },
  panelContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 18,
  },

  // DESTINATION / ENTRANCE
  destinationName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#153E75',
  },
  destinationCategory: {
    fontSize: 11,
    color: '#667085',
    marginTop: 2,
  },
  entranceInfo: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#F0F7F2',
    borderRadius: 10,
  },
  sectionLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#166534',
    marginBottom: 5,
  },
  entranceInfoText: {
    fontSize: 10,
    color: '#344054',
    marginVertical: 2,
  },
  entranceWarning: {
    fontSize: 10,
    color: '#B45309',
    lineHeight: 15,
  },

  // ROUTE BUTTONS
  routeButtonRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  routeButton: {
    flex: 1,
    minHeight: 43,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  walkingButton: {
    backgroundColor: '#153E75',
  },
  routeButtonText: {
    color: 'white',
    fontWeight: '700',
    fontSize: 11,
    textAlign: 'center',
  },

  // ROUTE RESULTS
  routeInfo: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#F1F4F8',
    borderRadius: 9,
  },
  resultTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#153E75',
    marginBottom: 5,
  },
  resultText: {
    fontSize: 10,
    color: '#344054',
    marginVertical: 2,
    lineHeight: 15,
  },
  routeWarning: {
    fontSize: 10,
    color: '#B45309',
    marginTop: 7,
    lineHeight: 15,
  },

  // NAVIGATION RESULT EXTRAS (unified Atlas routing)
  routeWarningTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B42318',
    marginBottom: 5,
  },
  routeProvenance: {
    fontSize: 9,
    color: '#667085',
    marginTop: 6,
    lineHeight: 13,
    fontStyle: 'italic',
  },
  instructionsCard: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#F1F4F8',
    borderRadius: 9,
  },
  instructionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 4,
  },
  instructionIcon: {
    fontSize: 13,
    color: '#153E75',
    width: 24,
    fontWeight: '700',
  },
  instructionTextColumn: {
    flex: 1,
  },
  instructionText: {
    fontSize: 11,
    color: '#1D2939',
    lineHeight: 16,
  },
  instructionMeta: {
    fontSize: 9,
    color: '#667085',
    marginTop: 1,
  },

  // LIVE NAVIGATION PANEL (Stage 8E / L3)
  liveNavCard: {
    marginTop: 10,
    padding: 12,
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  liveNavStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  liveNavStatusText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
    flex: 1,
  },
  liveNavProgressText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  liveNavCurrentLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#1E40AF',
    marginBottom: 3,
    letterSpacing: 0.5,
  },
  liveNavCurrentText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
    lineHeight: 24,
    marginBottom: 4,
  },
  liveNavNextDistance: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1D4ED8',
    marginBottom: 4,
  },
  liveNavNextPreview: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 6,
  },
  liveNavRemaining: {
    fontSize: 11,
    color: '#334155',
    marginBottom: 10,
  },
  liveNavStopButton: {
    backgroundColor: '#B91C1C',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  liveNavStopButtonText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  liveNavSettingsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },

  // OFF-ROUTE WARNING (Stage 8H)
  offRouteCard: {
    marginTop: 8,
    marginBottom: 8,
    padding: 12,
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  offRouteTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B91C1C',
    marginBottom: 5,
  },
  offRouteText: {
    fontSize: 10,
    color: '#7F1D1D',
    lineHeight: 15,
    marginBottom: 8,
  },
  offRouteButton: {
    backgroundColor: '#B91C1C',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  offRouteButtonText: {
    color: 'white',
    fontSize: 12,
    fontWeight: '800',
  },
  liveNavSettingButton: {
    flex: 1,
    marginHorizontal: 4,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingVertical: 10,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  liveNavSettingOn: {
    backgroundColor: '#DBEAFE',
    borderColor: '#2563EB',
  },
  liveNavSettingText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },

  // DEMO SIMULATION CONTROLS (Stage 8G-2)
  demoSimCard: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#FFFBEB',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  // Navigation position marker (Stage 8I): blue circular puck with
  // a white directional arrow (up = direction of travel). Drawn
  // flat on the map; rotated map-space via Marker.rotation.
  navigationMarkerPuck: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1976D2',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  navigationMarkerArrow: {
    width: 0,
    height: 0,
    // White triangle pointing UP (map north at 0° rotation).
    // Drawn from the BOTTOM border: a bottom border trapezoid
    // narrows towards the top, so its point faces up. (A top
    // border narrows downward and points down — the previous
    // bug.) Marker rotation is clockwise: 0°=up, 90°=right,
    // 180°=down, 270°=left.
    borderBottomWidth: 10,
    borderRightWidth: 7,
    borderTopWidth: 0,
    borderLeftWidth: 7,
    borderBottomColor: '#FFFFFF',
    borderRightColor: 'transparent',
    borderTopColor: 'transparent',
    borderLeftColor: 'transparent',
  },
  demoSimTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 8,
    lineHeight: 14,
  },
  demoSimRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  demoSimButton: {
    flex: 1,
    marginHorizontal: 3,
    backgroundColor: '#D97706',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  demoSimSpeedButton: {
    flex: 0.8,
    marginHorizontal: 3,
    backgroundColor: '#B45309',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  demoSimButtonText: {
    color: 'white',
    fontSize: 12,
    fontWeight: '700',
  },
  arrivalCard: {
    padding: 12,
    backgroundColor: '#F0FDF4',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#86EFAC',
    marginTop: 10,
  },
  arrivalTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#166534',
    marginBottom: 5,
  },
  arrivalText: {
    fontSize: 11,
    color: '#14532D',
    lineHeight: 16,
    marginBottom: 10,
  },

  // PATH INFORMATION
  pathInfoCard: {
    padding: 10,
    backgroundColor: '#F7F8FA',
    borderRadius: 9,
  },
  pathInfoText: {
    fontSize: 11,
    color: '#344054',
    marginVertical: 3,
  },

  // PANEL FOOTER / GPS
  panelFooter: {
    marginTop: 12,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: '#EEF0F3',
  },
  footerStatus: {
    fontSize: 10,
    color: '#667085',
    fontWeight: '600',
  },
  coordinates: {
    fontSize: 9,
    color: '#98A2B3',
    marginTop: 4,
  },
  demoNotice: {
    fontSize: 9,
    color: '#2563EB',
    marginTop: 3,
  },
  gpsChip: {
    position: 'absolute',
    left: 14,
    bottom: 35,
    backgroundColor: 'white',
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    elevation: 5,
  },
  gpsChipText: {
    fontSize: 10,
    color: '#344054',
    fontWeight: '700',
  },

  // TACTILE PAVING OVERLAY
  tactileToggle: {
    position: 'absolute',
    right: 14,
    bottom: 90,
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  tactileToggleActive: {
    backgroundColor: '#E0F7FA',
    borderWidth: 1,
    borderColor: '#22D3EE',
  },
  tactileToggleText: {
    color: '#0E7490',
    fontSize: 10,
    fontWeight: '700',
  },

  // OSM PATH INSPECTOR + CAMPUS BOUNDARY toggles (Stage 8E-1)
  pathInspectorToggle: {
    position: 'absolute',
    right: 14,
    bottom: 234,
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  pathInspectorToggleActive: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  pathInspectorToggleText: {
    color: '#B91C1C',
    fontSize: 10,
    fontWeight: '700',
  },
  boundaryToggle: {
    position: 'absolute',
    right: 14,
    bottom: 282,
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  boundaryToggleActive: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#7A8AA0',
  },
  boundaryToggleText: {
    color: '#475569',
    fontSize: 10,
    fontWeight: '700',
  },

  // ATLAS WALKING NETWORK OVERLAY (Stage 1: display only)
  atlasWalkingToggle: {
    position: 'absolute',
    right: 14,
    bottom: 138,
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  atlasWalkingToggleActive: {
    backgroundColor: '#EDE9FE',
    borderWidth: 1,
    borderColor: '#7C3AED',
  },
  atlasWalkingToggleText: {
    color: '#5B21B6',
    fontSize: 10,
    fontWeight: '700',
  },

  // ATLAS BUILDING FOOTPRINTS OVERLAY (Stage 2: display only)
  atlasBuildingsToggle: {
    position: 'absolute',
    right: 14,
    bottom: 186,
    backgroundColor: 'white',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 20,
    elevation: 4,
  },
  atlasBuildingsToggleActive: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#D97706',
  },
  atlasBuildingsToggleText: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '700',
  },

  // FIND NEAREST TACTILE PAVING
  nearestTactileButton: {
    position: 'absolute',
    left: 14,
    bottom: 90,
    backgroundColor: '#0891B2',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 20,
    elevation: 4,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  nearestTactileButtonText: {
    color: 'white',
    fontSize: 10,
    fontWeight: '700',
  },

  // NEAREST TACTILE RESULT
  tactileResultCard: {
    padding: 10,
    backgroundColor: '#ECFEFF',
    borderRadius: 9,
  },
  tactileResultTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#0E7490',
    marginBottom: 5,
  },
  tactileRouteButton: {
    backgroundColor: '#0891B2',
  },
  tactileClearButton: {
    marginTop: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
  },
  tactileClearButtonText: {
    color: '#0369A1',
    fontSize: 10,
    fontWeight: '700',
  },
});
