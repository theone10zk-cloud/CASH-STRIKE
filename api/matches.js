const crypto = require("crypto");
function getSteamSession(req) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map(v => v.trim())
    .find(v => v.startsWith("cs_session="));
  if (!cookie) return null;
  const token = cookie.slice("cs_session=".length);
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(parts[0])
    .digest("base64url");
  const expected = Buffer.from(signature);
  const received = Buffer.from(parts[1]);
  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    return null;
  }
  try {
    const session = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8")
    );
    const age = Date.now() - session.issuedAt;
    if (
      !/^\d{17}$/.test(session.steamId) ||
      !Number.isSafeInteger(session.issuedAt) ||
      age < 0 ||
      age > 604800000
    ) {
      return null;
    }
    return session.steamId;
  } catch {
    return null;
  }
}
async function supabaseRequest(path, options = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error("Falta configurar Supabase en Vercel.");
  }
  return fetch(
    url.replace(/\/$/, "") + "/rest/v1/" + path,
    {
      ...options,
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        ...options.headers
      }
    }
  );
}
module.exports = async (req, res) => {
  try {
    if (req.method === "GET") {
      const response = await supabaseRequest(
        "matches?select=id,name,map,entry_fee,max_players,status,created_by,created_at,match_players(count)&status=eq.open&order=created_at.desc"
      );
      const data = await response.json();
      if (!response.ok) {
        console.error("Supabase error:", data);
        return res.status(502).json({
          error: "No se pudieron cargar las partidas."
        });
      }
      return res.status(200).json({
        matches: data
      });
    }
    if (req.method === "POST") {
      const steamId = getSteamSession(req);
      if (!steamId) {
        return res.status(401).json({
          error: "Debes iniciar sesión con Steam."
        });
      }
      const body = req.body || {};
      // UNIRSE A UNA PARTIDA
      if (body.action === "join") {
        const matchId = Number(body.match_id);
        if (!Number.isSafeInteger(matchId) || matchId <= 0) {
          return res.status(400).json({
            error: "El identificador de la partida no es válido."
          });
        }
        const response = await supabaseRequest(
          "rpc/join_match",
          {
            method: "POST",
            body: JSON.stringify({
              p_match_id: matchId,
              p_steam_id: steamId
            })
          }
        );
        const data = await response.json();
        if (!response.ok) {
          console.error("Supabase join error:", data);
          return res.status(502).json({
            error: "No se pudo completar la solicitud para unirse."
          });
        }
        if (!data || data.success !== true) {
          return res.status(400).json({
            error: data?.message || "No se pudo unir a la partida."
          });
        }
        return res.status(200).json(data);
      }
      // CREAR UNA PARTIDA
      const { name, map, entry_fee } = body;
      const allowedMaps = [
        "Mirage",
        "Inferno",
        "Dust2",
        "Ancient",
        "Nuke",
        "Anubis",
        "Overpass"
      ];
      if (
        typeof name !== "string" ||
        name.trim().length < 3 ||
        name.trim().length > 40 ||
        !allowedMaps.includes(map) ||
        !Number.isFinite(entry_fee) ||
        entry_fee < 0 ||
        entry_fee > 100
      ) {
        return res.status(400).json({
          error: "Los datos de la partida no son válidos."
        });
      }
      const response = await supabaseRequest(
        "matches",
        {
          method: "POST",
          headers: {
            Prefer: "return=representation"
          },
          body: JSON.stringify({
            name: name.trim(),
            map,
            entry_fee,
            max_players: 10,
            status: "open",
            created_by: steamId
          })
        }
      );
      const data = await response.json();
      if (!response.ok) {
        console.error("Supabase error:", data);
        return res.status(502).json({
          error: "No se pudo crear la partida."
        });
      }
      return res.status(201).json({
        success: true,
        match: data[0]
      });
    }
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({
      error: "Método no permitido."
    });
  } catch (error) {
    console.error("Matches API error:", error);
    return res.status(500).json({
      error: "Error interno al gestionar las partidas."
    });
  }
};
