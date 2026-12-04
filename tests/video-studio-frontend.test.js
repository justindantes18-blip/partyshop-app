const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const html = read("public/admin.html");
const feature = read("public/js/admin/features/ops-video-studio.js");
const css = read("public/css/video-studio.css");
const project = { id: 7, project_name: "Event highlights", purpose: "customer_event", status: "draft", booking_id: null, preview_original_asset_id: 12 };
const original = { id: 12, project_id: 7, original_name: "event.mp4", file_size: 1234, version_number: 1 };
const queued = { id: 31, original_asset_id: 12, status: "queued", current_stage: "queued", progress_percent: 0, attempt_count: 0 };
const completed = { ...queued, status: "probe_completed", current_stage: "probe_completed", progress_percent: 50, attempt_count: 1 };
const finalAsset = { id: 52, version_number: 2, file_size: 456789, duration_seconds: 26.25,
  width: 1916, height: 950, fps: 30, video_codec: "h264", audio_codec: "aac",
  created_at: "2026-09-16T00:00:00.000Z" };

test("reopening an existing proxy-ready project loads config once and never queues AI automatically", async () => {
  for (const configured of [false, true]) {
    const ready = { ...completed, current_stage: "proxy_ready", progress_percent: 75 };
    const run = runtime(undefined, url => json(url.endsWith("/ai-status") ? { gemini_configured: configured } : { jobs: [ready] }));
    await run.context.openVideoStudioProject(7); await tick();
    const markup = run.nodes.get("videoStudioOriginals").innerHTML;
    assert.match(markup, /Analysis Proxy Ready[\s\S]*75%/);
    assert.doesNotMatch(markup, /Start Auto Edit|vs-error|100%/);
    if (!configured) {
      assert.match(markup, /Gemini is not configured on the server\./);
      assert.match(markup, /data-video-action="analyze"[^>]*disabled/s);
      await run.context.startVideoStudioAI(12);
    } else assert.doesNotMatch(markup, /data-video-action="analyze"[^>]*disabled/s);
    await run.context.refreshVideoStudioProject({ silent: true });
    assert.equal(run.aiRequests.filter(row => row.url.endsWith("/ai-status")).length, 1);
    assert.equal(run.aiRequests.filter(row => row.method === "POST").length, 0);
  }
});

test("explicit AI click polls to 85 percent, fetches results once, escapes output and supports AI-only retry", async () => {
  const aiQueued = { ...queued, current_stage: "queued_ai_analysis", progress_percent: 75 };
  const aiReady = { ...completed, current_stage: "ai_analysis_ready", progress_percent: 85 };
  const run = runtime(url => url.includes("processing-jobs/") ? json({ job: aiReady }) : json({ project, original_assets: [original] }),
    url => json(url.endsWith("analyze-with-ai") ? { job: aiQueued } : url.endsWith("ai-analysis")
      ? { ready: true, model: "test", summary: "<script>unsafe</script>", moments: [{ start_seconds: 1, end_seconds: 2, score: 0.9, reason: "<img src=x>" }] }
      : { jobs: [] }));
  run.select(); run.state.geminiConfigured = true;
  run.state.jobs.set("12", { ...completed, current_stage: "proxy_ready", progress_percent: 75 });
  await Promise.all([run.context.startVideoStudioAI(12), run.context.startVideoStudioAI(12)]);
  assert.equal(run.aiRequests.filter(row => row.method === "POST").length, 1);
  assert.equal(run.aiRequests[0].body, "{}");
  await run.poll(); await tick();
  let markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /AI Analysis Ready[\s\S]*85%/);
  assert.match(markup, /&lt;script&gt;unsafe/);
  assert.match(markup, /&lt;img src=x&gt;/);
  assert.match(markup, /<details>/);
  assert.doesNotMatch(markup, /<script>|<img src=x>|100%|Start Auto Edit/);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 3000).length, 0);
  run.context.acceptVideoStudioJob("12", aiReady, run.state.generation); await tick();
  assert.equal(run.aiRequests.filter(row => row.url.endsWith("ai-analysis")).length, 1);
  run.context.acceptVideoStudioJob("12", { ...aiReady, status: "failed", current_stage: "uploading_to_gemini", error_code: "GEMINI_UPLOAD_FAILED" }, run.state.generation);
  markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Try AI Analysis Again/);
  await run.context.startVideoStudioAI(12);
  assert.equal(run.aiRequests.filter(row => row.method === "POST").length, 2);
  assert.equal(run.requests.some(row => row.url.endsWith("start-auto-edit")), false);
});

test("AI progress stages remain below final editing and analysis results clear on navigation", () => {
  const run = runtime();
  for (const [stage, label, progress] of [["queued_ai_analysis", "AI Analysis Queued", 75], ["preparing_ai_analysis", "Preparing AI Analysis", 76],
    ["downloading_ai_proxy", "Downloading Analysis Proxy", 78], ["uploading_to_gemini", "Uploading to Gemini", 80],
    ["waiting_for_gemini", "Preparing Gemini Video", 82], ["analyzing_with_gemini", "Analyzing Video", 84], ["saving_ai_analysis", "Saving AI Analysis", 84]]) {
    const markup = run.context.videoStudioJobMarkup({ ...queued, current_stage: stage, progress_percent: progress });
    assert.match(markup, new RegExp(label)); assert.match(markup, new RegExp(`${progress}%`)); assert.doesNotMatch(markup, /100%/);
  }
  run.state.analyses.set("12", { ready: true });
  run.context.resetVideoStudioState();
  assert.equal(run.state.analyses.size, 0);
  assert.equal(run.state.geminiConfigured, false);
});

test("saved analysis exposes one explicit highlight action and polls render work to final readiness", async () => {
  const aiReady = { ...completed, current_stage: "ai_analysis_ready", progress_percent: 85 };
  const renderQueued = { ...queued, id: 41, current_stage: "queued_highlight_render", progress_percent: 85 };
  const rendering = { ...renderQueued, status: "processing", current_stage: "rendering_highlight", progress_percent: 94, attempt_count: 1 };
  const finalReady = { ...completed, id: 41, current_stage: "edited_video_ready", progress_percent: 100 };
  let polls = 0;
  const run = runtime(url => url.includes("processing-jobs/")
    ? json({ job: ++polls === 1 ? rendering : finalReady })
    : json({ project, original_assets: [original] }), (url, options) => {
    if (url.endsWith("create-highlight")) return json({ job: renderQueued, reused: false }, 202);
    if (url.endsWith("ai-analysis")) return json({ ready: true, model: "test", summary: "Saved plan", moments: [
      { start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Payoff" }
    ] });
    return json({ jobs: [] });
  });
  run.select();
  run.state.jobs.set("12", aiReady);
  run.state.analyses.set("12", { ready: true, model: "test", summary: "Saved plan", moments: [
    { start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Payoff" }
  ] });
  run.context.renderVideoStudioOriginals();
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Create Highlight Video/);
  await Promise.all([run.context.startVideoStudioHighlight(12), run.context.startVideoStudioHighlight(12)]);
  const creates = run.aiRequests.filter(request => request.url.endsWith("create-highlight"));
  assert.equal(creates.length, 1);
  assert.equal(creates[0].body, "{}");
  assert.equal(run.requests.some(request => request.url.endsWith("start-auto-edit")), false);
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Highlight Render Queued[\s\S]*85%/);
  assert.doesNotMatch(run.nodes.get("videoStudioOriginals").innerHTML, /Create Highlight Video|100%/);
  await run.poll();
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Rendering Highlight[\s\S]*94%/);
  await run.poll(); await tick();
  const markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Final Highlight Ready[\s\S]*100%/);
  assert.match(markup, /rendered, validated, and saved privately/);
  assert.doesNotMatch(markup, /Create Highlight Video|Start Auto Edit/);
});

