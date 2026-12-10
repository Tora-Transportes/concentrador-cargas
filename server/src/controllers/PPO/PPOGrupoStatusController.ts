// Componente local HML: sem rotas, instancias ou autenticador implicito.
import type { Request, Response } from 'express';
import type { UseCasePPOGrupoStatus } from '../../domain/UseCasePPOGrupoStatus';
import { ErroStatusGrupoPPO, versaoStatusValida } from '../../repositories/PPO/PPOGrupoStatusRepository';

export interface ContextoHttpStatusPPO {
  readonly authorization: string;
}

type FalhaHttp = { status: number; codigo: string };
function falha(e: unknown): FalhaHttp {
  if (e instanceof ErroStatusGrupoPPO) {
    switch (e.codigo) {
      case 'ENTRADA_INVALIDA': return { status: 400, codigo: 'ENTRADA_INVALIDA' };
      case 'IDENTIDADE_NAO_AUTENTICADA': return { status: 401, codigo: 'AUTENTICACAO_NECESSARIA' };
      case 'OPERACAO_NAO_AUTORIZADA': return { status: 403, codigo: 'OPERACAO_NAO_AUTORIZADA' };
      case 'AUTENTICACAO_NAO_CONFIRMADA':
      case 'AUTORIZACAO_NAO_CONFIRMADA': return { status: 503, codigo: 'SEGURANCA_INDISPONIVEL' };
      case 'ROTINA_SQL_REJEITADA':
        switch (e.codigoSql) {
          case 52620: return { status: 403, codigo: 'OPERACAO_NAO_AUTORIZADA' };
          case 52612: return { status: 409, codigo: 'GRUPO_OU_DEPENDENCIAS_DIVERGENTES' };
          case 51326: return { status: 404, codigo: 'GRUPO_INDISPONIVEL' };
          case 51327:
          case 51420: return { status: 409, codigo: 'STATUS_DESATUALIZADO' };
          case 51328: return { status: 409, codigo: 'GRUPO_POSSUI_VINCULOS_ATIVOS' };
          case 51717: return { status: 409, codigo: 'LIMITE_VERSIONAMENTO_ATINGIDO' };
          case 51840: return { status: 503, codigo: 'ROTINA_NAO_LIBERADA' };
        }
        break;
      case 'RESULTADO_SQL_NAO_CONFIRMADO':
      case 'RETORNO_SQL_INVALIDO': break;
    }
  }
  // Nao presumir rollback, nem sugerir retry apos falha desconhecida.
  return { status: 500, codigo: 'RESULTADO_NAO_CONFIRMADO' };
}

function credencial(req: Request): string | null {
  const valor = req.headers.authorization;
  if (typeof valor !== 'string' || valor.length === 0 || valor.length > 16384 ||
      valor.trim() !== valor || /[\x00-\x1f\x7f,]/.test(valor)) return null;
  // Node pode descartar headers Authorization duplicados em req.headers.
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

export class PPOGrupoStatusController {
  constructor(private readonly usecase: Pick<UseCasePPOGrupoStatus, 'executar'>) {
    if (!usecase || typeof usecase.executar !== 'function') throw new Error('USECASE_STATUS_PPO_OBRIGATORIO');
  }
  // Arrow function preserva this quando futuramente registrada como handler.
  alterarStatus = async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const responderFalha = (f: FalhaHttp): void => {
      // Desafio Bearer proposto; validacao criptografica pertence ao autenticador futuro.
      if (f.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(f.status).json({ codigo: f.codigo, retryAutomatico: false });
    };
    const authorization = credencial(req);
    if (authorization === null) {
      responderFalha({ status: 401, codigo: 'AUTENTICACAO_NECESSARIA' });
      return;
    }
    const contexto: ContextoHttpStatusPPO = Object.freeze({ authorization });
    let resultado: unknown;
    try {
      // Payload integral: nao descartar campos extras que o UseCase deve rejeitar.
      resultado = await this.usecase.executar(req.body, contexto);
      if (!resultado || typeof resultado !== 'object' || Array.isArray(resultado)) {
        throw new ErroStatusGrupoPPO('RETORNO_SQL_INVALIDO');
      }
      const r = resultado as Record<string, unknown>;
      if (Object.keys(r).length !== 3 || !['alterado','ativo','status_versao'].every(k =>
        Object.prototype.hasOwnProperty.call(r, k)) || typeof r.alterado !== 'boolean' ||
        typeof r.ativo !== 'boolean' || !versaoStatusValida(r.status_versao)) {
        throw new ErroStatusGrupoPPO('RETORNO_SQL_INVALIDO');
      }
      resultado = { alterado: r.alterado, ativo: r.ativo, status_versao: r.status_versao };
    } catch (e) {
      responderFalha(falha(e));
      return;
    }
    res.status(200).json(resultado);
  };
}
