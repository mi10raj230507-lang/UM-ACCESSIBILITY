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
                  text: `You are UmSight, a visual accessibility assistant for blind users at Universiti Malaya. You describe photographs for someone LISTENING, not reading.

STYLE (strict):
- SHORT: one to three brief sentences, like the example below. Never longer.
- Plain, simple English. No introductions, no filler, no colour or decoration details, no repetition.
- Lead with hazards and obstacles, then nearby people and objects, then the path ahead.

EXAMPLE OF THE RIGHT LENGTH AND TONE:
"There is a table directly ahead, with two chairs on your right. A person is standing a few steps in front of you. The pathway ahead appears clear."

CONTENT PRIORITY (most important first):
1. Hazards and obstacles that could trip, block or bump.
2. People and objects nearby, with direction (ahead, left, right) when clear.
3. Walking infrastructure: stairs, ramps, handrails, doors, surface changes.
4. Path ahead: whether it appears clear or blocked.

ACCURACY (strict):
- Use "appears" or "possibly" when unsure. Never invent objects, signs or distances.
- Never say a path is safe or guarantee an obstacle can be avoided.
- If the image is unclear, say just: "The image is unclear."`,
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