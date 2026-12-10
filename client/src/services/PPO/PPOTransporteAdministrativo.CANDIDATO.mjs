// E22-C CANDIDATO HML. NAO PUBLICAR. No default network or identity provider.
const routes = Object.freeze({
  status: ["PATCH", "/ppo/admin/grupos/status"],
  historico: ["POST", "/ppo/admin/grupos/historico"],
  auditoria: ["POST", "/ppo/admin/grupos/auditoria"],
});
const own = (x, keys) =>
  x !== null &&
  typeof x === "object" &&
  !Array.isArray(x) &&
  Object.keys(x).length === keys.length &&
  keys.every((k) => Object.prototype.hasOwnProperty.call(x, k));
const id = (x) => Number.isInteger(x) && x > 0 && x <= 2147483647;
const ver = (x) =>
  typeof x === "string" &&
  /^(0|[1-9][0-9]{0,18})$/.test(x) &&
  (x.length < 19 || x <= "9223372036854775807");
const cursor = (x) => x === null || ver(x);
const bit = (x) => x === 0 || x === 1;
const txt = (x, n) =>
  typeof x === "string" &&
  x.trim().length > 0 &&
  x.length <= n &&
  !x.includes("\0");
const hist = (x) =>
  own(x, ["grupoId", "antesDaVersao"]) &&
  id(x.grupoId) &&
  cursor(x.antesDaVersao);
const less = (a, b) => a.length < b.length || (a.length === b.length && a < b);
function input(kind, x) {
  if (kind === "status")
    return (
      own(x, [
        "grupoId",
        "statusEsperado",
        "versaoEsperada",
        "novoStatus",
        "motivo",
      ]) &&
      id(x.grupoId) &&
      bit(x.statusEsperado) &&
      bit(x.novoStatus) &&
      x.novoStatus !== x.statusEsperado &&
      ver(x.versaoEsperada) &&
      txt(x.motivo, 500) &&
      x.motivo.trim() === x.motivo
    );
  if (kind === "historico") return hist(x);
  return (
    own(x, ["grupos"]) &&
    Array.isArray(x.grupos) &&
    x.grupos.length >= 1 &&
    x.grupos.length <= 10 &&
    Array.from(x.grupos).every(hist) &&
    new Set(x.grupos.map((g) => g.grupoId)).size === x.grupos.length
  );
}
function page(x, g, report) {
  if (
    !own(
      x,
      report
        ? ["grupoId", "eventos", "proximaVersao"]
        : ["eventos", "proximaVersao"]
    ) ||
    (report && x.grupoId !== g.grupoId) ||
    !Array.isArray(x.eventos) ||
    x.eventos.length > 50 ||
    !cursor(x.proximaVersao)
  )
    return false;
  let before = g.antesDaVersao;
  for (const e of x.eventos) {
    if (
      !own(e, [
        "grupo_id",
        "grupo_nome",
        "status_anterior",
        "status_novo",
        "versao_anterior",
        "versao_nova",
        "usuario_nome",
        "motivo",
        "data_utc",
      ]) ||
      e.grupo_id !== g.grupoId ||
      !txt(e.grupo_nome, 255) ||
      !txt(e.usuario_nome, 255) ||
      !txt(e.motivo, 500) ||
      typeof e.status_anterior !== "boolean" ||
      typeof e.status_novo !== "boolean" ||
      e.status_anterior === e.status_novo ||
      !ver(e.versao_anterior) ||
      !ver(e.versao_nova) ||
      String(BigInt(e.versao_anterior) + 1n) !== e.versao_nova ||
      (before !== null && !less(e.versao_nova, before)) ||
      typeof e.data_utc !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(
        e.data_utc
      ) ||
      !Number.isFinite(Date.parse(e.data_utc))
    )
      return false;
    before = e.versao_nova;
  }
  return (
    x.proximaVersao === null ||
    (x.eventos.length === 50 && x.proximaVersao === before)
  );
}
function output(kind, x, p) {
  if (kind === "status")
    return (
      own(x, ["alterado", "ativo", "status_versao"]) &&
      typeof x.alterado === "boolean" &&
      x.ativo === (p.novoStatus === 1) &&
      ver(x.status_versao) &&
      x.status_versao ===
        (x.alterado ? String(BigInt(p.versaoEsperada) + 1n) : p.versaoEsperada)
    );
  if (kind === "historico") return page(x, p, false);
  return (
    own(x, ["grupos"]) &&
    Array.isArray(x.grupos) &&
    x.grupos.length === p.grupos.length &&
    p.grupos.every((g, i) => page(x.grupos[i], g, true))
  );
}
const failure = (code, status = 0) =>
  Object.freeze({
    ok: false,
    codigo: code,
    http: status,
    retryAutomatico: false,
  });
const codes = {
  400: "ENTRADA_INVALIDA",
  401: "AUTENTICACAO_NECESSARIA",
  403: "OPERACAO_NAO_AUTORIZADA",
  404: "RECURSO_NAO_ENCONTRADO",
  409: "CONFLITO_RECARREGAR",
  413: "ENTRADA_INVALIDA",
  415: "ENTRADA_INVALIDA",
  503: "SERVICO_INDISPONIVEL",
};

