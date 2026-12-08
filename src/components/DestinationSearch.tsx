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
  NavigationDestination,
  searchDestinations,
} from '../services/navigationService';

type Props = {
  onSelect: (destination: NavigationDestination) => void;
  expanded: boolean;
  onToggle: () => void;
};

export default function DestinationSearch({
  onSelect,
  expanded,
  onToggle,
}: Props) {
  const [search, setSearch] = useState('');

  const searchOutcome = useMemo(() => {
    return searchDestinations(search);
  }, [search]);

  const results =
    searchOutcome.kind === 'ok' ? searchOutcome.results : [];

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
              Buildings & faculties across UM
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
            placeholder="Search buildings or faculties... (e.g. library, FSKTM)"
            placeholderTextColor="#8A94A6"
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            autoCapitalize="none"
          />

          <FlatList
            data={results}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            style={styles.results}
            nestedScrollEnabled
            ListEmptyComponent={
              <Text style={styles.empty}>
                {search.trim().length < 2
                  ? 'Type at least 2 letters to search.'
                  : 'No destinations found.'}
              </Text>
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.item}
                onPress={() => onSelect(item)}
              >
                <View style={styles.itemTextColumn}>
                  <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                    {item.nameIsInferred ? (
                      <Text style={styles.inferredTag}> ~</Text>
                    ) : null}
                  </Text>
                  <Text style={styles.category} numberOfLines={1}>
                    {formatCategory(item.category)}
                    {item.context ? ` · ${item.context}` : ''}
                    {item.entranceNode === undefined
                      ? ' · no mapped entrance'
                      : ''}
                  </Text>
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

function formatCategory(category: string): string {
  switch (category) {
    case 'faculty':
      return 'Faculty';
    case 'college':
      return 'Residential College';
    case 'institute':
      return 'Institute';
    case 'landmark':
      return 'Landmark';
    case 'medical':
      return 'Medical';
    default:
      return category
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
  }
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'white',
    padding: 14,
    borderRadius: 16,
    elevation: 6,
    maxHeight: 300,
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
    color: '#1D2939',
  },

  results: {
    maxHeight: 190,
  },

  item: {
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#EEEEEE',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  itemTextColumn: {
    flex: 1,
    paddingRight: 8,
  },

  name: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1D2939',
  },

  inferredTag: {
    fontSize: 12,
    color: '#B54708',
    fontWeight: '400',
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
