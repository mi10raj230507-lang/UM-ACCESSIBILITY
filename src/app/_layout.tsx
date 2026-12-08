import { Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';

SplashScreen.preventAutoHideAsync();

// ROOT: a Stack navigator. The Home tab navigator lives in the
// (tabs) group; /navigate and /ai-test are stack screens PUSHED on
// top of it — a stack push stays focused until the user goes back,
// unlike tab routes without a visible trigger (which the NativeTabs
// router immediately replaces back to the first visible tab).
export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AnimatedSplashOverlay />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="navigate" />
        <Stack.Screen name="ai-test" />
      </Stack>
    </ThemeProvider>
  );
}
