const axios = require("axios");

const AUTH_URL = "http://20.207.122.201/evaluation-service/auth";

const AUTH_BODY = {
  email: "anudeep_muppalla@srmap.edu.in",
  name: "muppalla anudeep chowdary",
  rollNo: "ap23110011278",
  accessCode: "QkbpxH",
  clientID: "5ee5802b-2a93-4bf9-b4d9-20e5c0784d28",
  clientSecret: "yMsCKkCMgytxQsMw",
};

let cachedToken = null;
let tokenExpiresAt = 0;
let pendingTokenPromise = null;

async function getToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 60000) {
    return cachedToken;
  }

  if (pendingTokenPromise) {
    return pendingTokenPromise;
  }

  pendingTokenPromise = (async () => {
    try {
      const response = await axios.post(AUTH_URL, AUTH_BODY, {
        headers: { "Content-Type": "application/json" },
        timeout: 10000,
      });

      const token = response.data.token || response.data.access_token || response.data.Token;

      if (!token) {
        console.error("[auth] No token in response:", JSON.stringify(response.data));
        throw new Error("No token in auth response");
      }

      try {
        const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString());
        const exp = payload.MapClaims?.exp || payload.exp;
        tokenExpiresAt = exp ? exp * 1000 : Date.now() + 14 * 60 * 1000;
      } catch {
        tokenExpiresAt = Date.now() + 14 * 60 * 1000;
      }

      cachedToken = token;
      console.error("[auth] Token fetched successfully, expires at " + new Date(tokenExpiresAt).toISOString());
      return cachedToken;
    } catch (err) {
      const status = err.response ? err.response.status : "N/A";
      const body = err.response ? JSON.stringify(err.response.data) : err.message;
      console.error("[auth] Failed to fetch token: " + status + " " + body);
      throw err;
    } finally {
      pendingTokenPromise = null;
    }
  })();

  return pendingTokenPromise;
}

async function getAuthHeaders() {
  const token = await getToken();
  return { Authorization: "Bearer " + token };
}

module.exports = { getToken, getAuthHeaders };
