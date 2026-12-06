
export type WheelchairStatus =
  | 'yes'
  | 'no'
  | 'limited'
  | 'unknown';

export type AccessibilityFeatureType =
  | 'entrance'
  | 'elevator'
  | 'toilet'
  | 'ramp'
  | 'footway'
  | 'steps'
  | 'shelter'
  | 'bus_stop';

export type AccessibilityFeature = {
  id: string;
  name: string;
  type: AccessibilityFeatureType;
  latitude: number;
  longitude: number;
  wheelchair: WheelchairStatus;

  // OSM object information
  osmType: 'node' | 'way' | 'relation';
  osmId: number;

  // Additional information from OSM
  covered?: boolean;
  incline?: string;
  surface?: string;
  handrail?: boolean;
  tactilePaving?: boolean;

  // Important: a way/relation centre is not necessarily
  // the actual entrance or path location.
  coordinateType: 'point' | 'centre';
};


export const accessibilityFeatures: AccessibilityFeature[] = [
  {
    id: 'osm-node-10113430621',
    name: 'Main Automatic Entrance',
    type: 'entrance',
    latitude: 3.120283,
    longitude: 101.6544559,
    wheelchair: 'yes',
    osmType: 'node',
    osmId: 10113430621,
    coordinateType: 'point',
  },
  {
    id: 'osm-node-10288582413',
    name: 'Elevator',
    type: 'elevator',
    latitude: 3.1220021,
    longitude: 101.654596,
    wheelchair: 'yes',
    osmType: 'node',
    osmId: 10288582413,
    coordinateType: 'point',
  },
  {
    id: 'osm-node-10302033811',
    name: 'Toilets',
    type: 'toilet',
    latitude: 3.1205338,
    longitude: 101.6542539,
    wheelchair: 'limited',
    osmType: 'node',
    osmId: 10302033811,
    coordinateType: 'point',
  },
  {
    id: 'osm-way-358006167',
    name: 'Faculty of Science Toilets',
    type: 'toilet',
    latitude: 3.1225924,
    longitude: 101.6536386,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 358006167,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1327139855',
    name: 'Accessible Ramp',
    type: 'ramp',
    latitude: 3.1219083,
    longitude: 101.6545784,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 1327139855,
    incline: 'up',
    surface: 'paving_stones',
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1032020091',
    name: 'Covered Footway',
    type: 'footway',
    latitude: 3.1203853,
    longitude: 101.6526692,
    wheelchair: 'yes',
    covered: true,
    osmType: 'way',
    osmId: 1032020091,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1125096894',
    name: 'Inaccessible Footway',
    type: 'footway',
    latitude: 3.1217104,
    longitude: 101.65404,
    wheelchair: 'no',
    osmType: 'way',
    osmId: 1125096894,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1572359082',
    name: 'Staircase',
    type: 'steps',
    latitude: 3.1222017,
    longitude: 101.6541012,
    wheelchair: 'no',
    osmType: 'way',
    osmId: 1572359082,
    handrail: true,
    incline: 'up',
    coordinateType: 'centre',
  },
  {
    id: 'osm-node-10293654313',
    name: 'Faculty of Science Bus Stop',
    type: 'bus_stop',
    latitude: 3.1219596,
    longitude: 101.6535846,
    wheelchair: 'no',
    tactilePaving: false,
    osmType: 'node',
    osmId: 10293654313,
    coordinateType: 'point',
  },
  {
    id: 'osm-node-7975702085',
    name: 'Perpustakaan UM Bus Stop',
    type: 'bus_stop',
    latitude: 3.1212158,
    longitude: 101.6536231,
    wheelchair: 'yes',
    tactilePaving: false,
    osmType: 'node',
    osmId: 7975702085,
    coordinateType: 'point',
  },
  {
    id: 'osm-way-1105114349',
    name: 'Public Transport Shelter 1',
    type: 'shelter',
    latitude: 3.1209276,
    longitude: 101.6536294,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 1105114349,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1105114350',
    name: 'Public Transport Shelter 2',
    type: 'shelter',
    latitude: 3.1210842,
    longitude: 101.6536248,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 1105114350,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1105114351',
    name: 'Public Transport Shelter 3',
    type: 'shelter',
    latitude: 3.1212187,
    longitude: 101.653625,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 1105114351,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1125014757',
    name: 'Anjung Sains Shelter',
    type: 'shelter',
    latitude: 3.1226683,
    longitude: 101.6538989,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 1125014757,
    coordinateType: 'centre',
  },
  {
    id: 'osm-way-1033390778',
    name: 'Accessible Gazebo',
    type: 'shelter',
    latitude: 3.1224633,
    longitude: 101.6545627,
    wheelchair: 'yes',
    osmType: 'way',
    osmId: 1033390778,
    coordinateType: 'centre',
  },
];
