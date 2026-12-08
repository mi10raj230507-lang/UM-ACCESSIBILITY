
export type Destination = {
  id: string;
  name: string;
  category: string;

  // Building centre
  latitude: number;
  longitude: number;

  // OpenStreetMap building information
  osmId: number;

  // OSM-mapped entrance information.
  // Accessibility tags are not independently field-verified.
  entrance?: {
    latitude: number;
    longitude: number;
    osmNodeId: number;
    wheelchair: 'yes' | 'no' | 'unknown';
    access: 'yes' | 'no' | 'private' | 'unknown';
    door?: string;
  };
};

export const destinations: Destination[] = [
  {
    id: '1',
    name: "Dean's Office, Faculty of Science (J01)",
    category: 'Faculty',
    latitude: 3.1222780,
    longitude: 101.6538409,
    osmId: 358006164,
  },
  {
    id: '2',
    name: 'Main Library',
    category: 'Library',
    latitude: 3.1203572,
    longitude: 101.6540619,
    osmId: 263611204,
    entrance: {
      latitude: 3.1202830,
      longitude: 101.6544559,
      osmNodeId: 10113430621,
      wheelchair: 'yes',
      access: 'yes',
      door: 'automatic',
    },
  },
  {
    id: '3',
    name: 'Kantin Fakulti Kejuruteraan (Student Centre candidate)',
    category: 'Facility',
    latitude: 3.1181874,
    longitude: 101.6563690,
    osmId: 1007727375,
  },
];
