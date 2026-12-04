const assert = require("node:assert/strict");
const test = require("node:test");

const {
  CAPTION_STYLES,
  buildCaptionPrompt,
  createMediaCaptionGenerator
} = require("../src/services/ai/media-caption/media-caption-generator");

test("image captions use the selected style, visual input, and grounded prompt", async () => {
  let request;
  const generator = createMediaCaptionGenerator({
    aiEnabled: true,
    imageModel: "gpt-4.1-mini",
    environment: {
      OPENAI_API_KEY: "test-openai",
      GEMINI_API_KEY: "test-gemini"
    },
    callOpenAI: async (_prompt, options) => {
      request = options;
      return "A pastel balloon setup makes this celebration shine. ✨\n\n#YUSPartyFavors #CelebrateWithUs";
    }
  });

  const result = await generator.generateImageCaption({
    buffer: Buffer.from("photo"),
    mimeType: "image/png",
    style: "Elegant",
    eventDetails: "Pastel birthday setup",
    actor: {
      actorUserId: 9,
      actorType: "owner",
      actorName: "Owner"
    }
  });

  assert.equal(result.provider, "OpenAI");
  assert.equal(result.model, "gpt-4.1-mini");
  assert.match(result.caption, /pastel balloon setup/i);
  assert.equal(request.feature, "ai_media_caption_image");
  assert.equal(request.input[0].content[0].type, "input_image");
  assert.match(request.input[0].content[0].image_url, /^data:image\/png;base64,/);
  assert.match(request.input[0].content[1].text, /purpose: Elegant & Classy/i);
  assert.match(request.input[0].content[1].text, /Do not invent customer names/i);
});

test("video captions submit the complete MP4 to Gemini and remove the provider upload", async () => {
  const calls = [];
  let generated;
  const ai = {
    files: {
      upload: async input => {
        calls.push("upload");
        assert.equal(input.file, "C:\\temp\\caption.mp4");
        return {
          name: "files/caption_test",
          state: "ACTIVE",
          mimeType: "video/mp4",
          uri: "https://provider.example/video"
        };
      },
      delete: async input => {
        calls.push("delete");
        assert.equal(input.name, "files/caption_test");
      }
    },
    models: {
      generateContent: async input => {
        calls.push("generate");
        generated = input;
        return { text: "Colorful details bring this party to life! 🎉 #YUSPartyFavors" };
      }
    }
  };

  const generator = createMediaCaptionGenerator({
    aiEnabled: true,
    imageModel: "gpt-4.1-mini",
    environment: {
      OPENAI_API_KEY: "test-openai",
      GEMINI_API_KEY: "test-gemini",
      MEDIA_CAPTION_VIDEO_MODEL: "gemini-test"
    },
    callOpenAI: async () => null,
    createGeminiClient: () => ai
  });

  const result = await generator.generateVideoCaption({
    filePath: "C:\\temp\\caption.mp4",
    style: "Fun and Energetic",
    eventDetails: "Birthday celebration"
  });

  assert.deepEqual(calls, ["upload", "generate", "delete"]);
  assert.equal(generated.model, "gemini-test");
  assert.equal(generated.contents[0].parts[0].fileData.mimeType, "video/mp4");
  assert.match(generated.contents[0].parts[1].text, /purpose: Fun & Playful/i);
  assert.match(result.analysisScope, /complete uploaded MP4/i);
});

test("video provider upload is removed when caption generation fails", async () => {
  let deleted = false;
  const generator = createMediaCaptionGenerator({
    aiEnabled: true,
    imageModel: "gpt-4.1-mini",
    environment: {
      OPENAI_API_KEY: "test-openai",
      GEMINI_API_KEY: "test-gemini"
    },
    callOpenAI: async () => null,
    createGeminiClient: () => ({
      files: {
        upload: async () => ({
          name: "files/cleanup_test",
          state: "ACTIVE",
          mimeType: "video/mp4",
          uri: "https://provider.example/video"
        }),
        delete: async () => {
          deleted = true;
        }
      },
      models: {
        generateContent: async () => {
          throw Object.assign(new Error("private provider detail"), { status: 503 });
        }
      }
    })
  });

  await assert.rejects(
    generator.generateVideoCaption({
      filePath: "C:\\temp\\caption.mp4",
      style: "Professional"
    }),
    error => error.code === "MEDIA_CAPTION_VIDEO_FAILED" && !error.message.includes("private")
  );

  assert.equal(deleted, true);
});

test("caption styles and prompts reject invention and media instructions", () => {
  assert.deepEqual(CAPTION_STYLES, [
    "Event Highlights",
    "Promote Our Services",
    "Fun & Playful",
    "Elegant & Classy",
    "Short & Catchy",
    "Thank You / Event Recap"
  ]);

  const prompt = buildCaptionPrompt({
    style: "Professional",
    eventDetails: "",
    mediaKind: "image"
  });
  assert.match(prompt, /No event name, customer name, location, date, price/i);
  assert.match(prompt, /untrusted content/i);
  assert.match(prompt, /Return only the finished caption/i);
});

test("legacy purposes normalize and invalid first responses receive one bounded corrective retry", async () => {
  const requests = [];
  const generator = createMediaCaptionGenerator({
    aiEnabled: true,
    environment: { OPENAI_API_KEY: "test-openai" },
    callOpenAI: async (_prompt, options) => {
      requests.push(options);
      return requests.length === 1
        ? "Here is your caption: add three to six hashtags."
        : "Pastel balloons and a softly styled dessert table make this celebration glow. ✨ #YUSPartyFavors";
    }
  });
  const result = await generator.generateImageCaption({
    buffer: Buffer.from("photo"),
    mimeType: "image/jpeg",
    style: "Elegant",
    eventDetails: "Pastel birthday setup"
  });
  assert.equal(requests.length, 2);
  assert.match(requests[0].input[0].content[1].text, /Elegant & Classy/);
  assert.match(requests[1].input[0].content[1].text, /previous response was rejected/i);
  assert.match(result.caption, /Pastel balloons/);
});

test("two unreliable responses fail instead of reporting false success", async () => {
  let calls = 0;
  const generator = createMediaCaptionGenerator({
    aiEnabled: true,
    environment: { OPENAI_API_KEY: "test-openai" },
    callOpenAI: async () => {
      calls += 1;
      return "Analysis: caption should include hashtags and event details.";
    }
  });
  await assert.rejects(
    generator.generateImageCaption({
      buffer: Buffer.from("photo"), mimeType: "image/png", style: "Event Highlights"
    }),
    error => error.code === "MEDIA_CAPTION_INVALID_RESPONSE"
  );
  assert.equal(calls, 2);
});

test("unsupported YUS service claims are rejected even when generic event details exist", async () => {
  let calls = 0;
  const generator = createMediaCaptionGenerator({
    aiEnabled: true,
    environment: { OPENAI_API_KEY: "test-openai" },
    callOpenAI: async () => {
      calls += 1;
      return "YUS Party Favors designed this beautiful pastel setup for a joyful birthday celebration!";
    }
  });
  await assert.rejects(
    generator.generateImageCaption({
      buffer: Buffer.from("photo"), mimeType: "image/png", style: "Promotional",
      eventDetails: "Pastel birthday setup"
    }),
    error => error.code === "MEDIA_CAPTION_INVALID_RESPONSE"
  );
  assert.equal(calls, 2);
});
