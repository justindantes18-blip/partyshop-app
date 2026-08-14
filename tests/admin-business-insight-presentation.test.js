const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public", "admin.html"), "utf8");
const intelligence = fs.readFileSync(
  path.join(root, "public", "js", "admin", "features", "ops-intelligence.js"),
  "utf8"
);
const app = fs.readFileSync(
  path.join(root, "public", "js", "admin", "ops-app.js"),
  "utf8"
);
const session = fs.readFileSync(
  path.join(root, "public", "js", "admin", "features", "ops-session.js"),
  "utf8"
);
const insightRoutes = fs.readFileSync(
  path.join(
    root,
    "src",
    "routes",
    "ai",
    "business-insights",
    "admin-business-insight-main-routes.js"
  ),
  "utf8"
);
const css = fs.readFileSync(path.join(root, "public", "css", "admin.css"), "utf8");

function aiPageMarkup() {
  const start = html.indexOf('id="page-ai"');
  const end = html.indexOf('id="page-activity"', start);
  return html.slice(start, end);
}

test("AI Business Insights sections follow the required presentation order", () => {
  const page = aiPageMarkup();
  const headings = [
    'id="aiOutlookHeading"',
    'id="aiBusinessHealthHeading"',
    'id="aiForecastReliabilityHeading"',
    'id="aiBookingForecastHeading"',
    'id="aiRevenueForecastHeading"',
    'id="aiPerformanceHeading"',
    'id="aiExecutiveSummaryHeading"',
    'id="aiFindingsHeading"',
    'id="aiRiskSignalsHeading"',
    'id="aiRecommendationsHeading"',
    'id="aiUsageHeading"',
    'id="aiPreviousAnalysesHeading"'
  ];
  const positions = headings.map(heading => page.indexOf(heading));

  positions.forEach((position, index) =>
    assert.ok(position >= 0, `Missing section: ${headings[index]}`)
  );
  positions.slice(1).forEach((position, index) =>
    assert.ok(position > positions[index], `${headings[index + 1]} is out of order`)
  );
  assert.equal(page.includes("Philippine Seasonal Context"), false);
});

test("AI page contains separate accessible forecast canvases and no dual-axis canvas", () => {
  const page = aiPageMarkup();

  assert.match(page, /id="aiBookingForecastChart"[^>]+role="img"[^>]+aria-label=/);
  assert.match(page, /id="aiRevenueForecastChart"[^>]+role="img"[^>]+aria-label=/);
  assert.equal(page.includes('id="aiForecastChart"'), false);
  assert.equal(page.includes('id="aiDemandChart"'), false);
});

test("AI page has no duplicate IDs or inline style/script attributes", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  const page = aiPageMarkup();

  assert.deepEqual(duplicates, []);
  assert.doesNotMatch(page, /\sstyle=/i);
  assert.doesNotMatch(page, /\son\w+=/i);
});

test("forecast charts use backend lower and upper estimates as a filled band", () => {
  assert.match(intelligence, /point\.lowerEstimate/);
  assert.match(intelligence, /point\.upperEstimate/);
  assert.match(intelligence, /label: "Lower estimate"/);
  assert.match(intelligence, /label: "Estimated range"/);
  assert.match(intelligence, /fill: "-1"/);
  assert.match(intelligence, /destroyChart\(canvasId\)/);
  assert.doesNotMatch(intelligence, /lowerEstimate\s*=\s*expected/);
});

