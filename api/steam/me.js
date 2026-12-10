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

  if (parts.length !== 2) {
    return res.status(200).json({
      authenticated: false
    });
  }

  const expected = Buffer.from(sign(parts[0], secret));
  const received = Buffer.from(parts[1]);

  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    return res.status(200).json({
      authenticated: false
    });
  }

  try {
    const data = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8")
    );

    const age = Date.now() - data.issuedAt;

    if (
      !/^\d{17}$/.test(data.steamId) ||
      !Number.isSafeInteger(data.issuedAt) ||
      age < 0 ||
      age > 604800000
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
