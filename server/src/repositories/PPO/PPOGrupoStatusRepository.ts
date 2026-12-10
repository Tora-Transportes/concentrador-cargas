import { tenantPPO, GRUPO_HML_PPO, SQL_GUARDA_PPO } from './PPOContratoSqlHml';
// Integracao candidata HML. Sem instancia, rotas ou conexoes neste modulo.
export interface AlterarStatusGrupo {
  grupoId: number;
  statusEsperado: 0 | 1;
  versaoEsperada: string;
  novoStatus: 0 | 1;
  motivo: string;
}

// O chamador futuro DEVE obter estes dados da identidade autenticada.
// Esta interface nao realiza autenticacao nem concede autorizacao.
export interface IdentidadeOperadorPPO {
  oid: string;
  nome: string;
}

export interface ResultadoStatusGrupo {
  alterado: boolean;
  ativo: boolean;
  status_versao: string;
}

export interface ExecutorSqlPPO {
  raw(sql: string, bindings: Array<string | number>): PromiseLike<unknown>;
}

export class ErroStatusGrupoPPO extends Error {
  constructor(public readonly codigo: string,
              public readonly codigoSql?: number) {
    super(codigo);
    this.name = 'ErroStatusGrupoPPO';
    Object.setPrototypeOf(this, ErroStatusGrupoPPO.prototype);
  }
}

const MAX = '9223372036854775807';

export function versaoStatusValida(v: unknown): v is string {
  return typeof v === 'string' && v.trim() === v &&
    /^(0|[1-9][0-9]{0,18})$/.test(v) &&
    (v.length < 19 || v <= MAX);
}

function incrementar(v: string): string {
  const digitos = v.split('');
  for (let i = digitos.length - 1; i >= 0; i--) {
    if (digitos[i] !== '9') {
      digitos[i] = String(Number(digitos[i]) + 1);
      return digitos.join('');
    }
    digitos[i] = '0';
  }
  return '1' + digitos.join('');
}

function objeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}

function campos(v: Record<string, unknown>, esperados: string[]): boolean {
  const keys = Object.keys(v);
  return keys.length === esperados.length && esperados.every(k =>
    Object.prototype.hasOwnProperty.call(v, k));
}

function texto(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 &&
    v.trim().length <= max && v.indexOf('\u0000') < 0;
}

function bit(v: unknown): boolean {
  if (v === true || v === 1) return true;
  if (v === false || v === 0) return false;
  throw new ErroStatusGrupoPPO('RETORNO_SQL_INVALIDO');
}

const SQL = `${SQL_GUARDA_PPO}
DECLARE @t uniqueidentifier=CONVERT(uniqueidentifier,?), @v bigint=CONVERT(bigint,?),
 @g int=CONVERT(int,?), @s int=CONVERT(int,?), @n int=CONVERT(int,?),
 @o uniqueidentifier=CONVERT(uniqueidentifier,?), @nome nvarchar(max)=?, @motivo nvarchar(max)=?,
 @alterado bit=NULL,@ativo bit=NULL,@ret varchar(20)=NULL;
EXEC dbo.USP_PPO_HML_ALTERAR_STATUS_E19_CANDIDATA @TenantId=@t,@GrupoId=@g,
 @StatusEsperado=@s,@VersaoEsperada=@v,@NovoStatus=@n,@UsuarioOid=@o,@UsuarioNome=@nome,@Motivo=@motivo,
 @RetAlterado=@alterado OUTPUT,@RetAtivo=@ativo OUTPUT,@RetVersao=@ret OUTPUT;
SELECT @alterado AS alterado,@ativo AS ativo,@ret AS status_versao;`;

// Sem retry automatico: uma falha de transporte pode ocorrer apos o COMMIT.
export class PPOGrupoStatusRepository {
  private readonly tenant: string;
  constructor(private readonly executor: ExecutorSqlPPO, tenant: string) { this.tenant = tenantPPO(tenant); }

  async alterarStatus(entrada: AlterarStatusGrupo,
                      operador: IdentidadeOperadorPPO): Promise<ResultadoStatusGrupo> {
    if (!objeto(entrada) || !campos(entrada, ['grupoId', 'statusEsperado', 'versaoEsperada', 'novoStatus', 'motivo']) ||
        entrada.grupoId !== GRUPO_HML_PPO ||
        (entrada.statusEsperado !== 0 && entrada.statusEsperado !== 1) ||
        (entrada.novoStatus !== 0 && entrada.novoStatus !== 1) ||
        !versaoStatusValida(entrada.versaoEsperada) || !texto(entrada.motivo, 500)) {
      throw new ErroStatusGrupoPPO('ENTRADA_INVALIDA');
    }
    if (!objeto(operador) || !campos(operador, ['oid', 'nome']) ||
        typeof operador.oid !== 'string' || operador.oid.length !== 36 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operador.oid) ||
        operador.oid === '00000000-0000-0000-0000-000000000000' || !texto(operador.nome, 255)) {
      throw new ErroStatusGrupoPPO('IDENTIDADE_INVALIDA');
    }
    const mudou = entrada.statusEsperado !== entrada.novoStatus;
    const versaoFinal = mudou ? incrementar(entrada.versaoEsperada) : entrada.versaoEsperada;
    const ativoFinal = entrada.novoStatus === 1;
    const bindings = [this.tenant, entrada.versaoEsperada, entrada.grupoId, entrada.statusEsperado,
      entrada.novoStatus, operador.oid, operador.nome.trim(), entrada.motivo.trim()];
    let retorno: unknown;
    try {
      retorno = await this.executor.raw(SQL, bindings);
    } catch (e) {
      const n = e && typeof e === 'object' ? (e as { number?: unknown }).number : undefined;
      // Nao propagar mensagens SQL, bindings, nomes ou motivos para a camada HTTP.
      const conhecidos = [51320, 51321, 51322, 51323, 51324, 51325, 51326, 51327,
        51328, 51329, 51330, 51420, 51421, 51716, 51717, 51800, 51801, 51810, 51840, 52620, 52612];
      if (typeof n === 'number' && conhecidos.indexOf(n) >= 0) {
        throw new ErroStatusGrupoPPO('ROTINA_SQL_REJEITADA', n);
      }
      throw new ErroStatusGrupoPPO('RESULTADO_SQL_NAO_CONFIRMADO');
    }
    if (!Array.isArray(retorno) || retorno.length !== 1 || !objeto(retorno[0]) ||
        !campos(retorno[0], ['alterado', 'ativo', 'status_versao'])) {
      throw new ErroStatusGrupoPPO('RETORNO_SQL_INVALIDO');
    }
    const row = retorno[0];
    const alterado = bit(row.alterado);
    const ativo = bit(row.ativo);
    if (!versaoStatusValida(row.status_versao) || row.status_versao !== versaoFinal ||
        alterado !== mudou || ativo !== ativoFinal) {
      throw new ErroStatusGrupoPPO('RETORNO_SQL_INVALIDO');
    }
    return { alterado, ativo, status_versao: row.status_versao };
  }
}