test("AI states, evidence, and manual-review controls are rendered safely", () => {
  assert.match(intelligence, /AI interpretation is temporarily unavailable/);
  assert.match(intelligence, /Not enough historical data for a reliable forecast/);
  assert.match(intelligence, /renderEvidenceChips/);
  assert.match(intelligence, /\.slice\(0, 5\)/);
  assert.match(intelligence, /\.slice\(0, 4\)/);
  assert.match(intelligence, /data-page-target=/);
  assert.match(intelligence, /esc\(finding\.message/);
  assert.match(intelligence, /esc\(businessImpact\)/);
  assert.match(intelligence, /esc\(action\)/);
});

test("AI layout defines desktop, tablet, mobile, and light-theme chart behavior", () => {
  assert.match(css, /\.ai-outlook-grid\s*\{[^}]*repeat\(4, minmax\(0, 1fr\)\)/s);
  assert.match(css, /@media \(max-width: 1180px\)/);
  assert.match(css, /@media \(max-width: 980px\)/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(app, /appState\.currentPage === "ai"/);
  assert.match(app, /renderForecastCharts\(appState\.data\.insights\)/);
});

test("forecast polish keeps backend bands subtle and distinguishes estimates from history", () => {
  assert.match(intelligence, /createForecastBoundaryPlugin/);
  assert.match(intelligence, /ctx\.fillText\(label, labelX/);
  assert.match(intelligence, /`Forecast · \$\{singleForecastYear\}`/);
  assert.match(intelligence, /fill: "-1"/);
  assert.match(intelligence, /0\.075/);
  assert.match(intelligence, /spanGaps: false/);
  assert.match(intelligence, /gapMonth\?\.is_partial === true/);
  assert.doesNotMatch(intelligence, /return \[label, "In progress"\]/);
  assert.match(intelligence, /Actual bookings:/);
  assert.match(intelligence, /Collected revenue:/);
  assert.match(intelligence, /Expected bookings/);
  assert.match(intelligence, /Expected revenue/);
  assert.match(intelligence, /Estimated range:/);
  assert.match(intelligence, /precision: isRevenue \? undefined : 0/);
  assert.match(intelligence, /notation: "compact"/);
  assert.match(app, /plugins: Array\.isArray\(options\.chartPlugins\)/);
});

test("expected forecast path uses a tooltip-safe historical anchor without a transition dataset", () => {
  assert.match(intelligence, /const forecastDisplayValues = labels\.map\(\(\) => null\)/);
  assert.match(intelligence, /forecastDisplayValues\[lastHistoricalIndex\] = actualValues\[lastHistoricalIndex\]/);
  assert.match(intelligence, /forecastByLabel\.has\(label\) && expectedValues\[index\] !== null/);
  assert.match(intelligence, /data: forecastDisplayValues/);
  assert.doesNotMatch(intelligence, /label: "Forecast transition"/);
  assert.doesNotMatch(intelligence, /role: "transition"/);
  assert.match(intelligence, /spanGaps: true/);
  assert.match(intelligence, /forecastByLabel\.has\(String\(context\.label \|\| ""\)\)/);
  assert.match(intelligence, /finiteForecastChartValue/);
  assert.match(intelligence, /Math\.ceil\(history\.length \/ 5\)/);
  assert.match(intelligence, /label === currentGapLabel\) return ""/);
  assert.match(intelligence, /compactForecastMonthLabel/);
  assert.doesNotMatch(intelligence, /actualByLabel\.set\(currentGapLabel/);
  assert.doesNotMatch(intelligence, /forecastByLabel\.set\(currentGapLabel/);
});

test("management console uses shared branding while internal admin hooks remain intact", () => {
  assert.match(html, /<title>Yus Party Shop Management Console<\/title>/);
  assert.match(html, />Management Access</);
  assert.match(html, />Management Login</);
  assert.match(html, /aria-label="Management navigation"/);
  assert.match(html, /Awaiting management review/);
  assert.doesNotMatch(html, />Admin Console</);
  assert.doesNotMatch(html, />Admin Access</);
  assert.doesNotMatch(html, />Admin Login</);
  assert.match(html, /id="adminShell"/);
  assert.match(html, /id="adminLoginForm"/);
  assert.match(app, /openAdminConsole/);
  assert.match(session, /admin: "System Administrator"/);
  assert.match(session, /owner: "Owner"/);
  assert.match(session, /staff: "Staff"/);
  assert.match(session, /customer: "Customer"/);
  assert.match(intelligence, /managementRoleLabel\(/);
});

test("GET and generate POST use one live deterministic forecast pipeline", () => {
  assert.match(
    insightRoutes,
    /router\.get\([\s\S]*?handleAdminBusinessInsights\([\s\S]*?generateAi: false/
  );
  assert.match(
    insightRoutes,
    /router\.post\([\s\S]*?handleAdminBusinessInsights\([\s\S]*?generateAi: true/
  );
  assert.match(
    insightRoutes,
    /const revenueForecast\s*=\s*buildMonthlyForecast\(/
  );
  assert.match(
    insightRoutes,
    /const bookingDemandForecast\s*=\s*buildMonthlyForecast\(/
  );
  assert.match(
    intelligence,
    /async function loadInsights\(\)[\s\S]*?appState\.data\.insights = data \|\| null;[\s\S]*?renderInsights\(\)/
  );
  assert.match(
    intelligence,
    /async function generateBusinessInsights\(\)[\s\S]*?API\.insightsGenerate[\s\S]*?appState\.data\.insights\s*=\s*data \|\| null;[\s\S]*?renderInsights\(\)/
  );
});

test("Business Health polish is compact, accessible, and backend-driven", () => {
  const page = aiPageMarkup();

  assert.match(page, /<details class="ai-health-methodology">/);
  assert.match(page, /<summary>How score is calculated<\/summary>/);
  assert.match(page, /id="aiBusinessHealthStrongAreas"/);
  assert.match(page, /<span>out of 100<\/span>/);
  assert.match(intelligence, /businessHealthComponentStatusLabel/);
  assert.match(intelligence, /class="ai-health-deduction-details"/);
  assert.match(intelligence, /Impact on score:/);
  assert.match(intelligence, /No issues detected in this component/);
  assert.match(intelligence, /max="\$\{esc\(maximum\)\}"/);
  assert.match(intelligence, /value="\$\{esc\(componentScore\)\}"/);
  assert.doesNotMatch(intelligence, /componentScore\s*=\s*20/);
  assert.doesNotMatch(intelligence, /Revenue Momentum[\s\S]{0,120}0\s*\/\s*25/);
});

test("final polish uses natural-height responsive cards and compact disclaimers", () => {
  assert.match(css, /AI BUSINESS INSIGHTS — FINAL UI POLISH/);
  assert.match(css, /\.ai-health-components\s*\{[^}]*repeat\(3, minmax\(0, 1fr\)\)[^}]*align-items: start/s);
  assert.match(css, /@media \(max-width: 980px\)[\s\S]*?\.ai-health-components\s*\{[^}]*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*?\.ai-health-components\s*\{[^}]*grid-template-columns: 1fr/);
  assert.match(css, /\.ai-forecast-disclaimer\s*\{[^}]*border: 0[^}]*background: transparent/s);
  assert.match(css, /@media \(min-width: 820px\) and \(max-width: 980px\)/);
  assert.match(css, /@media \(max-width: 819px\)/);
});

test("post-Part-3 cleanup contains chart paint and stacks Business Performance copy", () => {
  assert.match(css, /AI BUSINESS INSIGHTS — POST-PART-3 CLEANUP/);
  assert.match(css, /\.ai-forecast-chart-card\s*\{[^}]*overflow: hidden[^}]*isolation: isolate/s);
  assert.match(css, /\.ai-forecast-chart-box\s*\{[^}]*overflow: hidden[^}]*contain: layout paint/s);
  assert.match(css, /\.ai-forecast-chart-box canvas\s*\{[^}]*width: 100% !important[^}]*max-width: 100%/s);
  assert.match(css, /\.ai-forecast-chart-box \.ai-chart-state\.is-hidden\s*\{[^}]*display: none !important/s);
  assert.match(css, /\.ai-section\[aria-labelledby="aiPerformanceHeading"\] > \.ai-section-heading\s*\{[^}]*display: grid/s);
  assert.match(css, /\.ai-section\[aria-labelledby="aiPerformanceHeading"\] > \.ai-section-heading p\s*\{[^}]*text-align: left/s);
  assert.match(css, /\.ai-performance-card\s*\{[^}]*overflow: hidden[^}]*isolation: isolate/s);
  assert.match(css, /\.ai-performance-card \.card-head\s*\{[^}]*flex-wrap: wrap/s);
});
