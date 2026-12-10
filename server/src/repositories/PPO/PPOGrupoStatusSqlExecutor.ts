// Composicao HML candidata. Nao importa a configuracao de banco em runtime.
import type { mssqlPPO } from '../../database';
import { PPOGrupoStatusRepository } from './PPOGrupoStatusRepository';

type ConexaoPPO = typeof mssqlPPO;

function confirmarConexao(conexao: ConexaoPPO): void {
  const c = conexao as unknown as {
    raw?: unknown;
    isTransaction?: unknown;
    client?: { dialect?: unknown; transacting?: unknown };
  } | null | undefined;
  if (!c || typeof c.raw !== 'function' || !c.client ||
      c.client.dialect !== 'mssql' || c.isTransaction === true ||
      c.client.transacting === true) {
    throw new Error('CONEXAO_PPO_INCOMPATIVEL');
  }
}

// O futuro ponto de composicao deve fornecer a instancia mssqlPPO,
// nunca a conexao de leitura, uma transacao ou uma conexao Oracle.
// O repository preserva a trava SQL de servidor/maquina/banco.
export function criarPPOGrupoStatusRepository(
  conexao: ConexaoPPO, tenant: string
): PPOGrupoStatusRepository {
  confirmarConexao(conexao);
  return new PPOGrupoStatusRepository({
    raw(sql, bindings) {
      confirmarConexao(conexao);
      return conexao.raw(sql, bindings).debug(false);
    }
  }, tenant);
}
