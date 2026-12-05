// ============================================================
// UM ACCESS — Pedestrian path network export (routing backbone)
// ============================================================
// Purpose:
//   Collects the Universiti Malaya pedestrian way network used to
//   build the routing graph in src/services/networkService.ts and
//   the path overlay/tactile-paving visualisation in App.tsx.
//   This file documents how src/data/umPaths.json is produced so
//   the dataset can be regenerated reproducibly.
//
// Bounding box (wider campus expansion, superset of the previous
// central-campus box S 3.1143 / W 101.6434 / N 3.1311 / E 101.6613):
//   South: 3.1070  — main gate / southern campus edge
//   West:  101.6350 — western campus boundary
//   North: 3.1390  — northern campus edge (medical centre approach)
//   East:  101.6750 — sports complex / eastern facilities
//
// Way types collected (pedestrian routing surface only):
//   highway=footway    sidewalks, crossings, links
//   highway=steps      staircases (classified 'stairs' -> routing-blocked)
//   highway=path       unpaved/informal paths
//   highway=pedestrian pedestrian streets/plazas
//
// NO accessibility filtering: ways without wheelchair/tactile/access
// tags are included so their status remains explicitly UNKNOWN.
// All OSM tags are preserved (tactile_paving, crossing, footway,
// wheelchair, surface, ramp, incline, handrail, access, foot, name,
// and any others present on the ways).
//
// Buildings, entrances, bus stops, crossings-as-nodes, elevators and
// toilets are NOT collected here — they will be exported separately
// (POI query) and must not enter the routing graph.
//
// Compatibility: "out geom" returns, for each way, the full tags
// object, the "nodes" id array and the per-node "geometry"
// {lat,lon} array — exactly the shape parsed by
// src/services/pathService.ts (way.nodes / way.geometry / way.tags)
// and required by buildPedestrianNetwork's invariant
// nodeIds.length === coordinates.length.
//
// Run: POST this query to https://overpass-api.de/api/interpreter
//      (data=<query>) and save the JSON response as umPaths.json.
// ============================================================

[out:json][timeout:300];

way["highway"~"^(footway|steps|path|pedestrian)$"](3.1070,101.6350,3.1390,101.6750);

out geom;
