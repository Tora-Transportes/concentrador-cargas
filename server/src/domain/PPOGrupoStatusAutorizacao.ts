// HML: autorizacao por permissao reservada E escopo explicito do grupo.
// Sem autenticador, conexao propria, cache, escrita, fallback ou registro de rotas.
import type { Knex } from 'knex';
import type { AutorizacaoStatusPPO } from './UseCasePPOGrupoStatus';
import { tenantPPO, GRUPO_HML_PPO, SQL_GUARDA_PPO } from '../repositories/PPO/PPOContratoSqlHml';

const PERMISSAO = 'PPO_GRUPO_ALTERAR_STATUS';
const PERMISSOES = [PERMISSAO, 'PPO_GRUPO_HISTORICO_STATUS', 'PPO_GRUPO_RELATORIO_AUDITORIA'] as const;
type PermissaoPPO = typeof PERMISSOES[number];
const SQL_ESCOPO = `${SQL_GUARDA_PPO}
DECLARE @t uniqueidentifier=CONVERT(uniqueidentifier,?), @o uniqueidentifier=CONVERT(uniqueidentifier,?),
 @g int=CONVERT(int,?), @p nvarchar(128)=CONVERT(nvarchar(128),?), @permitido bit=NULL;
EXEC dbo.USP_PPO_HML_AUTORIZAR_E18_CANDIDATA @TenantId=@t,@OperadorOid=@o,@GrupoId=@g,@Permissao=@p,@Permitido=@permitido OUTPUT;
SELECT CONVERT(int,@permitido) AS permitido;`;
function oidValido(v: unknown): v is string {
  return typeof v === 'string' && v.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) &&
    v !== '00000000-0000-0000-0000-000000000000';
}
function objeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function linhaUnica(v: unknown): Record<string, unknown> | null {
  if (!Array.isArray(v)) throw new Error('RETORNO_AUTORIZACAO_INVALIDO');
  if (v.length === 0) return null;
  if (v.length !== 1 || !objeto(v[0])) throw new Error('RETORNO_AUTORIZACAO_AMBIGUO');
  return v[0];
}
function mesmoOid(v: unknown, oid: string): boolean {
  return oidValido(v) && v.toLowerCase() === oid.toLowerCase();
}
export function validarConexoes(usuarios: Knex, ppo: Knex): void {
  type Meta = { client?: { dialect?: unknown; transacting?: unknown }; isTransaction?: unknown };
  const u = usuarios as unknown as Meta;
  const p = ppo as unknown as Meta;
  if (typeof usuarios !== 'function' || typeof ppo !== 'function' || usuarios === ppo ||
      !u.client || !p.client ||
      ['oracle','oracledb'].indexOf(String(u.client.dialect)) < 0 ||
      p.client.dialect !== 'mssql' || typeof ppo.raw !== 'function' ||
      u.isTransaction || p.isTransaction || u.client.transacting || p.client.transacting) {
    throw new Error('CONEXOES_AUTORIZACAO_INVALIDAS');
  }
}
export class PPOGrupoStatusAutorizacao implements AutorizacaoStatusPPO {
  private readonly tenant: string;
  constructor(private readonly usuarios: Knex, private readonly ppo: Knex, tenant: string) {
    this.tenant = tenantPPO(tenant);
    validarConexoes(usuarios, ppo);
  }
  async autorizar(oid: string, permissao: PermissaoPPO, grupoId: number): Promise<boolean> {
    if (!oidValido(oid) || PERMISSOES.indexOf(permissao) < 0 || grupoId !== GRUPO_HML_PPO) return false;
    validarConexoes(this.usuarios, this.ppo);
    const registros: unknown = await this.usuarios('con_usuarios')
      .innerJoin('con_usuarios_permissoes', 'con_usuarios_permissoes.fk_usuario', 'con_usuarios.oid')
      .select('con_usuarios.oid as oid', 'con_usuarios_permissoes.permissao as permissao')
      .where('con_usuarios.oid', oid)
      .andWhere('con_usuarios_permissoes.permissao', permissao)
      .limit(2).debug(false);
    const grant = linhaUnica(registros);
    if (!grant || !mesmoOid(grant.oid, oid) || grant.permissao !== permissao) return false;
    validarConexoes(this.usuarios, this.ppo);
    const retorno: unknown = await this.ppo.raw(SQL_ESCOPO, [this.tenant, oid.toLowerCase(), grupoId, permissao]).debug(false);
    const escopo = linhaUnica(retorno);
    if (!escopo || Object.keys(escopo).length !== 1 || (escopo.permitido !== 0 && escopo.permitido !== 1)) {
      throw new Error('RETORNO_AUTORIZACAO_INVALIDO');
    }
    return escopo.permitido === 1;
  }
}
