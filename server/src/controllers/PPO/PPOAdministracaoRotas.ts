// E23-B6: namespace isolado. Null = desativado, sem autenticador ou conexao.
import { Router, Request, Response } from 'express';
import type { Knex } from 'knex';
import { criarHandlersAdministrativosPPO } from './PPOAdministracaoHttp';
import { criarAutenticadorPPO } from '../../services/PPOAutenticacaoMicrosoft';
import type { ConfiguracaoAutenticacaoPPO } from '../../services/PPOAutenticacaoMicrosoft';

interface DependenciasAdministrativasPPO {
  readonly autenticacao: ConfiguracaoAutenticacaoPPO;
  readonly usuarios: Knex;
  readonly ppoDedicado: Knex;
}

// Confere a configuracao antes de qualquer acesso; a trava SQL do dominio
// continua obrigatoria. Nao reutilizar o pool legado mssqlPPO.
function conferirPpoDedicado(ppo: Knex): void {
  const p = ppo as unknown as {
    client?: { dialect?: unknown; config?: { connection?: {
      server?: unknown; database?: unknown; user?: unknown;
      options?: { encrypt?: unknown; trustServerCertificate?: unknown };
    } } };
  };
  const c = p && p.client && p.client.config && p.client.config.connection;
  if (!p || !p.client || p.client.dialect !== 'mssql' || !c ||
      typeof c.server !== 'string' || c.server.toUpperCase() !== 'DBSQL-HML02' ||
      c.database !== 'PPO' || c.user !== 'PPO_HML_E18_BACKEND' ||
      !c.options || c.options.encrypt !== true ||
      typeof c.options.trustServerCertificate !== 'boolean') {
    throw new Error('CONEXAO_ADMIN_PPO_DEDICADA_OBRIGATORIA');
  }
}

export function criarRotasAdministrativasPPO(deps: DependenciasAdministrativasPPO | null): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const indisponivel = (_req: Request, res: Response): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ codigo: 'SEGURANCA_INDISPONIVEL', retryAutomatico: false });
  };
  if (deps === null) {
    router.patch('/grupos/status', indisponivel);
    router.post('/grupos/historico', indisponivel);
    router.post('/grupos/auditoria', indisponivel);
  } else {
    conferirPpoDedicado(deps.ppoDedicado);
    const config = Object.freeze({ ...deps.autenticacao });
    const auth = criarAutenticadorPPO(config);
    const handlers = criarHandlersAdministrativosPPO(auth, deps.usuarios, deps.ppoDedicado, config.tenantId);
    router.patch('/grupos/status', handlers.alterarStatus);
    router.post('/grupos/historico', handlers.consultarHistorico);
    router.post('/grupos/auditoria', handlers.consultarAuditoria);
  }
  // Nunca encaminhar pedidos do namespace para TokenMiddleware legado.
  router.use((_req: Request, res: Response): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ codigo: 'ROTA_ADMIN_PPO_INEXISTENTE', retryAutomatico: false });
  });
  return router;
}
