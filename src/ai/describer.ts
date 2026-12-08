// describer.ts — scene description via the deployed `analyze-image` Edge Function (Gemini 2.5 Flash)
import { supabase, isSupabaseConfigured, missingSupabaseConfig } from '../lib/supabase';

interface AnalyzeImageResponse {
  description?: unknown;
}

/**
 * Describe a camera image using the UmSight Edge Function (Gemini).
 * Returns the scene description as a string; throws with a safe,
 * non-sensitive message when invocation or parsing fails.
 */
export async function describeScene(
  imageBase64: string,
  mimeType: string = 'image/jpeg'
): Promise<string> {
  if (!imageBase64) {
    throw new Error('No image data provided for scene description.');
  }

  // Friendly configuration error: never crash — the rest of the app
  // (map, navigation, detection) keeps working without descriptions.
  if (!isSupabaseConfigured || supabase === null) {
    throw new Error(
      'Scene description is not configured on this build. ' +
        `Missing: ${missingSupabaseConfig.join(', ')}. ` +
        'Ask the developer to set the Supabase environment variables.'
    );
  }

  const { data, error } = await supabase.functions.invoke('analyze-image', {
    body: { imageBase64, mimeType },
  });

  if (error) {
    // FunctionsHttpError carries the function's error body in `context`;
    // log only its message — never payloads or keys.
    if (error.name === 'FunctionsHttpError') {
      const detail = await error.context
        ?.json?.()
        .then?.((body: { error?: unknown }) => body?.error)
        .catch?.(() => null);
      console.error('analyze-image failed:', detail ?? 'non-2xx response');
      throw new Error('Scene description service returned an error.');
    }
    if (error.name === 'FunctionsFetchError') {
      throw new Error('Could not reach the scene description service.');
    }
    if (error.name === 'FunctionsRelayError') {
      throw new Error('Scene description relay failed.');
    }
    throw new Error('Scene description failed.');
  }

  const description =
    data && typeof (data as AnalyzeImageResponse).description === 'string'
      ? ((data as AnalyzeImageResponse).description as string).trim()
      : '';

  if (description === '') {
    throw new Error('The AI returned no scene description.');
  }

  return description;
}
