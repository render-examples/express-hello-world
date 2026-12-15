// Temporary file for an end-to-end test of OIDC token claims (renderinc/api#41781).
const fs = require("fs");
const stage = process.argv[2] || "run";
const file = process.env.MONGODB_ATLAS_IDENTITY_TOKEN_FILE;
if (!file) {
  console.log(`E2E_CLAIMS ${stage} no-token`);
  process.exit(0);
}
const payload = JSON.parse(
  Buffer.from(fs.readFileSync(file, "utf8").trim().split(".")[1], "base64url").toString()
);
const { sub, service_id, environment_id, is_preview, parent_service_id, groups } = payload;
console.log(
  `E2E_CLAIMS ${stage} ` +
    JSON.stringify({ sub, service_id, environment_id, is_preview, parent_service_id, groups })
);
