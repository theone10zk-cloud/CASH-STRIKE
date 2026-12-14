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

async function getSteamPlayers(steamIds) {
  const apiKey = process.env.STEAM_API_KEY;

  if (!apiKey || steamIds.length === 0) {
    return {};
  }

  try {
    const params = new URLSearchParams({
      key: apiKey,
      steamids: steamIds.join(",")
    });

    const response = await fetch(
      "https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?" +
      params.toString()
    );

    if (!response.ok) {
      console.error("Steam API error:", response.status);
      return {};
    }

    const data = await response.json();
    const players = data.response?.players || [];
    const result = {};

    players.forEach(player => {
      result[player.steamid] = {
        steamId: player.steamid,
        name: player.personaname || "Jugador Steam",
        avatar: player.avatarfull || player.avatarmedium || "",
        profileUrl: player.profileurl || ""
      };
    });

    return result;
  } catch (error) {
    console.error("Steam profiles error:", error);
    return {};
  }
}

async function isMatchPlayer(matchId, steamId) {
  const response = await supabaseRequest(
    "match_players?match_id=eq." + matchId +
    "&steam_id=eq." + steamId +
    "&select=steam_id"
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error("No se pudo comprobar la participación del jugador.");
  }

  return Array.isArray(data) && data.length > 0;
}

// NOTIFICAR A LOS DEMÁS JUGADORES DE UNA SALA
async function notifyMatchPlayers(matchId, actorSteamId) {
  try {
    const playersResponse = await supabaseRequest(
      "match_players?match_id=eq." + matchId +
      "&steam_id=neq." + actorSteamId +
      "&select=steam_id"
    );

    const players = await playersResponse.json();

    if (!playersResponse.ok) {
      console.error("Notification recipients error:", players);
      return;
    }

    if (!Array.isArray(players) || players.length === 0) {
      return;
    }

    const notifications = players.map(player => ({
      recipient_steam_id: player.steam_id,
      match_id: matchId,
      actor_steam_id: actorSteamId,
      message: "Un jugador se unió a tu partida."
    }));

    const insertResponse = await supabaseRequest(
      "match_notifications",
      {
        method: "POST",
        headers: {
          Prefer: "return=minimal"
        },
        body: JSON.stringify(notifications)
      }
    );

    if (!insertResponse.ok) {
      const error = await insertResponse.text();
      console.error("Notification insert error:", error);
    }
  } catch (error) {
    console.error("Notification error:", error);
  }
}

