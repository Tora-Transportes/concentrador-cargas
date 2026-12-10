// Composicao HTTP candidata HML, sem registro de rotas, conexoes ou autenticador implicito.
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { PPOGrupoStatusController } from './PPOGrupoStatusController';
import { UseCasePPOGrupoStatus } from '../../domain/UseCasePPOGrupoStatus';
import type { AutenticacaoStatusPPO } from '../../domain/UseCasePPOGrupoStatus';
import { PPOGrupoStatusAutorizacao } from '../../domain/PPOGrupoStatusAutorizacao';
import { criarPPOGrupoStatusRepository } from '../../repositories/PPO/PPOGrupoStatusSqlExecutor';
import { PPOGrupoHistoricoStatus, PPOGrupoRelatorioAuditoria, ErroHistoricoPPO } from '../../domain/PPOGrupoHistoricoStatus';

function credencial(req: Request): string | null {
  const valor = req.headers.authorization;
  if (typeof valor !== 'string' || !valor.length || valor.length > 16384 ||
      valor.trim() !== valor || /[\x00-\x1f\x7f,]/.test(valor)) return null;
  const raw = req.rawHeaders;
  if (!Array.isArray(raw) || raw.length % 2 !== 0) return null;
  let count = 0;
  for (let i = 0; i < raw.length; i += 2) {
    if (typeof raw[i] !== 'string' || typeof raw[i + 1] !== 'string') return null;
    if (raw[i].toLowerCase() === 'authorization') {
      count++;
      if (raw[i + 1] !== valor) return null;
    }
  }
  return count === 1 ? valor : null;
}
function erroLeitura(e: unknown): {status: number; codigo: string} {
  if (e instanceof ErroHistoricoPPO) {
    switch (e.codigo) {
      case 'ENTRADA_INVALIDA': return {status:400,codigo:'ENTRADA_INVALIDA'};
      case 'IDENTIDADE_NAO_AUTENTICADA': return {status:401,codigo:'AUTENTICACAO_NECESSARIA'};
      case 'OPERACAO_NAO_AUTORIZADA': return {status:403,codigo:'OPERACAO_NAO_AUTORIZADA'};
      case 'AUTENTICACAO_NAO_CONFIRMADA':
      case 'AUTORIZACAO_NAO_CONFIRMADA': return {status:503,codigo:'SEGURANCA_INDISPONIVEL'};
      case 'HISTORICO_INDISPONIVEL': return {status:503,codigo:'HISTORICO_INDISPONIVEL'};
    }
  }
  return {status:500,codigo:'RESULTADO_NAO_CONFIRMADO'};
}
type Handler = (req: Request, res: Response) => Promise<void>;
function leitura(consultar: (entrada: unknown, contexto: unknown) => Promise<unknown>): Handler {
  return async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    const falha = (status: number, codigo: string): void => {
      if (status === 401) res.setHeader('WWW-Authenticate','Bearer');
      res.status(status).json({codigo,retryAutomatico:false});
    };
    const authorization = credencial(req);
    if (authorization === null) { falha(401,'AUTENTICACAO_NECESSARIA'); return; }
    let resultado: unknown;
    try {
      // O dominio concreto valida e projeta todos os campos de saida.
      resultado = await consultar(req.body,Object.freeze({authorization}));
    } catch (e) {
      const f = erroLeitura(e); falha(f.status,f.codigo); return;
    }
    res.status(200).json(resultado);
  };
}
export interface HandlersAdministrativosPPO {
  readonly alterarStatus: Handler;
  readonly consultarHistorico: Handler;
  readonly consultarAuditoria: Handler;
}
// Nao exporta instancia. A futura composicao real deve fornecer autenticador
// verificado e conexoes HML dedicadas; nao usar TokenAd ou TokenMiddleware.
export function criarHandlersAdministrativosPPO(autenticacao: AutenticacaoStatusPPO, usuarios: Knex, ppo: Knex, tenant: string): HandlersAdministrativosPPO {
  if (!autenticacao || typeof autenticacao.autenticar !== 'function') throw new Error('AUTENTICADOR_OBRIGATORIO');
  const autorizacao = new PPOGrupoStatusAutorizacao(usuarios,ppo,tenant);
  const repository = criarPPOGrupoStatusRepository(ppo,tenant);
  const status = new PPOGrupoStatusController(new UseCasePPOGrupoStatus(autenticacao,autorizacao,repository));
  const historico = new PPOGrupoHistoricoStatus(autenticacao,usuarios,ppo,tenant);
  const auditoria = new PPOGrupoRelatorioAuditoria(autenticacao,usuarios,ppo,tenant);
  return Object.freeze({alterarStatus:status.alterarStatus,
    consultarHistorico:leitura((entrada,contexto)=>historico.consultar(entrada,contexto)),
    consultarAuditoria:leitura((entrada,contexto)=>auditoria.consultar(entrada,contexto))});
}
