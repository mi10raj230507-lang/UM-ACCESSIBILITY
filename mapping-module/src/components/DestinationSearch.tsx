
import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
} from 'react-native';

import {
  Destination,
  destinations,
} from '../data/destinationData';

type Props = {
  onSelect: (destination: Destination) => void;
  expanded: boolean;
  onToggle: () => void;
};

export default function DestinationSearch({
  onSelect,
  expanded,
  onToggle,
}: Props) {
  const [search, setSearch] = useState('');

  const filteredDestinations = useMemo(() => {
    return destinations.filter((item) =>
      item.name.toLowerCase().includes(search.toLowerCase())
    );
  }, [search]);

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={styles.header}
        onPress={onToggle}
        activeOpacity={0.8}
      >
        <View>
          <Text style={styles.heading}>
            {expanded ? 'Where would you like to go?' : 'Search destination'}
          </Text>

          {!expanded && (
            <Text style={styles.subtitle}>
              Find a place around UM
            </Text>
          )}
        </View>

        <Text style={styles.toggleIcon}>
          {expanded ? '⌄' : '⌃'}
        </Text>
      </TouchableOpacity>

      {expanded && (
        <View>
          <TextInput
            style={styles.input}
            placeholder="Search UM destinations..."
            value={search}
            onChangeText={setSearch}
          />

          <FlatList
            data={filteredDestinations}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            style={styles.results}
            nestedScrollEnabled
            ListEmptyComponent={
              <Text style={styles.empty}>
                No destinations found.
              </Text>
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.item}
                onPress={() => onSelect(item)}
              >
                <View>
                  <Text style={styles.name}>{item.name}</Text>
                  <Text style={styles.category}>{item.category}</Text>
                </View>

                <Text style={styles.arrow}>›</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'white',
    padding: 14,
    borderRadius: 16,
    elevation: 6,
    maxHeight: 280,
  },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  heading: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#153E75',
  },

  subtitle: {
    fontSize: 11,
    color: '#777777',
    marginTop: 3,
  },

  toggleIcon: {
    fontSize: 25,
    color: '#153E75',
    paddingHorizontal: 8,
  },

  input: {
    backgroundColor: '#F1F4F8',
    padding: 12,
    borderRadius: 10,
    marginTop: 12,
    marginBottom: 8,
    fontSize: 14,
  },

  results: {
    maxHeight: 170,
  },

  item: {
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#EEEEEE',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  name: {
    fontSize: 14,
    fontWeight: '600',
  },

  category: {
    color: '#777777',
    fontSize: 12,
    marginTop: 3,
  },

  arrow: {
    fontSize: 24,
    color: '#153E75',
  },

  empty: {
    textAlign: 'center',
    color: '#777777',
    padding: 15,
  },
});
