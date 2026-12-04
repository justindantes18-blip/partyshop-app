require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");

const {
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  HeadBucketCommand
} = require("@aws-sdk/client-s3");

const {
  getB2BucketName,
  getB2Client
} = require("../src/config/b2");

const DEFAULT_PRODUCTION_ORIGIN = "https://ypf1.acynxd.com";
const PRODUCTION_ORIGIN = (process.env.PRODUCTION_ORIGIN || process.env.APP_URL || DEFAULT_PRODUCTION_ORIGIN).trim();
const DEVELOPMENT_ORIGIN = "http://localhost:5000";

const PRODUCTION_CORS_RULE = Object.freeze({
  AllowedOrigins: [PRODUCTION_ORIGIN],
  AllowedMethods: ["PUT", "GET", "HEAD"],
  AllowedHeaders: ["*"],
  ExposeHeaders: ["ETag"],
  MaxAgeSeconds: 3600
});

const DEVELOPMENT_CORS_RULE = Object.freeze({
  AllowedOrigins: [DEVELOPMENT_ORIGIN],
  AllowedMethods: ["PUT", "GET", "HEAD"],
  AllowedHeaders: ["*"],
  ExposeHeaders: ["ETag"],
  MaxAgeSeconds: 3600
});

function corsRulesFromResponse(response = {}) {
  return Array.isArray(response.CORSRules)
    ? response.CORSRules
    : [];
}

function isMissingCorsConfiguration(error) {
  return [
    "NoSuchCORSConfiguration",
    "NoSuchCorsConfiguration"
  ].includes(error?.name) ||
    Number(error?.$metadata?.httpStatusCode) === 404;
}

function formatCorsError(error, bucketName, operation = "inspect") {
  const status = Number(error?.$metadata?.httpStatusCode || error?.statusCode || 0);
  const name = error?.name || error?.code || "Error";

  if (status === 403 || name === "AccessDenied") {
    return `Backblaze B2 Access Denied (HTTP 403) while trying to ${operation} CORS for bucket '${bucketName}'. Ensure your B2 Application Key has 'readBucketCors' and 'writeBucketCors' permissions.`;
  }
  if (status === 404 || name === "NoSuchBucket" || name === "NotFound") {
    return `Backblaze B2 bucket '${bucketName}' was not found (HTTP 404). Please verify B2_BUCKET_NAME and B2_ENDPOINT settings.`;
  }
  if (error?.code === "ENOTFOUND" || name.includes("EndpointResolutionError") || error?.message?.includes("getaddrinfo")) {
    return `Could not connect to Backblaze B2 S3 endpoint. Please verify B2_ENDPOINT and network connectivity.`;
  }
  return `Backblaze B2 CORS ${operation} failed (${name}): ${error?.message || "Unknown error"}`;
}

function resolveClientAndBucket(clientOrOptions = {}, maybeBucketName) {
  if (clientOrOptions && typeof clientOrOptions.send === "function") {
    return {
      client: clientOrOptions,
      bucketName: maybeBucketName || getB2BucketName()
    };
  }
  return {
    client: clientOrOptions?.client || getB2Client(),
    bucketName: clientOrOptions?.bucketName || maybeBucketName || getB2BucketName()
  };
}

async function verifyBucketAccess(clientOrOptions = {}, maybeBucketName) {
  const { client, bucketName } = resolveClientAndBucket(clientOrOptions, maybeBucketName);
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucketName }));
    return true;
  } catch (error) {
    if (error?.name === "AccessDenied" || Number(error?.$metadata?.httpStatusCode) === 403) {
      try {
        await client.send(new GetBucketCorsCommand({ Bucket: bucketName }));
        return true;
      } catch (corsErr) {
        if (isMissingCorsConfiguration(corsErr)) return true;
        throw new Error(formatCorsError(corsErr, bucketName, "verify"));
      }
    }
    throw new Error(formatCorsError(error, bucketName, "verify"));
  }
}

async function readBucketCors(clientOrOptions = {}, maybeBucketName) {
  const { client, bucketName } = resolveClientAndBucket(clientOrOptions, maybeBucketName);
  try {
    const response = await client.send(
      new GetBucketCorsCommand({
        Bucket: bucketName
      })
    );
    return corsRulesFromResponse(response);
  } catch (error) {
    if (isMissingCorsConfiguration(error)) return [];
    throw new Error(formatCorsError(error, bucketName, "read"));
  }
}