test("one Start Auto Edit click follows the continuous proxy, Gemini, render, and 100% final workflow", async () => {
  const aiQueued = { ...queued, current_stage: "queued_ai_analysis", progress_percent: 75 };
  const renderQueued = { ...queued, current_stage: "queued_highlight_render", progress_percent: 85 };
  const finalReady = { ...completed, current_stage: "edited_video_ready", progress_percent: 100 };
  const stages = [aiQueued, renderQueued, finalReady];
  let polls = 0;
  const run = runtime((url, options) => {
    if (options.method === "POST" && url.endsWith("start-auto-edit")) return json({ job: queued, reused: false }, 202);
    if (url.includes("processing-jobs/")) return json({ job: stages[polls++] });
    return json({ project, original_assets: [original] });
  }, url => url.endsWith("final-highlight")
    ? json({ ready: true, asset: finalAsset, booking: null,
      approval: { available: false, approved: false, customer_media_available: false } })
    : json({ jobs: [] }));
  run.select();
  await run.context.startVideoStudioJob(12);
  await run.poll();
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /AI Analysis Queued[\s\S]*75%/);
  assert.doesNotMatch(run.nodes.get("videoStudioOriginals").innerHTML, /Analyze with AI/);
  await run.poll();
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Highlight Render Queued[\s\S]*85%/);
  assert.doesNotMatch(run.nodes.get("videoStudioOriginals").innerHTML, /Create Highlight Video/);
  await run.poll();
  await tick();
  const markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Final Highlight Ready[\s\S]*100%/);
  assert.match(markup, /Download Highlight[\s\S]*Generate Another Highlight/);
  assert.equal(run.requests.filter(request => request.method === "POST").length, 1);
  assert.equal(run.aiRequests.filter(request => request.method === "POST").length, 0);
});

test("Final Highlight Ready loads safe metadata and a private responsive player plus download without AI or rendering", async () => {
  const finalReady = { ...completed, id: 41, current_stage: "edited_video_ready", progress_percent: 100 };
  const run = runtime(undefined, url => url.endsWith("final-highlight")
    ? json({ ready: true, asset: finalAsset })
    : json({ jobs: [] }));
  run.select();
  run.state.jobs.set("12", finalReady);
  await run.context.loadVideoStudioFinalHighlight("12", run.state.generation);
  const markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Final Highlight/);
  assert.match(markup, /Final Highlight Ready[\s\S]*100%/);
  assert.match(markup, /<video controls preload="metadata" playsinline/);
  assert.match(markup, /data-video-final="true"/);
  assert.match(markup, /projects\/7\/edited-assets\/52\/content/);
  assert.match(markup, /1916 × 950/);
  assert.match(markup, /00:00:26/);
  assert.match(markup, /30 FPS/);
  assert.match(markup, /h264/);
  assert.match(markup, /aac/);
  assert.match(markup, /Version 2/);
  assert.match(markup, /href="\/api\/video-studio\/projects\/7\/edited-assets\/52\/download"[^>]*download/);
  assert.match(markup, /Generate Another Highlight/);
  assert.doesNotMatch(markup, /autoplay|storage_key|Approve Highlight|Add to Customer Media/);
  assert.equal(run.aiRequests.filter(request => request.method === "POST").length, 0);
  assert.equal(run.requests.length, 0);
  assert.match(css, /\.vs-final-player video\s*\{[^}]*object-fit:\s*contain/s);
  assert.match(css, /\.vs-final-layout\s*\{[^}]*grid-template-columns:/s);
  assert.match(css, /@media \(max-width: 1000px\)[\s\S]*\.vs-final-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);

  run.state.finalHighlights.set("12", { ready: true, asset: { ...finalAsset,
    video_codec: "<script>unsafe</script>", audio_codec: "<img src=x>" } });
  run.context.renderVideoStudioOriginals();
  const escaped = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(escaped, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.match(escaped, /&lt;img src=x&gt;/);
  assert.doesNotMatch(escaped, /<script>unsafe<\/script>|<img src=x>/);
});

test("valid Booking metadata enables exact-version approval only after confirmation while unlinked finals stay independent", async () => {
  const finalReady = { ...completed, id: 41, current_stage: "edited_video_ready", progress_percent: 100 };
  const booking = { id: 1129, booking_code: "BK-2026-992", event_type: "Wedding", event_date: "2026-09-18" };
  const approvedResponse = {
    success: true,
    asset: finalAsset,
    booking,
    approval: { available: true, approved: true, customer_media_available: true },
    already_approved: false
  };
  const run = runtime((url, options) => url.endsWith("/edited-assets/52/approve") && options.method === "POST"
    ? json(approvedResponse, 201)
    : json({}), () => json({ jobs: [] }));
  run.select();
  run.state.project = { ...project, booking_id: 1129 };
  run.state.jobs.set("12", finalReady);
  run.state.finalHighlights.set("12", {
    ready: true,
    asset: finalAsset,
    booking,
    approval: { available: true, approved: false, customer_media_available: false }
  });
  run.context.renderVideoStudioOriginals();
  let markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Linked Booking:[\s\S]*BK-2026-992[\s\S]*Wedding[\s\S]*2026-09-18/);
  assert.match(markup, /Generate Another Highlight/);
  assert.match(markup, /data-video-action="approve-highlight"[\s\S]*data-edited-asset-id="52"/);
  assert.equal(run.requests.length, 0, "rendering a ready result must never auto-approve");

  run.context.confirmVideoStudioApproval(12, 52);
  assert.equal(run.requests.length, 0);
  assert.equal(run.confirmations.length, 1);
  assert.match(run.confirmations[0].message, /Version 2/);
  assert.match(run.confirmations[0].message, /exact version/);
  assert.match(run.confirmations[0].message, /Customer Media/);
  await run.confirmations[0].onConfirm();
  assert.equal(run.requests.length, 1);
  assert.equal(run.requests[0].url, "/api/video-studio/projects/7/edited-assets/52/approve");
  assert.equal(run.requests[0].body, "{}");
  markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Version 2 is approved and available/);
  assert.doesNotMatch(markup, /data-video-action="approve-highlight"/);
  assert.match(markup, /Generate Another Highlight/);

  run.state.finalHighlights.set("12", {
    ready: true,
    asset: { ...finalAsset, id: 53, version_number: 3 },
    booking,
    approval: { available: true, approved: false, customer_media_available: false }
  });
  run.context.renderVideoStudioOriginals();
  markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Version 3/);
  assert.match(markup, /Approve Highlight/);
  assert.doesNotMatch(markup, /Version 3 is approved/);

  run.state.project = project;
  run.state.finalHighlights.set("12", {
    ready: true,
    asset: finalAsset,
    booking: null,
    approval: { available: false, approved: false, customer_media_available: false }
  });
  run.context.renderVideoStudioOriginals();
  markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Download Highlight[\s\S]*Generate Another Highlight/);
  assert.doesNotMatch(markup, /Approve Highlight|Customer Media|Linked Booking:/);
});

