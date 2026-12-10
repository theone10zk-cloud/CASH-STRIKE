module.exports = (req, res) => {
  try {
    const openid = require("openid");

    console.log("OPENID CARGADO CORRECTAMENTE");

    const appUrl = process.env.APP_URL;

    if (!appUrl) {
      return res.status(500).send("Falta configurar APP_URL.");
    }

    const relyingParty = new openid.RelyingParty(
      appUrl + "/api/steam/callback",
      appUrl + "/",
      true,
      true,
      []
    );

    relyingParty.authenticate(
      "https://steamcommunity.com/openid",
      false,
      (error, authUrl) => {
        if (error || !authUrl) {
          console.error("ERROR STEAM:", error);
          return res.status(500).send(
            "ERROR STEAM: " + (error?.message || String(error))
          );
        }

        res.writeHead(302, { Location: authUrl });
        res.end();
      }
    );
  } catch (error) {
    console.error("ERROR LOGIN:", error);

    return res.status(500).send(
      "ERROR LOGIN: " + (error.message || String(error))
    );
  }
};
