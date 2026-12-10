// E23-B9. Configuracao explicita de HML; desligada por padrao.
import knex from 'knex';
import type { Knex } from 'knex';
import { hostname } from 'os';
import { criarRotasAdministrativasPPO } from './PPOAdministracaoRotas';
import type { ConfiguracaoAutenticacaoPPO } from '../../services/PPOAutenticacaoMicrosoft';

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const zero = '00000000-0000-0000-0000-000000000000';
const graph = ['00000002-0000-0000-c000-000000000000', '00000003-0000-0000-c000-000000000000'];
function id(v: string | undefined): v is string {
  return typeof v === 'string' && guid.test(v) && v !== zero && graph.indexOf(v.toLowerCase()) === -1;
}
export function configuracaoPPOHml(env: NodeJS.ProcessEnv, maquina: string): ConfiguracaoAutenticacaoPPO | null {
  if (env.PPO_ADMIN_HML_ENABLED !== 'true' || maquina.toUpperCase().split('.')[0] !== 'WEBDEV01' ||
      env.NODE_ENV === 'development' || (env.BASE_URL && env.BASE_URL !== '/') ||
      env.PORT !== '4011') return null;
  const tenant = env.PPO_ADMIN_TENANT_ID;
  const cliente = env.PPO_ADMIN_CLIENT_ID;
  const recurso = env.PPO_ADMIN_API_ID;
  const audience = env.PPO_ADMIN_AUDIENCE;
  const modo = env.PPO_ADMIN_AUTH_MODE;
  if (!id(tenant) || !id(cliente) || !id(recurso)) return null;
  if (modo === 'TOKEN_SELF') {
    // Sem inferencia automatica e sem fallback. GUID exato da aplicacao existente.
    if (recurso !== cliente.toLowerCase() || audience !== recurso) return null;
    return Object.freeze({ ambiente: 'HML', tenantId: tenant.toLowerCase(), clientId: cliente.toLowerCase(),
      audiencia: audience, escopo: 'User.Read', modo: 'TOKEN_SELF' });
  }
  if (modo !== undefined && modo !== 'API_DEDICADA') return null;
  if (recurso.toLowerCase() === cliente.toLowerCase() ||
      typeof audience !== 'string' || (audience !== recurso && audience !== `api://${recurso}`)) return null;
  return Object.freeze({ ambiente: 'HML', tenantId: tenant.toLowerCase(), clientId: cliente.toLowerCase(),
    audiencia: audience, escopo: 'PPO.Admin.Access' });
}
// Nao abre conexao no startup: pool min=0. Nenhuma senha ou erro bruto em logs.
// E23-B16: entrega bloqueada ate aprovacao explicita da politica operacional.
const LIBERACAO_OPERACIONAL_PPO: boolean = false;
export function comporRotasAdministrativasPPO(usuarios: Knex) {
  if (!LIBERACAO_OPERACIONAL_PPO) return criarRotasAdministrativasPPO(null);
  const auth = configuracaoPPOHml(process.env, hostname());
  const senha = process.env.PPO_ADMIN_SQL_PASSWORD;
  if (!auth || typeof senha !== 'string' || senha.trim().length === 0) return criarRotasAdministrativasPPO(null);
  let dedicado: Knex | undefined;
  try {
    dedicado = knex({client: 'mssql', connection: {
      server: 'DBSQL-HML02', database: 'PPO', user: 'PPO_HML_E18_BACKEND', password: senha,
      options: { encrypt: true, enableArithAbort: true, trustServerCertificate: true },
    }, pool: { min: 0, max: 2 }, acquireConnectionTimeout: 10000, debug: false });
    return criarRotasAdministrativasPPO({ autenticacao: auth, usuarios, ppoDedicado: dedicado });
  } catch (_) {
    if (dedicado) void dedicado.destroy().catch(() => undefined);
    console.warn('PPO_ADMIN_HML_CONFIGURACAO_INDISPONIVEL');
    return criarRotasAdministrativasPPO(null);
  }
}