function hasRuleForOrigin(rules = [], targetOrigin, options = {}) {
  const normTarget = String(targetOrigin).trim().toLowerCase();
  const checkUpload = typeof options === "boolean"
    ? options
    : Boolean(options?.checkUploadCapabilities || options?.requireUploadCapabilities);
  const requiredMethods = Array.isArray(options)
    ? options.map(m => String(m).toUpperCase())
    : (options?.requiredMethods || (checkUpload ? ["PUT", "GET", "HEAD"] : null));

  return rules.some(rule => {
    const origins = (rule.AllowedOrigins || []).map(o => String(o).trim().toLowerCase());
    if (!origins.includes(normTarget)) return false;

    if (requiredMethods && requiredMethods.length > 0) {
      const methods = new Set((rule.AllowedMethods || []).map(m => String(m).toUpperCase()));
      if (!requiredMethods.every(m => methods.has(m))) return false;
    }

    if (checkUpload || options?.requireExposeHeaders) {
      const exposeHeaders = (rule.ExposeHeaders || []).map(h => String(h).trim().toLowerCase());
      if (!exposeHeaders.includes("etag") && !exposeHeaders.includes("*")) return false;
    }

    return true;
  });
}

function hasProductionUploadRule(rules = [], origin = PRODUCTION_ORIGIN) {
  return hasRuleForOrigin(rules, origin, { checkUploadCapabilities: true });
}

function hasDevelopmentUploadRule(rules = [], origin = DEVELOPMENT_ORIGIN) {
  return hasRuleForOrigin(rules, origin, { checkUploadCapabilities: true });
}

function compareCorsRules(currentRules = [], targetOrigins = [PRODUCTION_ORIGIN, DEVELOPMENT_ORIGIN]) {
  const comparison = {
    currentCount: currentRules.length,
    origins: {},
    results: new Map(),
    unrelatedRules: [],
    needsUpdate: false,
    allSatisfied: true
  };

  const currentOriginSet = new Set();
  currentRules.forEach(rule => {
    (rule.AllowedOrigins || []).forEach(o => currentOriginSet.add(o));
  });

  for (const origin of targetOrigins) {
    const isSatisfied = hasProductionUploadRule(currentRules, origin);
    const hasOrigin = currentOriginSet.has(origin);
    const status = isSatisfied ? "ACTIVE" : (hasOrigin ? "INCOMPLETE" : "MISSING");

    comparison.origins[origin] = {
      satisfied: isSatisfied,
      presentInSomeRule: hasOrigin,
      status
    };

    comparison.results.set(origin, {
      hasOrigin,
      isUploadReady: isSatisfied,
      satisfied: isSatisfied,
      status
    });

    if (!isSatisfied) {
      comparison.needsUpdate = true;
      comparison.allSatisfied = false;
    }
  }

  comparison.unrelatedRules = currentRules.filter(rule => {
    const origins = rule.AllowedOrigins || [];
    return !origins.some(o => targetOrigins.includes(o));
  });

  return comparison;
}

function mergeCorsRules(existingRules = [], { includeProduction = true, includeDevelopment = true, customOrigins = [] } = {}) {
  // Disallow wildcards in production: remove wildcard origin "*" from AllowedOrigins
  const cleanedExisting = [];
  for (const rule of existingRules) {
    const filteredOrigins = (rule.AllowedOrigins || []).filter(o => String(o).trim() !== "*");
    if (filteredOrigins.length > 0) {
      cleanedExisting.push({
        ...rule,
        AllowedOrigins: filteredOrigins
      });
    }
  }

  const merged = [...cleanedExisting];

  const targets = [];
  if (includeProduction) {
    targets.push({ origin: PRODUCTION_ORIGIN, rule: { ...PRODUCTION_CORS_RULE } });
  }
  if (includeDevelopment) {
    targets.push({ origin: DEVELOPMENT_ORIGIN, rule: { ...DEVELOPMENT_CORS_RULE } });
  }
  for (const origin of customOrigins) {
    if (origin && !targets.some(t => t.origin === origin)) {
      targets.push({
        origin,
        rule: {
          AllowedOrigins: [origin],
          AllowedMethods: ["PUT", "GET", "HEAD"],
          AllowedHeaders: ["*"],
          ExposeHeaders: ["ETag"],
          MaxAgeSeconds: 3600
        }
      });
    }
  }

  for (const target of targets) {
    if (!hasProductionUploadRule(merged, target.origin)) {
      const existingIdx = merged.findIndex(r => (r.AllowedOrigins || []).includes(target.origin));
      if (existingIdx >= 0) {
        const existing = merged[existingIdx];
        const methods = Array.from(new Set([...(existing.AllowedMethods || []), "PUT", "GET", "HEAD"]));
        const headers = (existing.AllowedHeaders || []).includes("*") ? existing.AllowedHeaders : ["*"];
        const expose = Array.from(new Set([...(existing.ExposeHeaders || []), "ETag"]));
        merged[existingIdx] = {
          ...existing,
          AllowedMethods: methods,
          AllowedHeaders: headers,
          ExposeHeaders: expose,
          MaxAgeSeconds: Math.max(existing.MaxAgeSeconds || 0, 3600)
        };
      } else {
        merged.push(target.rule);
      }
    }
  }

  return merged;
}