module.exports = async (req, res) => {
  try {

    // NOTIFICACIONES: CONSULTAR
    if (
      req.method === "GET" &&
      req.query?.action === "notifications"
    ) {
      const steamId = getSteamSession(req);

      if (!steamId) {
        return res.status(401).json({
          error: "Debes iniciar sesión con Steam."
        });
      }

      const response = await supabaseRequest(
        "match_notifications?recipient_steam_id=eq." + steamId +
        "&select=id,match_id,actor_steam_id,message,read_at,created_at" +
        "&order=created_at.desc&limit=50"
      );

      const notifications = await response.json();

      if (!response.ok) {
        console.error("Notifications read error:", notifications);

        return res.status(502).json({
          error: "No se pudieron cargar las notificaciones."
        });
      }

      const steamIds = [
        ...new Set(
          notifications.map(item => item.actor_steam_id)
        )
      ];

      const profiles = await getSteamPlayers(steamIds);

      const result = notifications.map(item => ({
        ...item,
        player: profiles[item.actor_steam_id] || {
          steamId: item.actor_steam_id,
          name: "Jugador Steam",
          avatar: "",
          profileUrl: ""
        }
      }));

      return res.status(200).json({
        success: true,
        notifications: result,
        unread: result.filter(item => !item.read_at).length
      });
    }

    // HISTORIAL PERSONAL DE PARTIDAS
    if (
      req.method === "GET" &&
      req.query?.action === "history"
    ) {
      const steamId = getSteamSession(req);

      if (!steamId) {
        return res.status(401).json({
          error: "Debes iniciar sesión con Steam."
        });
      }

      const response = await supabaseRequest(
        "match_players?steam_id=eq." + steamId +
        "&select=match_id,team,joined_at,matches(id,name,map,entry_fee,status,created_at,finished_at)" +
        "&order=joined_at.desc"
      );

      const data = await response.json();

      if (!response.ok) {
        console.error("Supabase history error:", data);

        return res.status(502).json({
          error: "No se pudo cargar tu historial de partidas."
        });
      }

      const history = data
        .filter(item => item.matches)
        .map(item => ({
          id: item.matches.id,
          name: item.matches.name,
          map: item.matches.map,
          entry_fee: item.matches.entry_fee,
          status: item.matches.status,
          created_at: item.matches.created_at,
          finished_at: item.matches.finished_at,
          joined_at: item.joined_at,
          team: item.team || "T"
        }));

      return res.status(200).json({
        success: true,
        history,
        total: history.length
      });
    }

    // CHAT: CARGAR MENSAJES
    if (
      req.method === "GET" &&
      req.query?.action === "chat"
    ) {
      const steamId = getSteamSession(req);

      if (!steamId) {
        return res.status(401).json({
          error: "Debes iniciar sesión con Steam."
        });
      }

      const matchId = Number(req.query.match_id);

      if (!Number.isSafeInteger(matchId) || matchId <= 0) {
        return res.status(400).json({
          error: "El identificador de la partida no es válido."
        });
      }

      const belongs = await isMatchPlayer(matchId, steamId);

      if (!belongs) {
        return res.status(403).json({
          error: "Solo los jugadores de esta sala pueden ver el chat."
        });
      }

      const response = await supabaseRequest(
        "match_messages?match_id=eq." + matchId +
        "&select=id,steam_id,message,created_at" +
        "&order=created_at.asc&limit=100"
      );

      const messages = await response.json();

      if (!response.ok) {
        console.error("Supabase chat read error:", messages);

        return res.status(502).json({
          error: "No se pudieron cargar los mensajes."
        });
      }

      const steamIds = [
        ...new Set(messages.map(message => message.steam_id))
      ];

      const profiles = await getSteamPlayers(steamIds);

      const result = messages.map(message => ({
        ...message,
        player: profiles[message.steam_id] || {
          steamId: message.steam_id,
          name: "Jugador Steam",
          avatar: "",
          profileUrl: ""
        }
      }));

      return res.status(200).json({
        success: true,
        messages: result
      });
    }

    // VOTACIÓN: CONSULTAR ESTADO Y RESULTADOS
    if (
      req.method === "GET" &&
      req.query?.action === "vote_status"
    ) {
      const steamId = getSteamSession(req);

      if (!steamId) {
        return res.status(401).json({
          error: "Debes iniciar sesión con Steam."
        });
      }

      const matchId = Number(req.query.match_id);

      if (!Number.isSafeInteger(matchId) || matchId <= 0) {
        return res.status(400).json({
          error: "El identificador de la partida no es válido."
        });
      }

      const belongs = await isMatchPlayer(matchId, steamId);

      if (!belongs) {
        return res.status(403).json({
          error: "Solo los jugadores de esta partida pueden consultar la votación."
        });
      }

      const response = await supabaseRequest("rpc/get_map_vote_status", {
        method: "POST",
        body: JSON.stringify({
          p_match_id: matchId
        })
      });

      const data = await response.json();

      if (!response.ok) {
        console.error("Supabase vote status error:", data);

        return res.status(502).json({
          error: "No se pudo consultar el estado de la votación."
        });
      }

      return res.status(200).json(data);
    }

    // CARGAR PARTIDAS ABIERTAS Y EN CURSO
    if (req.method === "GET") {
      const response = await supabaseRequest(
        "matches?select=id,name,map,entry_fee,max_players,status,created_by,created_at,match_players(steam_id,team)&status=in.(open,in_progress)&order=created_at.desc"
      );

      const data = await response.json();

      if (!response.ok) {
        console.error("Supabase error:", data);

        return res.status(502).json({
          error: "No se pudieron cargar las partidas."
        });
      }

      const steamIds = [
        ...new Set(
          data.flatMap(match =>
            (match.match_players || []).map(player => player.steam_id)
          )
        )
      ];

      const steamProfiles = await getSteamPlayers(steamIds);

      const matches = data.map(match => {
        const participants = (match.match_players || []).map(player => {
          const profile = steamProfiles[player.steam_id] || {
            steamId: player.steam_id,
            name: "Jugador Steam",
            avatar: "",
            profileUrl: ""
          };

          return {
            ...profile,
            team: player.team || "T"
          };
        });

        const terroristCount = participants.filter(
          player => player.team === "T"
        ).length;

        const counterTerroristCount = participants.filter(
          player => player.team === "CT"
        ).length;

        return {
          ...match,
          match_players: [
            {
              count: participants.length
            }
          ],
          players: participants,
          teams: {
            T: terroristCount,
            CT: counterTerroristCount
          }
        };
      });

      return res.status(200).json({ matches });
    }

    // ACCIONES POST
    if (req.method === "POST") {
      const steamId = getSteamSession(req);

      if (!steamId) {
        return res.status(401).json({
          error: "Debes iniciar sesión con Steam."
        });
      }

      const body = req.body || {};

      // NOTIFICACIONES: MARCAR COMO LEÍDAS
      if (body.action === "notifications_read") {
        const response = await supabaseRequest(
          "match_notifications?recipient_steam_id=eq." + steamId +
          "&read_at=is.null",
          {
            method: "PATCH",
            headers: {
              Prefer: "return=representation"
            },
            body: JSON.stringify({
              read_at: new Date().toISOString()
            })
          }
        );

        const updated = await response.json();

        if (!response.ok) {
          console.error("Notifications update error:", updated);

          return res.status(502).json({
            error: "No se pudieron marcar las notificaciones."
          });
        }

        return res.status(200).json({
          success: true,
          updated: updated.length
        });
      }

      // CHAT: ENVIAR MENSAJE
      if (body.action === "chat_send") {
        const matchId = Number(body.match_id);
        const message =
          typeof body.message === "string"
            ? body.message.trim()
            : "";

        if (!Number.isSafeInteger(matchId) || matchId <= 0) {
          return res.status(400).json({
            error: "El identificador de la partida no es válido."
          });
        }

        if (!message || message.length > 500) {
          return res.status(400).json({
            error: "El mensaje debe tener entre 1 y 500 caracteres."
          });
        }

        const belongs = await isMatchPlayer(matchId, steamId);

        if (!belongs) {
          return res.status(403).json({
            error: "Solo los jugadores de esta sala pueden escribir."
          });
        }

        const matchResponse = await supabaseRequest(
          "matches?id=eq." + matchId + "&select=id,status"
        );

        const matchData = await matchResponse.json();

        if (!matchResponse.ok) {
          return res.status(502).json({
            error: "No se pudo comprobar el estado de la partida."
          });
        }

        if (
          !matchData.length ||
          !["open", "in_progress"].includes(matchData[0].status)
        ) {
          return res.status(400).json({
            error: "Esta partida ya no está disponible para chatear."
          });
        }

        const insertResponse = await supabaseRequest(
          "match_messages",
          {
            method: "POST",
            headers: {
              Prefer: "return=representation"
            },
            body: JSON.stringify({
              match_id: matchId,
              steam_id: steamId,
              message
            })
          }
        );

        const inserted = await insertResponse.json();

        if (!insertResponse.ok) {
          console.error("Supabase chat insert error:", inserted);

          return res.status(502).json({
            error: "No se pudo enviar el mensaje."
          });
        }

        const profiles = await getSteamPlayers([steamId]);

        return res.status(201).json({
          success: true,
          message: {
            ...inserted[0],
            player: profiles[steamId] || {
              steamId,
              name: "Jugador Steam",
              avatar: "",
              profileUrl: ""
            }
          }
        });
      }

      // VOTAR O CAMBIAR EL VOTO DE MAPA
      if (body.action === "vote_map") {
        const matchId = Number(body.match_id);
        const map = body.map;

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
          !Number.isSafeInteger(matchId) ||
          matchId <= 0 ||
          typeof map !== "string" ||
          !allowedMaps.includes(map)
        ) {
          return res.status(400).json({
            error: "Los datos del voto no son válidos."
          });
        }

        const response = await supabaseRequest("rpc/vote_map", {
          method: "POST",
          body: JSON.stringify({
            p_match_id: matchId,
            p_steam_id: steamId,
            p_map: map
          })
        });

        const data = await response.json();

        if (!response.ok) {
          console.error("Supabase vote error:", data);

          return res.status(502).json({
            error: "No se pudo registrar el voto."
          });
        }

        if (!data || data.success !== true) {
          return res.status(400).json({
            error: data?.message || "No se pudo registrar el voto."
          });
        }

        return res.status(200).json(data);
      }

      // UNIRSE A UNA PARTIDA
      if (body.action === "join") {
        const matchId = Number(body.match_id);

        if (!Number.isSafeInteger(matchId) || matchId <= 0) {
          return res.status(400).json({
            error: "El identificador de la partida no es válido."
          });
        }

        const response = await supabaseRequest("rpc/join_match", {
          method: "POST",
          body: JSON.stringify({
            p_match_id: matchId,
            p_steam_id: steamId
          })
        });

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

        await notifyMatchPlayers(matchId, steamId);

        return res.status(200).json(data);
      }

      // CAMBIAR DE EQUIPO
      if (body.action === "change_team") {
        const matchId = Number(body.match_id);
        const team = body.team;

        if (
          !Number.isSafeInteger(matchId) ||
          matchId <= 0 ||
          !["T", "CT"].includes(team)
        ) {
          return res.status(400).json({
            error: "Los datos para cambiar de equipo no son válidos."
          });
        }

        const response = await supabaseRequest("rpc/change_match_team", {
          method: "POST",
          body: JSON.stringify({
            p_match_id: matchId,
            p_steam_id: steamId,
            p_team: team
          })
        });

        const data = await response.json();

        if (!response.ok) {
          console.error("Supabase change team error:", data);

          return res.status(502).json({
            error: "No se pudo cambiar de equipo."
          });
        }

        if (!data || data.success !== true) {
          return res.status(400).json({
            error: data?.message || "No se pudo cambiar de equipo."
          });
        }

        return res.status(200).json(data);
      }

      // INICIAR PARTIDA
      if (body.action === "start_match") {
        const matchId = Number(body.match_id);

        if (!Number.isSafeInteger(matchId) || matchId <= 0) {
          return res.status(400).json({
            error: "El identificador de la partida no es válido."
          });
        }

        const response = await supabaseRequest("rpc/start_match", {
          method: "POST",
          body: JSON.stringify({
            p_match_id: matchId,
            p_steam_id: steamId
          })
        });

        const data = await response.json();

        if (!response.ok) {
          console.error("Supabase start match error:", data);

          return res.status(502).json({
            error: "No se pudo iniciar la partida."
          });
        }

        if (!data || data.success !== true) {
          return res.status(400).json({
            error: data?.message || "No se pudo iniciar la partida."
          });
        }

        return res.status(200).json(data);
      }

      // CERRAR PARTIDA
      if (body.action === "close_match") {
        const matchId = Number(body.match_id);

        if (!Number.isSafeInteger(matchId) || matchId <= 0) {
          return res.status(400).json({
            error: "El identificador de la partida no es válido."
          });
        }

        const checkResponse = await supabaseRequest(
          "matches?id=eq." + matchId + "&select=id,created_by,status"
        );

        const matches = await checkResponse.json();

        if (!checkResponse.ok) {
          console.error("Supabase match check error:", matches);

          return res.status(502).json({
            error: "No se pudo comprobar la partida."
          });
        }

        if (!matches || matches.length === 0) {
          return res.status(404).json({
            error: "La partida no existe."
          });
        }

        const match = matches[0];

        if (match.created_by !== steamId) {
          return res.status(403).json({
            error: "Solo el creador puede gestionar esta partida."
          });
        }

        if (match.status !== "in_progress") {
          return res.status(400).json({
            error: "Esta partida no está en curso."
          });
        }

        const updateResponse = await supabaseRequest(
          "matches?id=eq." + matchId +
          "&created_by=eq." + steamId +
          "&status=eq.in_progress",
          {
            method: "PATCH",
            headers: {
              Prefer: "return=representation"
            },
            body: JSON.stringify({
              status: "finished",
              finished_at: new Date().toISOString()
            })
          }
        );

        const updated = await updateResponse.json();

        if (!updateResponse.ok) {
          console.error("Supabase status update error:", updated);

          return res.status(502).json({
            error: "No se pudo cerrar la partida."
          });
        }

        if (!updated || updated.length === 0) {
          return res.status(409).json({
            error: "La partida cambió de estado. Actualizá la página."
          });
        }

        return res.status(200).json({
          success: true,
          status: "finished",
          message: "¡La partida se cerró correctamente!"
        });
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

      const response = await supabaseRequest("matches", {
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
      });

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
