const crypto = require("crypto");

function sign(value, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(value)
    .digest("base64url");
}

module.exports = async (req, res) => {
  const secret = process.env.SESSION_SECRET;
  const apiKey = process.env.STEAM_API_KEY;

  if (!secret || !apiKey) {
    return res.status(500).json({
      authenticated: false,
      error: "Falta configurar Steam API o la sesión."
    });
  }

  const cookie = (req.headers.cookie || "")
    .split(";")
    .map(v => v.trim())
    .find(v => v.startsWith("cs_session="));

  if (!cookie) {
    return res.status(401).json({ authenticated: false });
  }

  const token = cookie.slice("cs_session=".length);
  const parts = token.split(".");

  if (parts.length !== 2) {
    return res.status(401).json({ authenticated: false });
  }

  const expected = Buffer.from(sign(parts[0], secret));
  const received = Buffer.from(parts[1]);

  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    return res.status(401).json({ authenticated: false });
  }

  let session;

  try {
    session = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8")
    );
  } catch {
    return res.status(401).json({ authenticated: false });
  }

  const age = Date.now() - session.issuedAt;

  if (
    !/^\d{17}$/.test(session.steamId) ||
    !Number.isSafeInteger(session.issuedAt) ||
    age < 0 ||
    age > 604800000
  ) {
    return res.status(401).json({ authenticated: false });
  }

  try {
    const url = new URL(
      "https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/"
    );

    url.searchParams.set("key", apiKey);
    url.searchParams.set("steamids", session.steamId);

    const response = await fetch(url);

    if (!response.ok) {
      return res.status(502).json({
        authenticated: true,
        error: "No se pudo consultar el perfil de Steam."
      });
    }

    const data = await response.json();
    const player = data.response?.players?.[0];

    if (!player) {
      return res.status(404).json({
        authenticated: true,
        error: "Steam no devolvió el perfil."
      });
    }

    return res.status(200).json({
      authenticated: true,
      steamId: player.steamid,
      personaname: player.personaname,
      avatar: player.avatarfull,
      profileUrl: player.profileurl
    });

  } catch (error) {
    console.error("Steam profile lookup failed:", error.message);

    return res.status(502).json({
      authenticated: true,
      error: "No se pudo consultar Steam."
    });
  }
};
