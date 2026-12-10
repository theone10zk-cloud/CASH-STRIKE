module.exports = (req, res) => {
  try {
    const openid = require("openid");

    return res.status(200).json({
      ok: true,
      openidLoaded: true,
      relyingParty: typeof openid.RelyingParty,
      appUrlConfigured: Boolean(process.env.APP_URL)
    });
  } catch (error) {
    console.error("CHECK ERROR:", error);

    return res.status(500).json({
      ok: false,
      error: error.message
    });
  }
};
