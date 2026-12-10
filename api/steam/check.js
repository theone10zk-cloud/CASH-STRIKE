const openid = require("openid");

module.exports = (req, res) => {
  const appUrl = process.env.APP_URL;

  try {
    if (!appUrl) {
      return res.status(500).json({
        ok: false,
        error: "Falta APP_URL"
      });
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
        if (error) {
          console.error("ERROR STEAM:", error);

          return res.status(500).json({
            ok: false,
            error: error.message || String(error)
          });
        }

        if (!authUrl) {
          return res.status(500).json({
            ok: false,
            error: "Steam no devolvió una dirección de acceso."
          });
        }

        return res.status(200).json({
          ok: true,
          authenticationStarted: true
        });
      }
    );
  } catch (error) {
    console.error("ERROR CHECK:", error);

    return res.status(500).json({
      ok: false,
      error: error.message || String(error)
    });
  }
};
