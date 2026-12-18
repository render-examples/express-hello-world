// Temporary production check for Render OIDC tokens. It logs one JSON line
// that starts with "OIDC_CHECK". It never logs the token itself.
const { readFile } = require("node:fs/promises");
const crypto = require("node:crypto");

function decodePart(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

async function verify(token) {
  const [h, p, s] = token.split(".");
  const header = decodePart(h);
  const claims = decodePart(p);
  const discovery = await (await fetch(`${claims.iss}/.well-known/openid-configuration`)).json();
  const jwks = await (await fetch(discovery.jwks_uri)).json();
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) return { header, claims, discoveryIssuer: discovery.issuer, signatureValid: false, reason: "kid not in JWKS" };
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const alg = header.alg;
  const data = Buffer.from(`${h}.${p}`);
  const sig = Buffer.from(s, "base64url");
  let signatureValid;
  if (alg.startsWith("RS")) {
    signatureValid = crypto.verify(`sha${alg.slice(2)}`, data, key, sig);
  } else if (alg.startsWith("ES")) {
    signatureValid = crypto.verify(`sha${alg.slice(2)}`, data, { key, dsaEncoding: "ieee-p1363" }, sig);
  } else {
    signatureValid = false;
  }
  return { header, claims, discoveryIssuer: discovery.issuer, signatureValid };
}

async function mongoCheck(tokenPath) {
  if (!process.env.MONGODB_URI) return { skipped: "MONGODB_URI not set" };
  const { MongoClient } = require("mongodb");
  const client = new MongoClient(process.env.MONGODB_URI, {
    authMechanism: "MONGODB-OIDC",
    authMechanismProperties: {
      OIDC_CALLBACK: async () => ({ accessToken: (await readFile(tokenPath, "utf8")).trim() }),
    },
    serverSelectionTimeoutMS: 20000,
  });
  const result = {};
  try {
    await client.connect();
    const status = await client.db("admin").command({ connectionStatus: 1 });
    result.authenticatedUsers = status.authInfo.authenticatedUsers;
    result.authenticatedUserRoles = status.authInfo.authenticatedUserRoles;
    for (const dbName of ["oidc_prod", "oidc_previews"]) {
      try {
        await client.db(dbName).collection("checks").insertOne({
          serviceId: process.env.RENDER_SERVICE_ID,
          isPullRequest: process.env.IS_PULL_REQUEST,
          at: new Date(),
        });
        result[`write_${dbName}`] = "ok";
      } catch (e) {
        result[`write_${dbName}`] = `denied: ${e.codeName || e.name}`;
      }
    }
  } catch (e) {
    result.error = `${e.name}: ${e.message}`;
  } finally {
    await client.close().catch(() => {});
  }
  return result;
}

async function main() {
  const out = {
    serviceId: process.env.RENDER_SERVICE_ID,
    isPullRequest: process.env.IS_PULL_REQUEST,
    audienceEnv: process.env.MONGODB_ATLAS_OIDC_AUDIENCE,
    tokenFileEnv: process.env.MONGODB_ATLAS_IDENTITY_TOKEN_FILE,
  };
  const tokenPath = process.env.MONGODB_ATLAS_IDENTITY_TOKEN_FILE;
  if (!tokenPath) {
    console.log("OIDC_CHECK " + JSON.stringify({ ...out, error: "MONGODB_ATLAS_IDENTITY_TOKEN_FILE not set" }));
    return;
  }
  try {
    const token = (await readFile(tokenPath, "utf8")).trim();
    Object.assign(out, await verify(token));
  } catch (e) {
    out.error = `${e.name}: ${e.message}`;
  }
  out.mongo = await mongoCheck(tokenPath);
  console.log("OIDC_CHECK " + JSON.stringify(out));
}

module.exports = { main };
