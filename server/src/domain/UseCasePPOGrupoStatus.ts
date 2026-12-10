// HML: portas obrigatorias, sem autenticacao, autorizacao ou conexao real neste modulo.
import {
  AlterarStatusGrupo, IdentidadeOperadorPPO, ResultadoStatusGrupo,
  ErroStatusGrupoPPO, PPOGrupoStatusRepository, versaoStatusValida
} from '../repositories/PPO/PPOGrupoStatusRepository';

export const PERMISSAO_ALTERAR_STATUS_PPO = 'PPO_GRUPO_ALTERAR_STATUS';

export interface AutenticacaoStatusPPO {
  // Deve validar a credencial/sessao no servidor. Nunca confiar em claims apenas decodificados.
  autenticar(contexto: unknown): Promise<IdentidadeOperadorPPO | null>;
}
export interface AutorizacaoStatusPPO {
  // Deve consultar a permissao exata e o escopo do grupo segundo a politica vigente.
  autorizar(oid: string, permissao: typeof PERMISSAO_ALTERAR_STATUS_PPO,
            grupoId: number): Promise<boolean>;
}

function registro(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}
function exato(v: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(v).length === keys.length && keys.every(k =>
    Object.prototype.hasOwnProperty.call(v, k));
}
function texto(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 &&
    v.trim().length <= max && v.indexOf('\u0000') < 0;
}
function validarEntrada(v: unknown): AlterarStatusGrupo {
  if (!registro(v) || !exato(v, ['grupoId','statusEsperado','versaoEsperada','novoStatus','motivo'])) {
    throw new ErroStatusGrupoPPO('ENTRADA_INVALIDA');
  }
  const { grupoId, statusEsperado, versaoEsperada, novoStatus, motivo } = v;
  if (typeof grupoId !== 'number' || !Number.isInteger(grupoId) || grupoId <= 0 || grupoId > 2147483647 ||
      (statusEsperado !== 0 && statusEsperado !== 1) || (novoStatus !== 0 && novoStatus !== 1) ||
      !versaoStatusValida(versaoEsperada) || !texto(motivo, 500)) {
    throw new ErroStatusGrupoPPO('ENTRADA_INVALIDA');
  }
  return { grupoId, statusEsperado, versaoEsperada, novoStatus, motivo: motivo.trim() };
}
function validarIdentidade(v: unknown): IdentidadeOperadorPPO {
  if (!registro(v) || !exato(v, ['oid','nome'])) throw new ErroStatusGrupoPPO('IDENTIDADE_NAO_AUTENTICADA');
  const { oid, nome } = v;
  if (typeof oid !== 'string' || oid.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(oid) ||
      oid === '00000000-0000-0000-0000-000000000000' || !texto(nome, 255)) {
    throw new ErroStatusGrupoPPO('IDENTIDADE_NAO_AUTENTICADA');
  }
  return { oid: oid.toLowerCase(), nome: nome.trim() };
}

export class UseCasePPOGrupoStatus {
  constructor(private readonly autenticacao: AutenticacaoStatusPPO,
              private readonly autorizacao: AutorizacaoStatusPPO,
              private readonly repository: Pick<PPOGrupoStatusRepository, 'alterarStatus'>) {
    if (!autenticacao || typeof autenticacao.autenticar !== 'function' ||
        !autorizacao || typeof autorizacao.autorizar !== 'function' ||
        !repository || typeof repository.alterarStatus !== 'function') {
      throw new Error('DEPENDENCIAS_STATUS_PPO_INVALIDAS');
    }
  }
  async executar(entrada: unknown, contextoAutenticacao: unknown): Promise<ResultadoStatusGrupo> {
    // Copia validada antes dos awaits; OID/nome nunca vem do payload.
    const dados = validarEntrada(entrada);
    let identidade: unknown;
    try {
      identidade = await this.autenticacao.autenticar(contextoAutenticacao);
    } catch (_) {
      throw new ErroStatusGrupoPPO('AUTENTICACAO_NAO_CONFIRMADA');
    }
    const operador = validarIdentidade(identidade);
    let autorizado: unknown;
    try {
      autorizado = await this.autorizacao.autorizar(operador.oid, PERMISSAO_ALTERAR_STATUS_PPO, dados.grupoId);
    } catch (_) {
      throw new ErroStatusGrupoPPO('AUTORIZACAO_NAO_CONFIRMADA');
    }
    if (autorizado !== true) throw new ErroStatusGrupoPPO('OPERACAO_NAO_AUTORIZADA');
    // Sem fallback ou retry, inclusive quando o resultado financeiro for desconhecido.
    return this.repository.alterarStatus(dados, operador);
  }
}
