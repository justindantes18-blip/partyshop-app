require("dotenv").config({ quiet: true });

const {
  listCustomerMediaEventVersions,
  parseCustomerMediaKey,
  permanentlyDeleteCustomerMediaKey
} = require(
  "../src/services/media/customer-media-gallery"
);

function positiveId(value, label) {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`A positive ${label} is required.`);
  }

  return id;
}

function cleanupArguments(argv = process.argv.slice(2)) {
  const positional = argv.filter(argument =>
    !String(argument).startsWith("--")
  );
  const flags = argv.filter(argument =>
    String(argument).startsWith("--")
  );

  if (
    positional.length !== 2 ||
    flags.some(flag => flag !== "--apply")
  ) {
    throw new Error(
      "Usage: node scripts/b2-cleanup-media-versions.js <customerId> <bookingId> [--apply]"
    );
  }

  return {
    customerId: positiveId(positional[0], "customer ID"),
    bookingId: positiveId(positional[1], "Booking ID"),
    apply: flags.includes("--apply")
  };
}

function groupCustomerMediaVersions(
  state,
  {
    customerId,
    bookingId
  }
) {
  const groups = new Map();
  const add = (entry, kind) => {
    const key = String(entry?.Key || "");
    const media = parseCustomerMediaKey(
      key,
      { customerId, bookingId }
    );
    if (!media) return;

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        media,
        versions: [],
        deleteMarkers: []
      });
    }

    groups.get(key)[kind].push(entry);
  };

  for (const version of state.versions || []) {
    add(version, "versions");
  }
  for (const marker of state.deleteMarkers || []) {
    add(marker, "deleteMarkers");
  }

  const candidates = [];
  const live = [];
  const ambiguous = [];

  for (const group of groups.values()) {
    const latestVersions = group.versions.filter(
      entry => entry.IsLatest === true
    );
    const latestMarkers = group.deleteMarkers.filter(
      entry => entry.IsLatest === true
    );

    if (
      latestVersions.length === 1 &&
      latestMarkers.length === 0
    ) {
      live.push(group);
    } else if (
      latestVersions.length === 0 &&
      latestMarkers.length === 1
    ) {
      candidates.push(group);
    } else {
      ambiguous.push(group);
    }
  }

  return { candidates, live, ambiguous };
}

function mediaLabel(group) {
  const folder = group.media.type === "photo"
    ? "Photos"
    : "Videos";
  return `${folder} / ${group.media.name}`;
}

function printCleanupSummary(
  grouped,
  {
    customerId,
    bookingId,
    apply
  }
) {
  console.log(`Customer: ${customerId}`);
  console.log(`Event: ${bookingId}`);
  console.log("");
  console.log(
    apply
      ? "APPLY MODE — permanently deleting confirmed hidden remnants"
      : "DRY RUN ONLY — no Backblaze B2 objects will be changed"
  );
  console.log("");
  console.log("Objects with hidden/deleted versions:");

  if (!grouped.candidates.length) {
    console.log("None");
  } else {
    for (const group of grouped.candidates) {
      console.log(mediaLabel(group));
      console.log(`  versions: ${group.versions.length}`);
      console.log(
        `  delete markers: ${group.deleteMarkers.length}`
      );
    }
  }

  const versionTotal = grouped.candidates.reduce(
    (total, group) => total + group.versions.length,
    0
  );
  const markerTotal = grouped.candidates.reduce(
    (total, group) => total + group.deleteMarkers.length,
    0
  );

  console.log("");
  console.log(
    `Total versions to permanently remove: ${versionTotal}`
  );
  console.log(
    `Total delete markers to permanently remove: ${markerTotal}`
  );
  console.log(
    `Current visible/live objects skipped: ${grouped.live.length}`
  );
  console.log(
    `Objects requiring manual review: ${grouped.ambiguous.length}`
  );
}

async function cleanupMediaVersions({
  customerId,
  bookingId,
  apply = false,
  listVersions = listCustomerMediaEventVersions,
  permanentlyDelete = permanentlyDeleteCustomerMediaKey
}) {
  const state = await listVersions({ customerId, bookingId });
  const grouped = groupCustomerMediaVersions(
    state,
    { customerId, bookingId }
  );

  printCleanupSummary(grouped, {
    customerId,
    bookingId,
    apply
  });

  if (grouped.ambiguous.length) {
    throw new Error(
      "Cleanup stopped: B2 latest-version state is ambiguous. Manual review is required; no objects were deleted."
    );
  }

  if (!apply || !grouped.candidates.length) {
    return {
      applied: false,
      candidateCount: grouped.candidates.length,
      liveSkipped: grouped.live.length
    };
  }

  let deletedVersions = 0;
  let deletedMarkers = 0;

  for (const group of grouped.candidates) {
    const result = await permanentlyDelete({
      customerId,
      bookingId,
      key: group.key
    });
    deletedVersions += result.deletedVersions;
    deletedMarkers += result.deletedMarkers;
  }

  console.log("");
  console.log(
    `Permanent cleanup complete: ${deletedVersions} version(s), ${deletedMarkers} delete marker(s).`
  );

  return {
    applied: true,
    candidateCount: grouped.candidates.length,
    liveSkipped: grouped.live.length,
    deletedVersions,
    deletedMarkers
  };
}

async function main() {
  if (
    String(process.env.NODE_ENV || "")
      .trim()
      .toLowerCase() === "production"
  ) {
    throw new Error(
      "This development cleanup utility is disabled when NODE_ENV=production."
    );
  }

  const options = cleanupArguments();
  await cleanupMediaVersions(options);
}

if (require.main === module) {
  main().catch(error => {
    console.error(
      `${error?.name || "Error"}: ${error?.message || "Unable to clean up Customer Media versions."}`
    );
    process.exitCode = 1;
  });
}

module.exports = {
  cleanupArguments,
  cleanupMediaVersions,
  groupCustomerMediaVersions
};
