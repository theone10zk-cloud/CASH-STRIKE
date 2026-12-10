const openid = require("openid");
console.log("OPENID CARGADO CORRECTAMENTE");
module.exports = (req, res) => {
  try {
    const appUrl = process.env.APP_URL;

    if (!appUrl) {
      console.error("ERROR: Falta APP_URL");
      return res.status(500).send("Falta configurar APP_URL.");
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
          console.error("ERROR STEAM OPENID:", error);
          return res.status(500).send("Error al conectar con Steam. Revisá los logs.");
        }

        res.writeHead(302, {
          Location: authUrl
        });
        res.end();
      }
    );
  } catch (error) {
    console.error("ERROR LOGIN:", error);
    return res.status(500).send("Error interno al iniciar sesión.");
  }
};