test("Generate Another Highlight requires confirmation, preserves the old player, and continues automatically through a new render", async () => {
  const finalReady = { ...completed, id: 41, current_stage: "edited_video_ready", progress_percent: 100 };
  const reanalysis = { ...queued, id: 51, current_stage: "queued_ai_reanalysis", progress_percent: 75 };
  const renderQueued = { ...queued, id: 51, current_stage: "queued_highlight_render", progress_percent: 85 };
  const nextFinalReady = { ...completed, id: 51, current_stage: "edited_video_ready", progress_percent: 100 };
  const nextFinalAsset = { ...finalAsset, id: 53, version_number: 3 };
  const run = runtime(undefined, url => {
    if (url.endsWith("generate-another-highlight")) return json({ job: reanalysis, reused: false }, 202);
    if (url.endsWith("final-highlight")) return json({ ready: true, asset: nextFinalAsset,
      booking: null, approval: { available: false, approved: false, customer_media_available: false } });
    if (url.endsWith("ai-analysis")) return json({ ready: true, model: "test", summary: "New selection", moments: [
      { start_seconds: 2, end_seconds: 9, score: 0.95, reason: "New payoff" }
    ] });
    return json({ jobs: [] });
  });
  run.select();
  run.state.geminiConfigured = true;
  run.state.jobs.set("12", finalReady);
  run.state.finalHighlights.set("12", { ready: true, asset: finalAsset });
  run.context.renderVideoStudioOriginals();
  run.context.confirmVideoStudioGenerateAnother(12);
  assert.equal(run.aiRequests.length, 0);
  assert.equal(run.confirmations.length, 1);
  assert.match(run.confirmations[0].message, /new AI highlight selection/);
  assert.match(run.confirmations[0].message, /may use API credits/);
  await run.confirmations[0].onConfirm();
  assert.equal(run.aiRequests.filter(request => request.url.endsWith("generate-another-highlight") && request.method === "POST").length, 1);
  assert.equal(run.state.finalHighlights.get("12").asset.id, 52);
  assert.equal(run.state.jobs.get("12").current_stage, "queued_ai_reanalysis");
  let markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /projects\/7\/edited-assets\/52\/content/);
  assert.match(markup, /edited-assets\/52\/download/);
  assert.match(markup, /current final highlight remains available/);
  assert.doesNotMatch(markup, /Create Highlight Video|data-video-action="generate-another-highlight"/);
  assert.equal(run.aiRequests.filter(request => request.url.endsWith("create-highlight")).length, 0);

  run.context.acceptVideoStudioJob("12", renderQueued, run.state.generation);
  markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /projects\/7\/edited-assets\/52\/content/);
  assert.match(markup, /Highlight Render Queued[\s\S]*85%/);
  assert.doesNotMatch(markup, /Create Highlight Video/);
  assert.equal(run.aiRequests.filter(request => request.url.endsWith("create-highlight")).length, 0);

  run.context.acceptVideoStudioJob("12", nextFinalReady, run.state.generation);
  await tick();
  markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /projects\/7\/edited-assets\/53\/content/);
  assert.match(markup, /Version 3/);
  assert.match(markup, /Generate Another Highlight/);
  assert.doesNotMatch(markup, /Approve Highlight|approved and available/);
});

test("unchanged final identity preserves the player and leaving Video Studio pauses and releases its source", () => {
  const existingVideo = element("existing-final-video");
  existingVideo.dataset.videoKey = "edited-7-52";
  existingVideo.setAttribute("src", "/api/video-studio/projects/7/edited-assets/52/content");
  const replacementVideo = element("replacement-final-video");
  replacementVideo.dataset.videoKey = "edited-7-52";
  replacementVideo.setAttribute("src", "/api/video-studio/projects/7/edited-assets/52/content");
  const existingDetails = { replaceWith(node) { this.replacement = node; } };
  const existingActions = { replaceWith(node) { this.replacement = node; } };
  const replacementDetails = {};
  const replacementActions = {};
  const existing = { className: "old", querySelector(selector) {
    return selector.startsWith("video") ? existingVideo : selector.includes("details") ? existingDetails : existingActions;
  } };
  const replacement = { className: "new", querySelector(selector) {
    return selector.startsWith("video") ? replacementVideo : selector.includes("details") ? replacementDetails : replacementActions;
  } };
  assert.equal(runtime().context.syncVideoStudioFinalSection(existing, replacement), true);
  assert.equal(existing.className, "new");
  assert.equal(existingVideo.pauseCalls, 0);
  assert.equal(existingVideo.loadCalls, 0);
  assert.equal(existingDetails.replacement, replacementDetails);
  assert.equal(existingActions.replacement, replacementActions);

  const run = runtime();
  const mounted = element("mounted-final-video");
  mounted.setAttribute("src", "/api/video-studio/projects/7/edited-assets/52/content");
  run.nodes.get("videoStudioOriginals").querySelectorAll = selector =>
    selector === 'video[data-video-final="true"]' ? [mounted] : [];
  run.context.resetVideoStudioState();
  assert.equal(mounted.pauseCalls, 1);
  assert.equal(mounted.getAttribute("src"), null);
  assert.equal(mounted.loadCalls, 1);
  assert.match(feature, /syncVideoStudioOriginalCard[\s\S]*existingFinal\.dataset\.videoFinalKey === replacementFinal\.dataset\.videoFinalKey/);
});

test("render stages stay below 100 and a failed render offers render-only retry", async () => {
  const run = runtime(undefined, url => json(url.endsWith("create-highlight")
    ? { job: { ...queued, id: 42, current_stage: "queued_highlight_render", progress_percent: 85 } }
    : { jobs: [] }));
  for (const [stage, label, progress] of [["preparing_highlight_render", "Preparing Highlight", 85],
    ["downloading_original_for_render", "Downloading Original", 87], ["rendering_highlight", "Rendering Highlight", 96],
    ["validating_highlight", "Validating Highlight", 97], ["uploading_edited_video", "Uploading Final Video", 98],
    ["registering_edited_video", "Registering Final Video", 99]]) {
    const markup = run.context.videoStudioJobMarkup({ ...queued, status: "processing", current_stage: stage, progress_percent: progress === 99 ? 100 : progress });
    assert.match(markup, new RegExp(label));
    assert.doesNotMatch(markup, /100%|Final Highlight Ready/);
  }
  run.select();
  run.state.analyses.set("12", { ready: true, summary: "Saved", moments: [] });
  run.context.acceptVideoStudioJob("12", { ...completed, status: "failed", current_stage: "uploading_edited_video",
    progress_percent: 98, error_code: "EDITED_UPLOAD_FAILED", error_message: "The private upload failed." }, run.state.generation);
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Try Highlight Render Again/);
  assert.doesNotMatch(run.nodes.get("videoStudioOriginals").innerHTML, /Try AI Analysis Again/);
  await run.context.startVideoStudioHighlight(12);
  assert.equal(run.aiRequests.filter(request => request.url.endsWith("create-highlight")).length, 1);
  assert.equal(run.aiRequests.filter(request => request.url.endsWith("analyze-with-ai")).length, 0);
});