function rulesWithDevelopmentUpload(rules = []) {
  const preservedRules = rules.filter(rule => {
    const origins = rule.AllowedOrigins || [];
    return (
      !origins.includes(DEVELOPMENT_ORIGIN) &&
      !origins.includes("*")
    );
  });

  return [
    ...preservedRules,
    { ...DEVELOPMENT_CORS_RULE }
  ];
}

function rulesWithProductionAndDevelopment(rules = []) {
  return mergeCorsRules(rules, {
    includeProduction: true,
    includeDevelopment: true
  });
}

function createCorsBackup(currentRules = [], { backupDir = path.join(__dirname, "backups"), timestamp = new Date().toISOString().replace(/[:.]/g, "-") } = {}) {
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFileName = `b2-cors-backup-${timestamp}.json`;
    const backupPath = path.join(backupDir, backupFileName);
    fs.writeFileSync(backupPath, JSON.stringify({
      timestamp: new Date().toISOString(),
      ruleCount: currentRules.length,
      CORSRules: currentRules,
      rules: currentRules
    }, null, 2), "utf8");
    return backupPath;
  } catch (err) {
    console.warn(`[Warning] Could not write backup file: ${err.message}`);
    return null;
  }
}

async function applyBucketCors(options = {}) {
  const {
    client,
    bucketName,
    currentRules,
    dryRun = false,
    includeProduction = true,
    includeDevelopment = true,
    customOrigins = [],
    createBackup = true,
    backupDir = path.join(__dirname, "backups")
  } = options;

  const resolved = resolveClientAndBucket(client ? { client, bucketName } : options);
  const activeClient = resolved.client;
  const activeBucket = resolved.bucketName;

  await verifyBucketAccess(activeClient, activeBucket);

  const existingRules = Array.isArray(currentRules)
    ? currentRules
    : await readBucketCors(activeClient, activeBucket);

  const finalRules = mergeCorsRules(existingRules, {
    includeProduction,
    includeDevelopment,
    customOrigins
  });

  if (dryRun) {
    return {
      applied: false,
      dryRun: true,
      existingRules,
      mergedRules: finalRules
    };
  }

  let backupPath = null;
  if (createBackup) {
    backupPath = createCorsBackup(existingRules, { backupDir });
  }

  try {
    await activeClient.send(
      new PutBucketCorsCommand({
        Bucket: activeBucket,
        CORSConfiguration: {
          CORSRules: finalRules
        }
      })
    );
  } catch (error) {
    throw new Error(formatCorsError(error, activeBucket, "apply"));
  }

  const verifiedRules = await readBucketCors(activeClient, activeBucket);

  if (includeProduction && !hasProductionUploadRule(verifiedRules)) {
    throw new Error(
      `Backblaze B2 did not persist the required production CORS rule for ${PRODUCTION_ORIGIN}.`
    );
  }

  return {
    applied: true,
    dryRun: false,
    verifiedRules,
    backupPath
  };
}

async function applyDevelopmentBucketCors({
  client = getB2Client(),
  bucketName = getB2BucketName(),
  currentRules
} = {}) {
  const existingRules = Array.isArray(currentRules)
    ? currentRules
    : await readBucketCors({ client, bucketName });
  const finalRules = rulesWithDevelopmentUpload(existingRules);

  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucketName,
      CORSConfiguration: {
        CORSRules: finalRules
      }
    })
  );

  return readBucketCors({ client, bucketName });
}

