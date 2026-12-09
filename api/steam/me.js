const crypto = require("crypto");

function sign(value, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(value)
    .digest("base64url");
}

module.exports = (req, res) => {
  const secret = process.env.SESSION_SECRET;

  const cookie = (req.headers.cookie || "")
    .split(";")
    .map(v => v.trim())
    .find(v => v.startsWith("cs_session="));

  if (!secret || !cookie) {
    return res.status(200).json({
      authenticated: false
    });
  }

  const token = cookie.slice("cs_session=".length);
  const parts = token.split(".");

  if (
    parts.length !== 2 ||
    sign(parts[0], secret) !== parts[1]
  ) {
    return res.status(200).json({
      authenticated: false
    });
  }

  try {
    const data = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8")
    );

    if (
      !data.steamId ||
      Date.now() - data.issuedAt > 604800000
    ) {
      return res.status(200).json({
        authenticated: false
      });
    }

    return res.status(200).json({
      authenticated: true,
      steamId: data.steamId
    });

  } catch {
    return res.status(200).json({
      authenticated: false
    });
  }
};