test("Phase 4 stages show internal analysis preparation and stop at 75 percent", () => {
  const run = runtime();
  for (const [stage, label] of [["generating_proxy", "Generating Analysis Proxy"], ["validating_proxy", "Validating Analysis Proxy"],
    ["uploading_proxy", "Uploading Analysis Proxy"], ["proxy_ready", "Analysis Proxy Ready"]]) {
    const markup = run.context.videoStudioJobMarkup({ ...completed, current_stage: stage, progress_percent: 75,
      storage_key: "private-secret-key", status: stage === "proxy_ready" ? "probe_completed" : "processing" });
    assert.match(markup, new RegExp(label));
    assert.doesNotMatch(markup, /private-secret-key|100%|Final Video|Edited Video/);
    if (stage === "proxy_ready") {
      assert.equal((markup.match(/Analysis Proxy Ready/g) || []).length, 1);
      assert.match(markup, /75%/);
      assert.match(markup, /Video is prepared for AI analysis\. AI analysis has not started yet\./);
    }
  }
  assert.doesNotMatch(feature, /Generate Proxy|generativelanguage|GoogleGenAI|GEMINI_API_KEY/i);
});

test("original footage uses a dedicated desktop grid with grouped controls and responsive stacking", () => {
  const run = runtime(); run.select(); run.context.renderVideoStudioOriginals();
  const markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /vs-original-card/);
  assert.match(markup, /vs-original-preview/);
  assert.match(markup, /vs-original-processing[\s\S]*Technical Information[\s\S]*Start Auto Edit/);
  assert.match(css, /#videoStudioOriginals\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);[^}]*max-width: 1200px/s);
  assert.match(css, /\.vs-original-card\s*\{[^}]*grid-template-columns: minmax\(320px, 420px\) minmax\(0, 1fr\)/s);
  assert.match(css, /@media \(max-width: 1000px\)[\s\S]*\.vs-original-card\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*\.vs-metadata\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /\.vs-original-preview \.vs-media-card\s*\{[^}]*max-width: 420px/);
});
const submit = { preventDefault() {} };
const tick = () => new Promise(resolve => setImmediate(resolve));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

function element(id) {
  const listeners = new Map();
  const classes = new Set();
  const attributes = new Map();
  return {
    id, listeners, classes, attributes, value: "", hidden: false, disabled: false, innerHTML: "", textContent: "", dataset: {}, isConnected: true,
    pauseCalls: 0, loadCalls: 0,
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle(name, force) { if (force === false) classes.delete(name); else classes.add(name); },
      contains: name => classes.has(name)
    },
    addEventListener: (name, listener) => listeners.set(name, listener),
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    removeAttribute(name) { attributes.delete(name); },
    pause() { this.pauseCalls += 1; }, load() { this.loadCalls += 1; },
    focus() { this.focused = true; }, reset() {},
    querySelector() { return element("button"); }, querySelectorAll() { return []; }, contains() { return false; }
  };
}

