const {
  S3Client
} = require("@aws-sdk/client-s3");

const REQUIRED_B2_ENVIRONMENT_VARIABLES = Object.freeze([
  "B2_ACCESS_KEY_ID",
  "B2_SECRET_ACCESS_KEY",
  "B2_ENDPOINT",
  "B2_REGION",
  "B2_BUCKET_NAME"
]);

let b2Client = null;

function getB2Configuration() {
  const missingVariables = REQUIRED_B2_ENVIRONMENT_VARIABLES.filter(
    variableName => !String(process.env[variableName] || "").trim()
  );

  if (missingVariables.length) {
    const error = new Error(
      `Missing required Backblaze B2 configuration: ${missingVariables.join(", ")}`
    );
    error.code = "B2_CONFIGURATION_MISSING";
    throw error;
  }

  return {
    accessKeyId: process.env.B2_ACCESS_KEY_ID.trim(),
    secretAccessKey: process.env.B2_SECRET_ACCESS_KEY.trim(),
    endpoint: process.env.B2_ENDPOINT.trim(),
    region: process.env.B2_REGION.trim(),
    bucketName: process.env.B2_BUCKET_NAME.trim()
  };
}

function getB2Client() {
  const configuration = getB2Configuration();

  if (!b2Client) {
    b2Client = new S3Client({
      endpoint: configuration.endpoint,
      region: configuration.region,
      credentials: {
        accessKeyId: configuration.accessKeyId,
        secretAccessKey: configuration.secretAccessKey
      }
    });
  }

  return b2Client;
}

function getB2BucketName() {
  return getB2Configuration().bucketName;
}

module.exports = {
  getB2BucketName,
  getB2Client
};