async function main() {
  const args = process.argv.slice(2);
  const shouldApply = args.includes("--apply");
  const noDev = args.includes("--no-dev");
  const showHelp = args.includes("--help") || args.includes("-h");

  if (showHelp) {
    console.log(`
Backblaze B2 CORS Configuration Tool for PartyShop

Usage:
  node scripts/b2-cors.js           Preview current and proposed CORS rules (read-only)
  node scripts/b2-cors.js --apply   Apply production CORS configuration to Backblaze B2
  node scripts/b2-cors.js --no-dev  Configure production origin only (exclude localhost)
`);
    return;
  }

  const bucketName = getB2BucketName();
  console.log("==================================================================");
  console.log(`Backblaze B2 CORS Configuration — ${shouldApply ? "APPLY MODE" : "READ-ONLY PREVIEW"}`);
  console.log("==================================================================");
  console.log(`Bucket Name: ${bucketName}`);
  console.log(`Production Origin:  ${PRODUCTION_ORIGIN}`);
  if (!noDev) {
    console.log(`Development Origin: ${DEVELOPMENT_ORIGIN}`);
  }
  console.log("------------------------------------------------------------------");

  console.log("1. Verifying Backblaze B2 connection and bucket access...");
  await verifyBucketAccess({ bucketName });
  console.log("   ✓ Bucket access verified.");

  console.log("2. Inspecting current Backblaze B2 CORS rules...");
  const currentRules = await readBucketCors({ bucketName });
  console.log(`   Found ${currentRules.length} existing CORS rule(s).`);

  const targetOrigins = noDev ? [PRODUCTION_ORIGIN] : [PRODUCTION_ORIGIN, DEVELOPMENT_ORIGIN];
  const comparison = compareCorsRules(currentRules, targetOrigins);

  console.log("------------------------------------------------------------------");
  console.log("Origin Status Summary:");
  for (const [origin, info] of Object.entries(comparison.origins)) {
    const symbol = info.satisfied ? "✓" : "✗";
    console.log(`   ${symbol} ${origin}: ${info.status}`);
  }

  if (comparison.unrelatedRules.length > 0) {
    console.log(`   ℹ Preserving ${comparison.unrelatedRules.length} unrelated CORS rule(s).`);
  }

  const proposedRules = mergeCorsRules(currentRules, {
    includeProduction: true,
    includeDevelopment: !noDev
  });

  console.log("------------------------------------------------------------------");
  console.log("Proposed CORS Configuration:");
  console.log(JSON.stringify(proposedRules, null, 2));

  if (!shouldApply) {
    console.log("------------------------------------------------------------------");
    console.log("[PREVIEW ONLY] No changes were made to Backblaze B2.");
    if (comparison.needsUpdate) {
      console.log("To apply this configuration, run:");
      console.log("  node scripts/b2-cors.js --apply");
    } else {
      console.log("✓ Bucket already has all required CORS permissions.");
    }
    return;
  }

  if (!comparison.needsUpdate) {
    console.log("------------------------------------------------------------------");
    console.log("✓ Backblaze B2 already satisfies all required CORS rules. No update needed.");
    return;
  }

  console.log("------------------------------------------------------------------");
  console.log("3. Creating safe backup of current CORS configuration...");
  const backupPath = createCorsBackup(currentRules);
  if (backupPath) {
    console.log(`   ✓ Backup saved to: ${backupPath}`);
  }

  console.log("4. Applying updated CORS rules to Backblaze B2...");
  const { verifiedRules } = await applyBucketCors({
    bucketName,
    currentRules,
    createBackup: false,
    includeDevelopment: !noDev
  });
  console.log("   ✓ Rules successfully applied.");

  console.log("5. Verifying active configuration on Backblaze B2...");
  const finalComparison = compareCorsRules(verifiedRules, targetOrigins);
  for (const [origin, info] of Object.entries(finalComparison.origins)) {
    console.log(`   ✓ ${origin}: ${info.status}`);
  }
  console.log("==================================================================");
  console.log("CORS update completed successfully.");
}

if (require.main === module) {
  main().catch(error => {
    console.error(
      `${error?.name || "Error"}: ${error?.message || "Unable to inspect Backblaze B2 CORS."}`
    );
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_PRODUCTION_ORIGIN,
  DEVELOPMENT_CORS_RULE,
  DEVELOPMENT_ORIGIN,
  PRODUCTION_CORS_RULE,
  PRODUCTION_ORIGIN,
  applyBucketCors,
  applyDevelopmentBucketCors,
  compareCorsRules,
  createCorsBackup,
  formatCorsError,
  hasDevelopmentUploadRule,
  hasProductionUploadRule,
  hasRuleForOrigin,
  mergeCorsRules,
  readBucketCors,
  rulesWithDevelopmentUpload,
  rulesWithProductionAndDevelopment,
  verifyBucketAccess
};