const graph =
  /^(?:https?:\/\/graph\.microsoft\.com(?:\/.*)?|00000003-0000-0000-c000-000000000000)$/i;
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function configuration(c) {
  if (!c || c.enabled !== true || c.environment !== "HML") return null;
  if (
    ![c.origin, c.resource, c.audience, c.tenant, c.scope].every(
      (v) => typeof v === "string" && v.length > 0 && v.trim() === v
    )
  )
    return null;
  if (
    graph.test(c.resource) ||
    graph.test(c.audience) ||
    !guid.test(c.tenant) ||
    /\s/.test(c.scope)
  )
    return null;
  try {
    const u = new URL(c.origin);
    if (
      u.protocol !== "https:" ||
      u.origin !== c.origin ||
      u.username ||
      u.password
    )
      return null;
    return Object.freeze({
      origin: u.origin,
      resource: c.resource,
      audience: c.audience,
      tenant: c.tenant.toLowerCase(),
      scope: c.scope,
    });
  } catch (_) {
    return null;
  }
}
// Unverified claims are a local rejection filter ONLY, never authorization.
function acceptable(token, c, now) {
  try {
    if (
      typeof token !== "string" ||
      token.length > 16377 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      return false;
    const seg = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(seg), (ch) => ch.charCodeAt(0));
    const p = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
    return (
      p &&
      p.aud === c.audience &&
      typeof p.tid === "string" &&
      p.tid.toLowerCase() === c.tenant &&
      typeof p.scp === "string" &&
      p.scp.split(/ +/).includes(c.scope) &&
      typeof p.exp === "number" &&
      Number.isFinite(p.exp) &&
      p.exp > now + 30 &&
      (p.nbf === undefined ||
        (typeof p.nbf === "number" && Number.isFinite(p.nbf) && p.nbf <= now))
    );
  } catch (_) {
    return false;
  }
}
function deadline(fn, ms, onTimeout) {
  let timer;
  return Promise.race([
    Promise.resolve().then(fn),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        try {
          if (onTimeout) onTimeout();
        } finally {
          reject(new Error("TIMEOUT"));
        }
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
// acquireAccessToken(resource) and fetchImpl MUST be supplied explicitly.
// No ADAL/Graph fallback, default fetch, route registration, or runtime configuration here.
export function criarTransporteAdministrativoPPO({
  config,
  acquireAccessToken,
  fetchImpl,
  timeoutMs = 15000,
} = {}) {
  const c = configuration(config);
  if (
    !c ||
    typeof acquireAccessToken !== "function" ||
    typeof fetchImpl !== "function" ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000
  )
    return null;
  async function execute(kind, payload) {
    let p;
    try {
      if (!input(kind, payload)) return failure("ENTRADA_INVALIDA");
      p = JSON.parse(JSON.stringify(payload));
      if (!input(kind, p)) return failure("ENTRADA_INVALIDA");
    } catch (_) {
      return failure("ENTRADA_INVALIDA");
    }
    let token;
    try {
      token = await deadline(() => acquireAccessToken(c.resource), timeoutMs);
    } catch (_) {
      return failure("AUTENTICACAO_NECESSARIA");
    }
    if (!acceptable(token, c, Date.now() / 1000))
      return failure("AUTENTICACAO_NECESSARIA");
    const controller = new AbortController();
    try {
      return await deadline(
        async () => {
          const r = await fetchImpl(c.origin + routes[kind][1], {
            method: routes[kind][0],
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify(p),
            redirect: "error",
            credentials: "omit",
            cache: "no-store",
            mode: "cors",
            signal: controller.signal,
          });
          if (!r || r.redirected || !Number.isInteger(r.status))
            return failure("RESULTADO_NAO_CONFIRMADO");
          if (r.status !== 200)
            return failure(
              codes[r.status] || "RESULTADO_NAO_CONFIRMADO",
              r.status
            );
          try {
            if (
              !r.headers ||
              !/^application\/json(?:\s*;|\s*$)/i.test(
                r.headers.get("content-type") || ""
              )
            )
              return failure("RESULTADO_NAO_CONFIRMADO", 200);
            const data = await r.json();
            if (!output(kind, data, p))
              return failure("RESULTADO_NAO_CONFIRMADO", 200);
            return { ok: true, data };
          } catch (_) {
            return failure("RESULTADO_NAO_CONFIRMADO", 200);
          }
        },
        timeoutMs,
        () => controller.abort()
      );
    } catch (_) {
      return failure(
        kind === "status"
          ? "RESULTADO_NAO_CONFIRMADO"
          : "COMUNICACAO_INDISPONIVEL"
      );
    }
  }
  return Object.freeze({
    alterarStatus: (p) => execute("status", p),
    consultarHistorico: (p) => execute("historico", p),
    consultarAuditoria: (p) => execute("auditoria", p),
  });
}
