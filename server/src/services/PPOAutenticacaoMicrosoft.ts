// E23-B5: candidato HML, sem instancia, sem rotas, sem configuracao ambiente.
// E23-B10: dois perfis explicitos. TOKEN_SELF autentica somente a identidade
// do proprio aplicativo. Nao concede permissao administrativa; Oracle + SQL obrigatorios.
import { createPublicKey, KeyObject } from 'crypto';
import { get } from 'https';
import type { AutenticacaoStatusPPO } from '../domain/UseCasePPOGrupoStatus';
import type { IdentidadeOperadorPPO } from '../repositories/PPO/PPOGrupoStatusRepository';

const ESCOPO = 'PPO.Admin.Access';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = '00000000-0000-0000-0000-000000000000';
const GRAPH = new Set(['00000002-0000-0000-c000-000000000000','00000003-0000-0000-c000-000000000000']);
const HOST = 'login.microsoftonline.com';
const TTL = 15 * 60 * 1000;
const COOLDOWN = 30 * 1000;
const MAX_BYTES = 1024 * 1024;
const ERRO = 'METADADOS_MICROSOFT_INDISPONIVEIS';

type Obj = Record<string, unknown>;
type LeitorJson = (url: string) => Promise<unknown>;
// Contrato minimo da dependencia jsonwebtoken 9.0.3, declarada no pacote.
// O modulo nao implementa a verificacao JWS: ela pertence a essa biblioteca.
type Jwt = {
  decode(token: string, options: { complete: true }): unknown;
  verify(token: string, key: KeyObject, options: {
    algorithms: ['RS256']; issuer: string; audience: string; clockTolerance: number;
  }): unknown;
};
export interface ConfiguracaoAutenticacaoPPO {
  readonly ambiente: 'HML';
  readonly tenantId: string;
  readonly clientId: string;
  readonly audiencia: string;
  readonly escopo: 'PPO.Admin.Access' | 'User.Read';
  readonly modo?: 'TOKEN_SELF';
}
function obj(x: unknown): x is Obj {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}
function guid(x: unknown): x is string {
  return typeof x === 'string' && GUID.test(x) && x.toLowerCase() !== ZERO;
}
function texto(x: unknown, max: number): x is string {
  return typeof x === 'string' && x.length <= max && x.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(x);
}
function kid(x: unknown): x is string {
  return typeof x === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(x);
}
function num(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
}
function falha(): Error { return new Error(ERRO); }
function lerJsonMicrosoft(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let terminado = false;
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== HOST || u.port || u.username || u.password || u.hash || u.search) {
      reject(falha()); return;
    }
    const concluir = (erro: boolean, valor?: unknown): void => {
      if (terminado) return;
      terminado = true;
      clearTimeout(timer);
      if (erro) reject(falha()); else resolve(valor);
    };
    const req = get(u, { rejectUnauthorized: true, agent: false, headers: { Accept: 'application/json' } }, res => {
      if (res.statusCode !== 200) { res.destroy(); concluir(true); return; } // Sem redirects.
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (data: Buffer) => {
        total += data.length;
        if (total > MAX_BYTES) { res.destroy(); concluir(true); return; }
        chunks.push(data);
      });
      res.on('end', () => {
        try { concluir(false, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (_) { concluir(true); }
      });
      res.on('error', () => concluir(true));
      res.on('aborted', () => concluir(true));
    });
    const timer = setTimeout(() => { req.destroy(); concluir(true); }, 5000);
    req.on('error', () => concluir(true));
  });
}

