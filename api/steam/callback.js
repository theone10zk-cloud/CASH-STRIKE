const openid = require("openid");
const crypto = require("crypto");

module.exports = (req, res) => {
  const appUrl = process.env.APP_URL;
  const secret = process.env.SESSION_SECRET;

  if (!appUrl || !secret) {
    return res.status(500).send(
      "Faltan variables de configuración."
    );
  }

  const relyingParty = new openid.RelyingParty(
    appUrl + "/api/steam/callback",
    appUrl + "/",
    true,
    true,
    []
  );

  relyingParty.verifyAssertion(req, (error, result) => {
    if (
      error ||
      !result ||
      !result.authenticated ||
      !result.claimedIdentifier
    ) {
      console.error("Steam verification error:", error);

      return res.status(401).send(
        "Steam no pudo verificar tu identidad."
      );
    }

    const match = result.claimedIdentifier.match(
      /^https:\/\/steamcommunity\.com\/openid\/id\/(\d+)$/
    );

    if (!match) {
      return res.status(401).send(
        "SteamID inválido."
      );
    }

    const steamId = match[1];

    const payload = Buffer.from(
      JSON.stringify({
        steamId,
        issuedAt: Date.now()
      })
    ).toString("base64url");

    const signature = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest("base64url");

    const token = payload + "." + signature;

    res.setHeader(
      "Set-Cookie",
      "cs_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800"
    );

    res.writeHead(302, {
      Location: appUrl + "/?steam=connected"
    });

    res.end();
  });
};
