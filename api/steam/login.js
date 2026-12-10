const openid = require("openid");

module.exports = (req, res) => {
  const appUrl = process.env.APP_URL;

  if (!appUrl) {
    return res.status(500).send(
      "Falta configurar APP_URL en Vercel."
    );
  }

  const relyingParty = new openid.RelyingParty(
    ${appUrl}/api/steam/callback,
    ${appUrl}/,
    true,
    true,
    []
  );

  relyingParty.authenticate(
    "https://steamcommunity.com/openid",
    false,
    (error, authUrl) => {
      if (error || !authUrl) {
        console.error("Steam OpenID error:", error);

        return res.status(500).send(
          "No se pudo conectar con Steam."
        );
      }

      res.writeHead(302, {
        Location: authUrl
      });

      res.end();
    }
  );
};
