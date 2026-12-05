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
  Polyline,
  Region,
} from 'react-native-maps';

import * as Location from 'expo-location';

import DestinationSearch from './src/components/DestinationSearch';

import { Destination } from './src/data/destinationData';

import {
  calculateWalkingRoute,
  WalkingRoute,
} from './src/services/routingService';

import {
  getPathComponentId,
  getComponentColor,
} from './src/services/networkService';

import { campusPaths } from './src/services/pathService';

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
    useState<Destination | null>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [legendExpanded, setLegendExpanded] = useState(false);
  const [panelExpanded, setPanelExpanded] = useState(true);
  const [showTactileSurvey, setShowTactileSurvey] = useState(true);

  // ROUTE STATES
  const [route, setRoute] = useState<WalkingRoute | null>(null);
  const [loadingRoute, setLoadingRoute] = useState(false);

  // NEAREST TACTILE PAVING STATES
  const [nearestTactile, setNearestTactile] =
    useState<NearestTactileResult | null>(null);
  const [loadingNearestTactile, setLoadingNearestTactile] = useState(false);
  // Walking route from the user to the nearest tactile point.
  const [tactileRoute, setTactileRoute] = useState<WalkingRoute | null>(null);
  const [loadingTactileRoute, setLoadingTactileRoute] = useState(false);

  // NAVIGATION TARGET: use mapped entrance when available.
  const navigationTarget = selectedDestination
    ? {
        latitude:
          selectedDestination.entrance?.latitude ??
          selectedDestination.latitude,
        longitude:
          selectedDestination.entrance?.longitude ??
          selectedDestination.longitude,
      }
    : null;

  const hasMappedEntrance = selectedDestination?.entrance !== undefined;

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
            setLocation(newLocation);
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
    setNearestTactile(null);
    setTactileRoute(null);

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

  function selectDestination(destination: Destination) {
    // TASK 4: selecting a destination continues from wherever the
    // user is, including after a nearest-tactile lookup. The tactile
    // marker stays visible; only the route to the tactile point is
    // cleared so the new destination route is unambiguous.
    setSelectedDestination(destination);
    setRoute(null);
    setTactileRoute(null);
    setSelectedPathId(null);
    setSearchExpanded(false);
    setPanelExpanded(true);

    const targetLatitude =
      destination.entrance?.latitude ?? destination.latitude;
    const targetLongitude =
      destination.entrance?.longitude ?? destination.longitude;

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
  // WALKING ROUTE
  // ==========================================

  async function getWalkingRoute() {
    if (!activeCoordinates || !selectedDestination || !navigationTarget) {
      Alert.alert(
        'Missing information',
        'Please wait for your location and select a destination.'
      );
      return;
    }

    try {
      setLoadingRoute(true);
      setRoute(null);
      setTactileRoute(null);

      const origin = {
        latitude: activeCoordinates.latitude,
        longitude: activeCoordinates.longitude,
      };

      const result = await calculateWalkingRoute(origin, navigationTarget);
      setRoute(result);
      setPanelExpanded(true);

      if (result?.coordinates?.length) {
        mapRef.current?.fitToCoordinates(result.coordinates, {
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

      Alert.alert(
        'Walking route failed',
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
    setTactileRoute(null);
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
      setTactileRoute(null);

      // TASK 2.2–2.4: shortest distance to every verified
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

  // TASK 3: uses the existing Valhalla pedestrian routing service.
  // A walking route is only shown when the routing service actually
  // returns one — no fabricated route. Failure shows a clear error.
  async function getRouteToNearestTactile() {
    if (!activeCoordinates || !nearestTactile) {
      Alert.alert(
        'Missing information',
        'Find the nearest tactile paving first, and wait for your location.'
      );
      return;
    }

    try {
      setLoadingTactileRoute(true);
      setTactileRoute(null);

      const origin = {
        latitude: activeCoordinates.latitude,
        longitude: activeCoordinates.longitude,
      };

      const destination = {
        latitude: nearestTactile.point.latitude,
        longitude: nearestTactile.point.longitude,
      };

      const result = await calculateWalkingRoute(origin, destination);
      setTactileRoute(result);
      setPanelExpanded(true);

      if (result?.coordinates?.length) {
        mapRef.current?.fitToCoordinates(
          [origin, ...result.coordinates, destination],
          {
            edgePadding: {
              top: 130,
              right: 45,
              bottom: 300,
              left: 45,
            },
            animated: true,
          }
        );
      }
    } catch (error) {
      console.error('Tactile walking routing error:', error);

      Alert.alert(
        'No walking route available',
        error instanceof Error
          ? error.message
          : 'No walking route was found from your location to the nearest tactile paving. The mapped tactile paths may not connect to the pedestrian network at that point.'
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
    setNearestTactile(null);
    setTactileRoute(null);
    setPanelExpanded(false);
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
        showsUserLocation={permission && !useDemoLocation}
        showsMyLocationButton={false}
        showsCompass
      >
        {/* PEDESTRIAN PATH NETWORK */}
        {campusPaths.map((path) => {
          const componentId = getPathComponentId(path.nodeIds);

          const isSelectedComponent =
            selectedComponentId !== undefined &&
            componentId === selectedComponentId;

          const isDimmed =
            selectedPath !== undefined && !isSelectedComponent;

          return (
            <Polyline
              key={path.id}
              coordinates={path.coordinates}
              strokeColor={
                isDimmed
                  ? '#D1D5DB'
                  : componentId !== undefined
                    ? getComponentColor(componentId)
                    : '#999999'
              }
              strokeWidth={isSelectedComponent ? 7 : 5}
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
        {/* CAMPUS BOUNDARY OUTLINE (OSM relation 4046604; subtle, non-tappable) */}
        {campusBoundaryRings.map((ring, index) => (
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
        {useDemoLocation && (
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

        {/* MAPPED ENTRANCE */}
        {selectedDestination?.entrance && (
          <Marker
            coordinate={{
              latitude: selectedDestination.entrance.latitude,
              longitude: selectedDestination.entrance.longitude,
            }}
            title="Mapped public entrance"
            description={`Wheelchair: ${selectedDestination.entrance.wheelchair}`}
            pinColor="green"
          />
        )}

        {/* WALKING ROUTE TO NEAREST TACTILE PAVING (separate from
            the destination route; distinct colour) */}
        {tactileRoute && (
          <Polyline
            coordinates={tactileRoute.coordinates}
            strokeColor="#0891B2"
            strokeWidth={5}
          />
        )}

        {/* WALKING ROUTE */}
        {route && (
          <Polyline
            coordinates={route.coordinates}
            strokeColor="#1769FF"
            strokeWidth={5}
          />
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
          {useDemoLocation ? 'DEMO LOCATION  ▾' : 'LIVE GPS  ▾'}
        </Text>
      </TouchableOpacity>

      {/* COLLAPSIBLE MAP LEGEND */}
      <View style={styles.legendContainer}>
        <TouchableOpacity
          style={styles.legendToggle}
          onPress={() => setLegendExpanded((previous) => !previous)}
        >
          <Text style={styles.legendToggleText}>
            {legendExpanded ? 'Hide map guide  −' : 'Map guide  +'}
          </Text>
        </TouchableOpacity>

        {legendExpanded && (
          <View style={styles.legend}>
            <Text style={styles.legendText}>Blue: Walking route</Text>
            <Text style={styles.legendText}>Teal: Walking route to nearest tactile paving</Text>
            <Text style={styles.legendText}>Red: Building location</Text>
            <Text style={styles.legendText}>Green: Mapped entrance</Text>
            <Text style={styles.legendText}>Cyan: Field-verified tactile paving</Text>
            <Text style={styles.legendText}>Cyan marker: Nearest tactile paving point</Text>
            <Text style={styles.legendText}>Dashed grey line: campus boundary (OSM)</Text>
            <Text style={styles.legendHint}>{TACTILE_SURVEY_INFO}</Text>
            <View style={styles.legendDivider} />
            <Text style={styles.legendHint}>
              Path colours show connected networks. Tap a path to inspect it.
            </Text>
          </View>
        )}
      </View>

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
          {showTactileSurvey ? 'Tactile paving  ●' : 'Tactile paving  ○'}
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
        <Text style={styles.locationButtonText}>◎</Text>
      </TouchableOpacity>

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
              <Text style={styles.panelCloseText}>✕</Text>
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

                  {/* TASK 3: walking route via the existing pedestrian
                      routing service. Shown only when routing
                      succeeds; failures raise a clear error. */}
                  {!tactileRoute && (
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
                  )}

                  {tactileRoute && (
                    <View style={styles.routeInfo}>
                      <Text style={styles.resultTitle}>
                        WALKING ROUTE TO TACTILE PAVING
                      </Text>
                      <Text style={styles.resultText}>
                        Distance: {tactileRoute.distanceKm.toFixed(2)} km
                      </Text>
                      <Text style={styles.resultText}>
                        Estimated time: {Math.ceil(tactileRoute.durationMinutes)} minutes
                      </Text>
                      <Text style={styles.routeWarning}>
                        The walking route follows the pedestrian network. Only the
                        mapped cyan sections themselves are verified tactile
                        paving — the walking route is not a tactile route.
                        Follow safe crossings and traffic signals on the way.
                      </Text>
                    </View>
                  )}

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
                  </Text>
                  <Text style={styles.destinationCategory}>
                    {selectedDestination.category}
                  </Text>

                  <View style={styles.entranceInfo}>
                    <Text style={styles.sectionLabel}>NAVIGATION TARGET</Text>

                    {hasMappedEntrance && selectedDestination.entrance ? (
                      <>
                        <Text style={styles.entranceInfoText}>
                          Mapped entrance available
                        </Text>
                        <Text style={styles.entranceInfoText}>
                          Wheelchair tag: {selectedDestination.entrance.wheelchair}
                        </Text>
                        <Text style={styles.entranceInfoText}>
                          Access: {selectedDestination.entrance.access}
                        </Text>
                        <Text style={styles.entranceInfoText}>
                          OSM node: {selectedDestination.entrance.osmNodeId}
                        </Text>
                      </>
                    ) : (
                      <Text style={styles.entranceWarning}>
                        No associated entrance is mapped. Navigation targets the
                        approximate building centre, not a verified entrance.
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

                  {/* WALKING ROUTE RESULT */}
                  {route && (
                    <View style={styles.routeInfo}>
                      <Text style={styles.resultTitle}>WALKING ROUTE</Text>
                      <Text style={styles.resultText}>
                        Distance: {route.distanceKm.toFixed(2)} km
                      </Text>
                      <Text style={styles.resultText}>
                        Estimated time: {Math.ceil(route.durationMinutes)} minutes
                      </Text>
                      <Text style={styles.resultText}>
                        Starting point: {useDemoLocation ? 'UM Demo Location' : 'Live GPS'}
                      </Text>
                      <Text style={styles.resultText}>
                        Destination: {hasMappedEntrance ? 'Mapped entrance' : 'Approximate building centre'}
                      </Text>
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
