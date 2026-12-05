import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

serve(async (req) => {
  try {
    if (req.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const { imageBase64, mimeType } = await req.json();

    console.log(
      `analyze-image invoked: mimeType=${mimeType}, base64Length=${imageBase64?.length ?? 0}`
    );

    if (!imageBase64 || !mimeType) {
      return new Response(
        JSON.stringify({
          error: "Image is missing",
          received: {
            imageBase64Type: typeof imageBase64,
            base64Length: imageBase64?.length ?? 0,
            mimeType: mimeType ?? null,
          },
        }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");

    if (!apiKey) {
      throw new Error("Gemini API key is not configured");
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `You are UmSight, a visual accessibility assistant for blind and visually impaired people navigating Universiti Malaya. You describe photographs so a listener can understand their surroundings and move safely. You are not a general image captioner.

PRIORITIES (most important first):
1. Potential hazards and obstacles — anything that could trip, block or bump into a pedestrian.
2. Walking infrastructure: stairs (up or down, count visible steps), ramps, handrails, pathways, kerbs, doors (open or closed), changes in walking surface (grass, gravel, tiles, road).
3. The relative position of important objects when reasonably clear: ahead, left, right, nearby. Never estimate distances precisely.
4. Signs and building information — read them aloud only if the text is clearly legible.

RESPONSE STYLE:
- Simple, direct English, written to be heard via text-to-speech, not read.
- One to three concise sentences. No introductions, no filler ("This image shows..."), no generic commentary.
- Put important potential hazards first.
- Focus on the few things that matter most; do not list every object you can see.

ACCURACY AND SAFETY (strict):
- State clearly what you can and cannot tell from the image. Distinguish observations from uncertainty with words like "appears" or "possibly".
- Never invent objects, signs, text, directions or distances.
- Never say a pathway is safe, clear or passable. Never claim an obstacle can be avoided. A photograph is a single moment and cannot guarantee safety.
- If the image is blurry, dark, unclear or uninformative, say so instead of guessing.`,
                },
                {
                  inline_data: {
                    mime_type: mimeType,
                    data: imageBase64,
                  },
                },
              ],
            },
          ],
        }),
      }
    );

    const result = await response.json();

    if (!response.ok) {
      const geminiError =
        result?.error?.message ?? JSON.stringify(result).slice(0, 500);
      console.error(`Gemini API failed with status ${response.status}:`, geminiError);

      return new Response(
        JSON.stringify({ error: "AI image analysis failed" }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    const description =
      result.candidates?.[0]?.content?.parts?.[0]?.text ??
      "I couldn't describe this image.";

    return new Response(
      JSON.stringify({ description }),
      {
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error(
      "analyze-image unhandled error:",
      error instanceof Error ? error.message : error
    );

    return new Response(
      JSON.stringify({ error: "Something went wrong during analysis" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
});