// O leitor injetavel existe apenas para testes; a composicao real usa a funcao
// exportada criarAutenticadorPPO, que fixa HTTPS e o host Microsoft.
export function criarAutenticadorPPOComLeitor(
  config: ConfiguracaoAutenticacaoPPO, lerJson: LeitorJson
): AutenticacaoStatusPPO {
  if (!config || config.ambiente !== 'HML' || !guid(config.tenantId) || !guid(config.clientId) ||
      typeof config.audiencia !== 'string' || typeof lerJson !== 'function') {
    throw new Error('CONFIG_AUTENTICACAO_PPO_INVALIDA');
  }
  const recurso = config.audiencia.replace(/^api:\/\//, '');
  if (!guid(recurso) || GRAPH.has(recurso.toLowerCase())) throw new Error('AUDIENCIA_PPO_INVALIDA');
  const tenant = config.tenantId.toLowerCase();
  const client = config.clientId.toLowerCase();
  const audience = config.audiencia;
  const self = config.modo === 'TOKEN_SELF';
  if (GRAPH.has(client) || (self
      ? config.escopo !== 'User.Read' || audience !== client
      : config.modo !== undefined || config.escopo !== ESCOPO || recurso.toLowerCase() === client)) {
    throw new Error('PERFIL_AUTENTICACAO_PPO_INVALIDO');
  }
  const scopeValido = (p: Obj): boolean => self
    ? p.scp === 'User.Read' && p.nonce === undefined
    : typeof p.scp === 'string' && p.scp.split(' ').includes(ESCOPO);
  const issuer = `https://sts.windows.net/${tenant}/`;
  const metadataUrl = `https://${HOST}/${tenant}/.well-known/openid-configuration`;
  const jwksUrls = new Set([`https://${HOST}/${tenant}/discovery/keys`, `https://${HOST}/common/discovery/keys`]);
  const jwt = require('jsonwebtoken') as Jwt;
  let cache = new Map<string, KeyObject>();
  let validade = 0;
  let ultimaTentativa = -Infinity;
  let emCurso: Promise<void> | null = null;

  async function atualizar(): Promise<void> {
    const metadata = await lerJson(metadataUrl);
    if (!obj(metadata) || metadata.issuer !== issuer || typeof metadata.jwks_uri !== 'string' ||
        !jwksUrls.has(metadata.jwks_uri)) throw falha();
    const jwks = await lerJson(metadata.jwks_uri);
    if (!obj(jwks) || !Array.isArray(jwks.keys) || jwks.keys.length > 100) throw falha();
    const novas = new Map<string, KeyObject>();
    for (const k of jwks.keys) {
      if (!obj(k) || !kid(k.kid) || k.kty !== 'RSA' || k.use !== 'sig' ||
          (k.alg !== undefined && k.alg !== 'RS256') ||
          (k.key_ops !== undefined && (!Array.isArray(k.key_ops) || !k.key_ops.includes('verify'))) ||
          (k.issuer !== undefined && k.issuer !== issuer && k.issuer !== 'https://sts.windows.net/{tenantid}/') ||
          typeof k.n !== 'string' || !/^[A-Za-z0-9_-]{1,1500}$/.test(k.n) ||
          typeof k.e !== 'string' || !/^[A-Za-z0-9_-]{1,16}$/.test(k.e)) continue;
      if (novas.has(k.kid)) throw falha();
      let key: KeyObject;
      try { key = createPublicKey({ key: { kty: 'RSA', n: k.n, e: k.e }, format: 'jwk' }); }
      catch (_) { throw falha(); }
      const bits = key.asymmetricKeyDetails?.modulusLength;
      if (key.asymmetricKeyType !== 'rsa' || !bits || bits < 2048 || bits > 8192) continue;
      novas.set(k.kid, key);
    }
    if (!novas.size) throw falha();
    cache = novas;
    validade = Date.now() + TTL;
  }
  async function chave(id: string): Promise<KeyObject | null> {
    const agora = Date.now();
    if (agora < validade && cache.has(id)) return cache.get(id)!;
    if (!emCurso && agora - ultimaTentativa >= COOLDOWN) {
      ultimaTentativa = agora;
      emCurso = atualizar().finally(() => { emCurso = null; });
    }
    if (emCurso) await emCurso;
    if (Date.now() >= validade) throw falha(); // Sem fallback a chave expirada.
    return cache.get(id) || null;
  }
  function claimsValidas(p: unknown): p is Obj {
    if (!obj(p) || p.ver !== '1.0' || p.aud !== audience || p.iss !== issuer ||
        !guid(p.tid) || p.tid.toLowerCase() !== tenant || !guid(p.appid) || p.appid.toLowerCase() !== client ||
        p.appidacr !== '0' || (p.idtyp !== undefined && p.idtyp !== 'user') ||
        !scopeValido(p) ||
        !guid(p.oid) || !texto(p.name, 255) || !texto(p.sub, 255) ||
        !num(p.exp) || !num(p.nbf) || !num(p.iat)) return false;
    const now = Math.floor(Date.now() / 1000);
    return p.exp > now && p.nbf <= now && p.iat <= now && p.iat < p.exp && p.nbf < p.exp;
  }
  return Object.freeze({
    async autenticar(contexto: unknown): Promise<IdentidadeOperadorPPO | null> {
      if (!obj(contexto) || typeof contexto.authorization !== 'string' || contexto.authorization.length > 16384) return null;
      const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(contexto.authorization);
      if (!match || match[0] !== contexto.authorization) return null;
      const token = match[1];
      let decoded: unknown;
      try { decoded = jwt.decode(token, { complete: true }); } catch (_) { return null; }
      // Dados nao verificados servem exclusivamente para rejeicao e selecao de kid.
      if (!obj(decoded) || !obj(decoded.header) || decoded.header.alg !== 'RS256' ||
          !kid(decoded.header.kid) || decoded.header.crit !== undefined || decoded.header.jku !== undefined ||
          decoded.header.jwk !== undefined || decoded.header.x5u !== undefined || !claimsValidas(decoded.payload)) return null;
      const key = await chave(decoded.header.kid); // Falhas de rede propagam erro generico (503 no dominio).
      if (!key) return null;
      let verified: unknown;
      try { verified = jwt.verify(token, key, { algorithms: ['RS256'], audience, issuer, clockTolerance: 0 }); }
      catch (_) { return null; }
      if (!claimsValidas(verified) || !guid(verified.oid) || !texto(verified.name, 255)) return null;
      return Object.freeze({ oid: verified.oid.toLowerCase(), nome: verified.name.trim() });
    }
  });
}
export function criarAutenticadorPPO(config: ConfiguracaoAutenticacaoPPO): AutenticacaoStatusPPO {
  return criarAutenticadorPPOComLeitor(config, lerJsonMicrosoft);
}
