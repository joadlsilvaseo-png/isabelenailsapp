import { verificarUsuario, responderFalhaAutenticacao } from "./firebaseAuthDiagnostics.js";
export { verificarUsuario };

function responder(res, status, dados) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });

  res.end(JSON.stringify(dados));
}

export async function registrarInscricaoPush(req, res, pool) {
  let firebaseUid;

  try {
    firebaseUid = await verificarUsuario(req);
  } catch (falhaAuth) {
    responderFalhaAutenticacao(responder, res, falhaAuth, "Usuario nao autenticado");
    return;
  }

  let corpo = "";

  try {
    for await (const parte of req) {
      corpo += parte.toString("utf8");

      if (Buffer.byteLength(corpo, "utf8") > 16384) {
        responder(res, 413, {
          erro: "Dados excedem o limite permitido",
        });
        return;
      }
    }
  } catch (erro) {
    responder(res, 400, {
      erro: "Falha na leitura dos dados",
    });
    return;
  }

  let subscription;

  try {
    subscription = JSON.parse(corpo);
  } catch (erro) {
    responder(res, 400, {
      erro: "JSON invalido",
    });
    return;
  }

  const endpoint = subscription?.endpoint;
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;

  const base64url = /^[A-Za-z0-9_-]+={0,2}$/;

  let endpointUrl;

  try {
    endpointUrl = new URL(endpoint);
  } catch (erro) {
    responder(res, 400, {
      erro: "Endpoint invalido",
    });
    return;
  }

  if (
    typeof endpoint !== "string" ||
    endpoint.length > 2048 ||
    endpointUrl.protocol !== "https:" ||
    endpointUrl.username ||
    endpointUrl.password ||
    typeof p256dh !== "string" ||
    p256dh.length < 80 ||
    p256dh.length > 128 ||
    !base64url.test(p256dh) ||
    typeof auth !== "string" ||
    auth.length < 16 ||
    auth.length > 64 ||
    !base64url.test(auth)
  ) {
    responder(res, 400, {
      erro: "Inscricao Push invalida",
    });
    return;
  }

  try {
    await pool.query(
      `
      INSERT INTO public.push_subscriptions
        (firebase_uid, endpoint, p256dh, auth, dispositivo)
      VALUES ($1, $2, $3, $4, $5)

      ON CONFLICT (endpoint)
      DO UPDATE SET
        firebase_uid = EXCLUDED.firebase_uid,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        dispositivo = EXCLUDED.dispositivo,
        atualizado_em = CURRENT_TIMESTAMP
      `,
      [
        firebaseUid,
        endpoint,
        p256dh,
        auth,
        String(req.headers["user-agent"] || "").slice(0, 180),
      ],
    );

    responder(res, 201, {
      registrado: true,
      mensagem: "Dispositivo registrado com sucesso",
    });
  } catch (erro) {
    console.error("Erro ao registrar Push:", erro.message);

    responder(res, 500, {
      erro: "Falha ao registrar dispositivo",
    });
  }
}
