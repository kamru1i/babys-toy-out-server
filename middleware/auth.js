const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let jwksPromise = null;
let jwtVerifyFn = null;
let customVerifier = null;

function getProjectId() {
  return process.env.FIREBASE_PROJECT_ID || "babys-toy-out";
}

async function getJoseVerifier() {
  if (!jwksPromise || !jwtVerifyFn) {
    const jose = await import("jose");
    jwtVerifyFn = jose.jwtVerify;
    jwksPromise = jose.createRemoteJWKSet(new URL(FIREBASE_JWKS_URL));
  }
  return { jwtVerify: jwtVerifyFn, jwks: jwksPromise };
}

async function defaultVerifyToken(token) {
  const projectId = getProjectId();
  const { jwtVerify, jwks } = await getJoseVerifier();
  const { payload } = await jwtVerify(token, jwks, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });

  if (!payload?.sub || !payload?.email) {
    const err = new Error("Token missing required user claims");
    err.statusCode = 401;
    throw err;
  }

  return {
    uid: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || "").trim(),
  };
}

function setTokenVerifier(fn) {
  customVerifier = fn;
}

function resetTokenVerifier() {
  customVerifier = null;
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = String(req.headers.authorization || "");
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: "Authentication token is missing" });
    }

    const verifier = customVerifier || defaultVerifyToken;
    const user = await verifier(token);

    if (!user?.email) {
      return res.status(401).json({ error: "Invalid authentication token" });
    }

    req.user = {
      uid: String(user.uid || ""),
      email: String(user.email).trim().toLowerCase(),
      name: String(user.name || "").trim(),
    };
    return next();
  } catch (error) {
    if (error.statusCode === 503) {
      return next(error);
    }
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

module.exports = {
  requireAuth,
  setTokenVerifier,
  resetTokenVerifier,
};