function runtime(handler = () => json({ project, original_assets: [original] }), aiHandler = url => json(url.endsWith("/ai-status") ? { gemini_configured: false } : { jobs: [] })) {
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element(id)]));
  nodes.set("videoStudioJob-12", element("videoStudioJob-12"));
  const aiRequests = [], requests = [], toasts = [], timers = new Map(), xhrs = [], windowListeners = new Map(), documentListeners = new Map(), confirmations = [];
  let timerId = 0;
  class XHR {
    constructor() {
      this.listeners = new Map(); this.progressListeners = new Map(); this.headers = {};
      this.upload = { addEventListener: (name, listener) => this.progressListeners.set(name, listener) };
      xhrs.push(this);
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    send(file) { this.file = file; }
    abort() { this.aborted = true; this.listeners.get("abort")?.(); }
    progress(loaded, total) { this.progressListeners.get("progress")({ lengthComputable: true, loaded, total }); }
    finish(status = 200) { this.status = status; this.listeners.get("load")(); }
  }
  const context = vm.createContext({
    URL, AbortController, DOMException, console, XMLHttpRequest: XHR,
    appState: { currentPage: "video-studio", adminUser: { id: 1, role: "admin" }, data: { logs: [] } },
    loadActivityLogs() {},
    $: selector => nodes.get(selector.replace(/^#/, "")),
    $all: () => [], setText() {},
    document: { visibilityState: "visible", activeElement: null, getElementById: id => nodes.get(id), querySelectorAll: () => [], body: element("body"), addEventListener: (name, fn) => documentListeners.set(name, fn) },
    window: { location: { origin: "https://partyshop.test", pathname: "/admin" }, addEventListener: (name, fn) => windowListeners.set(name, fn) },
    requestAnimationFrame: fn => fn(),
    localStorage: { removeItem() {}, setItem() { throw Error("Unexpected storage write"); } },
    showToast: (...args) => toasts.push(args),
    syncAdminModalScrollLock() {},
    openConfirmModal: options => confirmations.push(options),
    closeConfirmModal() {},
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: id => timers.delete(id),
    fetch: async (url, options) => { if (/\/(ai-status|processing-jobs|ai-analysis|analyze-with-ai|create-highlight|generate-another-highlight|final-highlight)$/.test(url)) { aiRequests.push({ url, ...options }); return aiHandler(url, options); } requests.push({ url, ...options }); return handler(url, options); }
  });
  for (const file of ["core/ops-formatters.js", "core/ops-client.js", "features/ops-session.js", "features/ops-routing.js"]) {
    vm.runInContext(read(`public/js/admin/${file}`), context);
  }
  vm.runInContext(feature, context);
  const state = vm.runInContext("videoStudioState", context);
  return {
    context, state, nodes, requests, aiRequests, toasts, timers, xhrs, windowListeners, documentListeners, confirmations,
    select() { state.project = project; state.projectId = "7"; state.originals = [original]; },
    async poll() {
      const [id, timer] = [...timers.entries()].find(([, candidate]) => candidate.ms === 3000) || [];
      assert.ok(id);
      assert.equal(timer.ms, 3000);
      timers.delete(id);
      await timer.fn(); await tick();
    }
  };
}

test("Video Studio is an external, CSP-compatible console page with exact purposes and routing", () => {
  const nav = html.match(/<section class="sidebar-nav-group" aria-labelledby="sidebar-group-ai-tools">([\s\S]*?)<\/section>/)[1];
  assert.deepEqual([...nav.matchAll(/data-page-target="([^"]+)"/g)].map(match => match[1]), ["ai-workspace", "ai-caption", "video-studio", "ai"]);
  assert.match(html, /class="page-panel page" id="page-video-studio" data-title="AI Video Studio" data-crumb="AI Video Studio"/);
  assert.ok(html.indexOf('src="js/admin/features/ops-video-studio.js"') < html.indexOf('src="js/admin/ops-app.js"'));
  assert.match(html, /css\/video-studio\.css/);
  assert.doesNotMatch(html, /Refresh Projects|Refresh Project|data-video-action="refresh(?:-project)?"/);
  assert.doesNotMatch(feature, /case "refresh"|case "refresh-project"|Select Refresh Projects|Select Refresh Project|Refresh Project before/);
  assert.doesNotMatch(html + feature, /\son\w+\s*=|<script(?![^>]*\bsrc=)|\sstyle\s*=/i);
  const purposes = html.match(/<select id="videoStudioPurpose"[\s\S]*?<\/select>/)[0];
  assert.deepEqual([...purposes.matchAll(/value="([^"]+)"/g)].map(match => match[1]), ["customer_event", "advertisement", "other"]);
  assert.deepEqual(Object.keys(vm.runInContext("VIDEO_STUDIO_PURPOSES", runtime().context)), ["customer_event", "advertisement", "other"]);
  assert.match(read("public/js/admin/ops-app.js"), /"video-studio": renderVideoStudioPage/);
  assert.doesNotMatch(feature, /storage_key|localStorage|sessionStorage|customerMediaState|edited_asset_id/);
});

test("endpoint helpers encode every project and job ID", () => {
  const api = vm.runInContext("API", runtime().context);
  const id = "7/../?&";
  for (const name of ["videoStudioProject", "videoStudioOriginalUploadUrl", "videoStudioOriginalConfirm", "videoStudioStartAutoEdit"]) {
    assert.ok(api[name](id).includes(`/projects/${encodeURIComponent(id)}`));
  }
  assert.equal(api.videoStudioProcessingJob(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/processing-jobs/${encodeURIComponent(id)}`);
  assert.equal(api.videoStudioOriginalContent(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(id)}/content`);
  assert.equal(api.videoStudioCreateHighlight(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(id)}/create-highlight`);
  assert.equal(api.videoStudioGenerateAnotherHighlight(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(id)}/generate-another-highlight`);
  assert.equal(api.videoStudioFinalHighlight(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(id)}/final-highlight`);
  assert.equal(api.videoStudioEditedContent(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/edited-assets/${encodeURIComponent(id)}/content`);
  assert.equal(api.videoStudioEditedDownload(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/edited-assets/${encodeURIComponent(id)}/download`);
  assert.equal(api.videoStudioApproveHighlight(id, id), `/api/video-studio/projects/${encodeURIComponent(id)}/edited-assets/${encodeURIComponent(id)}/approve`);
});

test("MP4 and MOV accept up to the backend's 5 GB boundary and reject bad size/type/extension", () => {
  const { context } = runtime();
  const max = vm.runInContext("VIDEO_STUDIO_MAX_BYTES", context);
  assert.equal(max, 5 * 1024 ** 3);
  for (const [name, type] of [["EVENT.MP4", "video/mp4"], ["event.mov", "video/quicktime"]]) {
    assert.equal(context.validateVideoStudioFile({ name, type, size: max }), "");
  }
  for (const file of [null, { name: "x.mp4", type: "video/mp4", size: 0 },
    { name: "x.mp4", type: "video/mp4", size: max + 1 }, { name: "x.mp4", type: "video/mp4", size: NaN },
    { name: "x.jpg", type: "image/jpeg", size: 1 }, { name: "x.mp4", type: "video/quicktime", size: 1 },
    { name: "x.mov", type: "video/mp4", size: 1 }, { name: "x.mp4", type: "", size: 1 }]) {
    assert.ok(context.validateVideoStudioFile(file));
  }
});

test("project creation sends only approved fields, refreshes the directory and opens the result", async () => {
  const run = runtime((url, options) => url.endsWith("/7") ? json({ project, original_assets: [] }) :
    options.method === "POST" ? json({ project }, 201) : json({ projects: [project] }));
  run.nodes.get("videoStudioName").value = "  Event highlights  ";
  run.nodes.get("videoStudioPurpose").value = "customer_event";
  await run.context.createVideoStudioProject(submit);
  assert.deepEqual(JSON.parse(run.requests[0].body), { project_name: "Event highlights", purpose: "customer_event", booking_id: null });
  assert.equal(run.requests.length, 3);
  assert.equal(run.state.projectId, "7");
  assert.equal(run.state.creating, false);
  assert.equal(run.nodes.get("videoStudioDirectory").hidden, true);
  assert.equal(run.toasts[0][1], "success");
});

test("invalid project inputs and rejected file selections never send API requests", async () => {
  const run = runtime();
  run.nodes.get("videoStudioName").value = "Test";
  run.nodes.get("videoStudioPurpose").value = "other";
  run.nodes.get("videoStudioBooking").value = "1.5";
  await run.context.createVideoStudioProject(submit);
  run.select();
  run.context.selectVideoStudioFile([{ name: "empty.mp4", type: "video/mp4", size: 0 }]);
  await run.context.uploadVideoStudioOriginal(submit);
  assert.equal(run.requests.length, 0);
  assert.equal(run.state.file, null);
  assert.equal(run.nodes.get("videoStudioUpload").disabled, true);
});

test("original uploads PUT raw bytes directly with signed headers, real progress and token-only confirmation", async () => {
  const permission = { uploadUrl: "https://bucket.s3.us-west-004.backblazeb2.com/private?signature=test", method: "PUT", headers: { "Content-Type": "video/mp4", "x-test": "signed" }, confirmationToken: "token" };
  const run = runtime(url => url.endsWith("upload-url") ? json(permission) : url.endsWith("confirm-upload") ? json({ asset: original }, 201) : json({ project, original_assets: [original] }));
  run.select();
  const file = { name: "event.mp4", type: "video/mp4", size: 1234 };
  run.context.selectVideoStudioFile([file]);
  const upload = run.context.uploadVideoStudioOriginal(submit);
  await tick();
  assert.deepEqual(JSON.parse(run.requests[0].body), { fileName: file.name, contentType: file.type, fileSize: file.size });
  const xhr = run.xhrs[0];
  assert.equal(xhr.method, "PUT"); assert.equal(xhr.url, permission.uploadUrl);
  assert.equal(xhr.withCredentials, false); assert.equal(xhr.file, file);
  assert.deepEqual(xhr.headers, permission.headers);
  xhr.progress(617, 1234);
  assert.equal(run.nodes.get("videoStudioUploadProgress").value, 50);
  assert.equal(run.requests.length, 1);
  xhr.finish(200); await upload;
  assert.deepEqual(JSON.parse(run.requests[1].body), { confirmationToken: "token" });
  assert.ok(run.requests.every(request => request.url.startsWith("/api/video-studio/") && request.credentials === "same-origin"));
  assert.equal(run.state.file, null); assert.equal(run.state.uploadProgress, 0);
  assert.equal(run.state.originals.length, 1); assert.equal(run.state.uploading, false);
  assert.equal(run.state.xhr, null);
  // A second original can be selected independently after completion.
  run.context.selectVideoStudioFile([{ ...file, name: "second.mp4" }]);
  assert.equal(run.state.file.name, "second.mp4");
});

test("B2 failure does not confirm or expose raw B2 responses", async () => {
  const run = runtime(() => json({ uploadUrl: "https://b2.test/signed", method: "PUT", headers: {}, confirmationToken: "secret" }));
  run.select(); run.context.selectVideoStudioFile([{ name: "x.mp4", type: "video/mp4", size: 1 }]);
  const pending = run.context.uploadVideoStudioOriginal(submit); await tick();
  run.xhrs[0].responseText = "private-storage-path and stack";
  run.xhrs[0].finish(403); await pending;
  assert.equal(run.requests.length, 1);
  assert.match(run.state.error, /Direct B2 upload failed/);
  assert.doesNotMatch(run.state.error, /private-storage-path|stack|secret/);
  assert.equal(run.state.file, null); assert.equal(run.state.uploading, false);
});

for (const [label, status, reused] of [["new", 202, false], ["reused", 200, true]]) {
  test(`${label} jobs send original_asset_id, disable duplicate starts and poll until technical completion`, async () => {
    let polls = 0;
    const run = runtime((url, options) => options.method === "POST" ? json({ job: queued, reused }, status) :
      url.includes("processing-jobs") ? json({ job: ++polls === 1 ? { ...queued, status: "processing", current_stage: "probing", progress_percent: 35 } : completed }) :
        json({ project, original_assets: [{ ...original, duration_seconds: 23.8, width: 1920, height: 1080, fps: 29.97, video_codec: "h264", audio_codec: "aac" }] }));
    run.select();
    const starting = run.context.startVideoStudioJob(12);
    await run.context.startVideoStudioJob(12); await starting;
    assert.deepEqual(JSON.parse(run.requests[0].body), { original_asset_id: 12 });
    assert.equal(run.requests.length, 1); assert.equal(run.timers.size, 1);
    assert.equal(run.toasts[0][1], "success");
    assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Waiting for processing worker/);
    await run.poll(); assert.equal(run.timers.size, 1);
    await run.poll(); assert.equal([...run.timers.values()].filter(timer => timer.ms === 3000).length, 0);
    assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 1);
    const markup = run.nodes.get("videoStudioOriginals").innerHTML;
    assert.match(markup, /Technical Analysis Complete/);
    assert.match(markup, /50% of full AI Video Studio pipeline\. Editing has not started yet\./);
    assert.match(markup, /00:00:23/);
    assert.match(markup, /1920 × 1080/);
    assert.match(markup, /29\.97 FPS/);
    assert.match(markup, /h264/);
    assert.match(markup, /aac/);
    assert.equal(run.requests.filter(request => request.url.endsWith("/7")).length, 1);
    run.context.acceptVideoStudioJob("12", completed, run.state.generation);
    assert.equal(run.requests.filter(request => request.url.endsWith("/7")).length, 1);
  });
}

test("failed jobs stop polling and Try Again starts the existing endpoint", async () => {
  const run = runtime((url, options) => options.method === "POST" ? json({ job: queued }, 202) : json({ job: { ...queued, status: "failed", error_code: "PROBE_FAILED", error_message: "Unable to analyze this video." } }));
  run.select(); await run.context.startVideoStudioJob(12); await run.poll();
  assert.equal(run.timers.size, 0);
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Processing Failed/);
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Try Again/);
  await run.context.startVideoStudioJob(12);
  assert.equal(run.requests.filter(request => request.method === "POST").length, 2);
  assert.equal(run.timers.size, 1);
});

test("proxy-ready polling stops automatically, refreshes metadata once and retains original preview", async () => {
  const ready = { ...completed, current_stage: "proxy_ready", progress_percent: 75 };
  const run = runtime((url, options) => options.method === "POST" ? json({ job: queued }, 202) :
    url.includes("processing-jobs") ? json({ job: ready }) : json({ project, original_assets: [original] }));
  run.select();
  await run.context.startVideoStudioJob(12);
  await run.poll();
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 3000).length, 0);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 1);
  const markup = run.nodes.get("videoStudioOriginals").innerHTML;
  assert.match(markup, /Analysis Proxy Ready/);
  assert.match(markup, /75%/);
  assert.match(markup, /AI analysis has not started yet/);
  assert.match(markup, /<video/);
  assert.doesNotMatch(markup, /Start Auto Edit/);
  assert.match(markup, /Analyze with AI/);
  assert.equal(run.requests.filter(request => request.url.endsWith("/7")).length, 1);
});

test("metadata and names escape HTML and leave unanalyzed or silent-audio placeholders", () => {
  const run = runtime(); run.select();
  const markup = run.context.videoStudioMetadata({ ...original, video_codec: '<img src=x onerror="bad">', audio_codec: "<script>" });
  assert.doesNotMatch(markup, /<img|<script>|NaN|undefined/);
  assert.match(markup, /&lt;img/);
  assert.equal((run.context.videoStudioMetadata(original).match(/Not analyzed/g) || []).length, 5);
  assert.match(run.context.videoStudioMetadata({ ...original, duration_seconds: 0, video_codec: "h264", audio_codec: null }), /No audio/);
  run.state.originals = [{ ...original, original_name: '<img src="x">', storage_key: "DO_NOT_RENDER", edited_asset_id: 999 }];
  run.context.renderVideoStudioOriginals();
  assert.doesNotMatch(run.nodes.get("videoStudioOriginals").innerHTML, /<img|DO_NOT_RENDER|999/);
});

test("leaving Video Studio through normal routing aborts uploads and ignores late authorization", async () => {
  let resolveAuthorization;
  const run = runtime(() => new Promise(resolve => { resolveAuthorization = resolve; }));
  run.select(); run.context.selectVideoStudioFile([{ name: "x.mp4", type: "video/mp4", size: 1 }]);
  const pending = run.context.uploadVideoStudioOriginal(submit); await tick();
  run.context.showPage("activity");
  resolveAuthorization(json({ uploadUrl: "https://b2.test/private", method: "PUT", confirmationToken: "token" }));
  await pending;
  assert.equal(run.context.appState.currentPage, "activity");
  assert.equal(run.state.file, null); assert.equal(run.xhrs.length, 0);
  assert.equal(run.requests[0].signal.aborted, true);
});

test("project changes ignore stale status responses and keep the new project selected", async () => {
  let resolvePoll;
  const run = runtime((url, options) => options.method === "POST" ? json({ job: queued }, 202) : url.includes("processing-jobs") ?
    new Promise(resolve => { resolvePoll = resolve; }) : json({ project: { ...project, id: 8 }, original_assets: [] }));
  run.select(); await run.context.startVideoStudioJob(12);
  const poll = run.poll(); await tick();
  await run.context.openVideoStudioProject(8);
  resolvePoll(json({ job: completed })); await poll;
  assert.equal(run.state.projectId, "8"); assert.equal(run.state.jobs.size, 0);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 3000).length, 0);
  assert.equal(run.requests.filter(request => request.url.endsWith("/7")).length, 0);
});

test("session expiry uses existing session handling and clears timers and upload state", async () => {
  const run = runtime((url, options) => options.method === "POST" ? json({ job: queued }, 202) : json({ message: "Unauthorized" }, 401));
  run.select(); await run.context.startVideoStudioJob(12); await run.poll();
  assert.equal(run.context.appState.adminUser, null);
  assert.equal(run.timers.size, 0); assert.equal(run.state.jobs.size, 0); assert.equal(run.state.projectId, null);
});

test("pagehide and explicit session cleanup abort an active direct PUT", async () => {
  const run = runtime(() => json({ uploadUrl: "https://b2.test/private", method: "PUT", headers: {}, confirmationToken: "token" }));
  run.context.setupVideoStudio();
  run.select(); run.context.selectVideoStudioFile([{ name: "x.mp4", type: "video/mp4", size: 1 }]);
  const pending = run.context.uploadVideoStudioOriginal(submit); await tick();
  run.windowListeners.get("pagehide")(); await pending;
  assert.equal(run.xhrs[0].aborted, true); assert.equal(run.state.file, null);
  assert.equal(run.requests.length, 1); assert.equal(run.toasts.length, 0);
  run.context.clearAdminSession(); assert.equal(run.context.appState.adminUser, null);
});

test("transient polling failures retry conservatively while 403 and 404 stop", async () => {
  for (const status of [500, 403, 404]) {
    const run = runtime((url, options) => options.method === "POST" ? json({ job: queued }, 202) : json({ message: "private raw exception" }, status));
    run.select(); await run.context.startVideoStudioJob(12); await run.poll();
    assert.equal(run.timers.size, status === 500 ? 1 : 0);
    assert.doesNotMatch(run.nodes.get("videoStudioJob-12").innerHTML, /private raw exception/);
  }
});

test("a slow poll has no overlapping loop and resetting invalidates its completion", async () => {
  let resolvePoll;
  const run = runtime((url, options) => options.method === "POST" ? json({ job: queued }, 202) :
    new Promise(resolve => { resolvePoll = resolve; }));
  run.select(); await run.context.startVideoStudioJob(12);
  const pending = run.poll(); await tick();
  assert.equal(run.timers.size, 0);
  assert.equal(run.state.polling.size, 1);
  await run.context.startVideoStudioJob(12);
  assert.equal(run.requests.length, 2);
  run.context.resetVideoStudioState();
  resolvePoll(json({ job: queued })); await pending;
  assert.equal(run.timers.size, 0);
  assert.equal(run.state.polling.size, 0);
  assert.equal(run.state.jobs.size, 0);
});

test("console roles can enter through the existing page loader and navigate to Customer Media", async () => {
  for (const role of ["admin", "staff", "owner"]) {
    const run = runtime(() => json({ projects: [project] }));
    run.context.appState.adminUser.role = role;
    run.context.appState.currentPage = "dashboard";
    run.context.showPage("video-studio"); await tick();
    assert.equal(run.requests[0].url, "/api/video-studio/projects");
    assert.match(run.nodes.get("videoStudioProjects").innerHTML, /Event highlights/);
    let loadedMedia = 0;
    run.context.canManageCustomerMedia = () => true;
    run.context.loadCustomerMediaPage = () => { loadedMedia += 1; };
    run.context.showPage("customer-media");
    assert.equal(loadedMedia, 1);
    assert.equal(run.context.appState.currentPage, "customer-media");
    assert.equal(run.state.projects.length, 0);
  }
});

test("directory and detail auto-refresh use one conservative silent timer", async () => {
  let directoryLoads = 0;
  const run = runtime(url => url.endsWith("/7")
    ? json({ project, original_assets: [original] })
    : json({ projects: [{ ...project, updated_at: String(++directoryLoads) }] }));
  await run.context.loadVideoStudioPage();
  assert.equal(run.requests.length, 1);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 1);
  run.nodes.get("videoStudioName").value = "Typing remains";
  run.context.selectVideoStudioFile = run.context.selectVideoStudioFile;
  const file = { name: "event.mp4", type: "video/mp4", size: 12 };
  run.state.file = file;
  const [timerId, timer] = [...run.timers.entries()].find(([, candidate]) => candidate.ms === 10000);
  run.timers.delete(timerId);
  await timer.fn(); await tick();
  assert.equal(run.requests.length, 2);
  assert.equal(run.nodes.get("videoStudioName").value, "Typing remains");
  assert.equal(run.state.file, file);
  assert.equal([...run.timers.values()].filter(item => item.ms === 10000).length, 1);
  await run.context.openVideoStudioProject(7);
  assert.equal([...run.timers.values()].filter(item => item.ms === 10000).length, 1);
  const [detailId, detailTimer] = [...run.timers.entries()].find(([, candidate]) => candidate.ms === 10000);
  run.timers.delete(detailId);
  await detailTimer.fn(); await tick();
  assert.equal(run.requests.filter(request => request.url.endsWith("/7")).length, 2);
  assert.equal([...run.timers.values()].filter(item => item.ms === 10000).length, 1);
});

test("automatic refresh pauses while hidden, resumes visibly, and leaves job polling independent", async () => {
  const run = runtime((url, options) => options.method === "POST"
    ? json({ job: queued }, 202)
    : url.includes("processing-jobs") ? json({ job: queued }) : json({ projects: [project] }));
  run.context.setupVideoStudio();
  await run.context.loadVideoStudioPage();
  run.select();
  await run.context.startVideoStudioJob(12);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 3000).length, 1);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 1);
  run.context.document.visibilityState = "hidden";
  run.documentListeners.get("visibilitychange")();
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 0);
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 3000).length, 1);
  run.context.document.visibilityState = "visible";
  run.documentListeners.get("visibilitychange")();
  await tick();
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 1);
  run.context.showPage("activity");
  assert.equal(run.timers.size, 0);
});

test("repeated automatic refresh failures stay inline and do not spam toasts or clear upload state", async () => {
  const run = runtime(async () => { throw new TypeError("network unavailable"); });
  const file = { name: "event.mp4", type: "video/mp4", size: 12 };
  run.state.file = file;
  await run.context.loadVideoStudioPage();
  assert.equal(run.toasts.length, 1);
  for (let attempt = 0; attempt < 2; attempt++) {
    const [id, timer] = [...run.timers.entries()].find(([, candidate]) => candidate.ms === 10000);
    run.timers.delete(id);
    await timer.fn(); await tick();
  }
  assert.equal(run.toasts.length, 1);
  assert.equal(run.state.file, file);
  assert.match(run.state.error, /Retrying automatically/);
  assert.doesNotMatch(run.state.error, /Select Refresh/);
});

test("project and original cards render private original videos or a no-footage placeholder", () => {
  const run = runtime();
  run.state.projects = [{ ...project, preview_original_asset_id: null }];
  run.context.renderVideoStudioPage();
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /No original footage yet/);
  assert.doesNotMatch(run.nodes.get("videoStudioProjects").innerHTML, /Thumbnail pending/);
  run.state.projects = [{ ...project, preview_original_asset_id: 12 }];
  run.context.renderVideoStudioPage();
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /projects\/7\/originals\/12\/content/);
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /<video controls preload="metadata" playsinline/);
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /class="vs-media-card"/);
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /data-video-action="view"/);
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, />View\s*</);
  assert.doesNotMatch(run.nodes.get("videoStudioProjects").innerHTML, /autoplay/);
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /class="btn-primary"[^>]*data-video-action="open"/);
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /class="btn-ghost vs-delete-secondary"[^>]*data-video-action="delete"/);
  run.select();
  run.state.originals = [{ ...original, project_id: 7 }];
  run.context.renderVideoStudioOriginals();
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /projects\/7\/originals\/12\/content/);
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Technical Information/);
  assert.match(run.nodes.get("videoStudioOriginals").innerHTML, /Start Auto Edit/);
  assert.doesNotMatch(run.nodes.get("videoStudioOriginals").innerHTML, /storage_key/);
  assert.match(css, /grid-template-columns:\s*repeat\(auto-fill,[^;]*400px/);
  assert.match(css, /\.vs-grid > \.vs-card\s*\{[^}]*max-width:\s*400px/s);
  assert.match(css, /\.vs-video video\s*\{[^}]*object-fit:\s*contain/s);
  assert.doesNotMatch(css, /\.vs-grid > \.vs-card\s*\{[^}]*max-width:\s*(?:none|100%)/s);
  assert.match(feature, /replaceVideoStudioMarkup/);
  assert.match(feature, /replacement\.replaceWith\(existing\)/);
  assert.match(feature, /function syncVideoStudioCard/);
  assert.match(feature, /existingVideo\.dataset\.videoKey !== replacementVideo\.dataset\.videoKey/);
  assert.match(feature, /while \(existingFrame\.nextSibling\) existing\.removeChild/);
  assert.doesNotMatch(feature, /existingFrame\.remove\(|existingFrame\.replaceWith/);
});

test("View opens the authenticated original in an accessible larger viewer and close releases playback", () => {
  const run = runtime();
  run.context.setupVideoStudio();
  run.state.projects = [project];
  const trigger = element("view-trigger");
  run.context.openVideoStudioViewer(7, 12, "event.mp4", trigger);
  const modal = run.nodes.get("videoStudioViewer");
  const video = run.nodes.get("videoStudioViewerVideo");
  assert.equal(modal.classList.contains("is-open"), true);
  assert.equal(modal.getAttribute("aria-hidden"), "false");
  assert.equal(video.getAttribute("src"), "/api/video-studio/projects/7/originals/12/content");
  assert.match(html, /id="videoStudioViewer" role="dialog" aria-modal="true"/);
  assert.match(html, /id="videoStudioViewerVideo" controls preload="metadata" playsinline/);
  assert.match(html, /data-video-viewer-close aria-label="Close video viewer"/);
  assert.match(css, /#videoStudioViewer \.vs-viewer-panel\s*\{[^}]*1040px/s);
  assert.match(css, /#videoStudioViewer \.vs-viewer-frame\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/s);
  assert.doesNotMatch(html.match(/id="videoStudioViewer"[\s\S]*?<\/section>\s*<\/div>/)?.[0] || "", /autoplay/);
  let prevented = false;
  run.documentListeners.get("keydown")({ key: "Escape", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(modal.classList.contains("is-open"), false);
  assert.equal(modal.getAttribute("aria-hidden"), "true");
  assert.equal(video.getAttribute("src"), null);
  assert.ok(video.pauseCalls >= 2);
  assert.equal(video.loadCalls, 1);
  assert.equal(trigger.focused, true);
});

test("known active processing disables project deletion with an accessible explanation", () => {
  const run = runtime();
  run.state.projects = [{ ...project, has_active_processing: true }];
  run.context.renderVideoStudioPage();
  const markup = run.nodes.get("videoStudioProjects").innerHTML;
  assert.match(markup, /data-video-action="delete"[^>]*title="Wait for processing to finish before deleting this project\."[^>]*disabled/);
  assert.match(markup, /class="btn-primary"[^>]*data-video-action="open"/);
  assert.match(markup, /class="btn-ghost vs-delete-secondary"[^>]*data-video-action="delete"/);
  run.context.confirmVideoStudioDelete(7);
  assert.equal(run.confirmations.length, 0);
  assert.match(run.state.error, /active video processing/);
  assert.equal(run.toasts.at(-1)[1], "warning");
});

test("a stale delete race presents the backend 409 as the expected active-processing condition", async () => {
  const safeMessage = "This project has active video processing. Wait for processing to finish before deleting it.";
  const run = runtime((_url, options) => options.method === "DELETE"
    ? json({ message: safeMessage }, 409)
    : json({ projects: [] }));
  run.state.projects = [{ ...project, has_active_processing: false }];
  run.context.confirmVideoStudioDelete(7);
  await assert.rejects(run.confirmations[0].onConfirm(), error => error.message === safeMessage);
  assert.equal(run.state.projects[0].has_active_processing, true);
  assert.equal(run.state.error, safeMessage);
  assert.equal(run.toasts.at(-1)[1], "warning");
  assert.match(run.nodes.get("videoStudioProjects").innerHTML, /data-video-action="delete"[^>]*disabled/);
});

test("Delete Project uses the shared confirmation modal, prevents duplicate requests and reloads the directory", async () => {
  let deleteRequests = 0;
  const run = runtime((url, options) => {
    if (options.method === "DELETE") { deleteRequests += 1; return json({ message: "Deleted" }); }
    return json({ projects: [] });
  });
  run.state.projects = [project];
  run.context.confirmVideoStudioDelete(7);
  assert.equal(run.confirmations.length, 1);
  assert.equal(run.confirmations[0].title, "Delete Video Project");
  assert.match(run.confirmations[0].message, /all private Video Studio files/);
  assert.equal(run.confirmations[0].actionText, "Delete Project");
  const first = run.confirmations[0].onConfirm();
  const duplicate = run.confirmations[0].onConfirm();
  await Promise.all([first, duplicate]);
  assert.equal(deleteRequests, 1);
  assert.equal(run.state.projectId, null);
  assert.equal(run.state.projects.length, 0);
  assert.equal(run.toasts.at(-1)[1], "success");
  assert.equal([...run.timers.values()].filter(timer => timer.ms === 10000).length, 1);
});

test("selected-project upload disables deletion and another-admin 404 returns to a fresh directory once", async () => {
  let detailCalls = 0;
  const run = runtime(url => {
    if (url.endsWith("/7")) { detailCalls += 1; return json({ message: "gone" }, 404); }
    return json({ projects: [] });
  });
  run.select();
  run.state.uploading = true;
  run.context.confirmVideoStudioDelete(7);
  assert.equal(run.confirmations.length, 0);
  assert.match(run.state.error, /active original upload/);
  run.state.uploading = false;
  await run.context.refreshVideoStudioProject({ silent: true });
  assert.equal(detailCalls, 1);
  assert.equal(run.state.projectId, null);
  assert.equal(run.toasts.filter(([message]) => message.includes("was removed")).length, 1);
  assert.equal(run.requests.filter(request => request.url === "/api/video-studio/projects").length, 1);
});
