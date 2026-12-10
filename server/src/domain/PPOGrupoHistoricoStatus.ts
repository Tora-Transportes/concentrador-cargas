// HML: autorizacao por permissao reservada E escopo explicito do grupo.
// Sem autenticador, conexao propria, cache, escrita, fallback ou registro de rotas.
import type { Knex } from 'knex';
import type { AutenticacaoStatusPPO } from './UseCasePPOGrupoStatus';
import { versaoStatusValida } from '../repositories/PPO/PPOGrupoStatusRepository';
import { PPOGrupoStatusAutorizacao, validarConexoes } from './PPOGrupoStatusAutorizacao';
import { tenantPPO, SQL_GUARDA_PPO } from '../repositories/PPO/PPOContratoSqlHml';

export const PERMISSAO_HISTORICO = 'PPO_GRUPO_HISTORICO_STATUS';
export const PERMISSAO_RELATORIO = 'PPO_GRUPO_RELATORIO_AUDITORIA';
type PermissaoLeituraPPO = typeof PERMISSAO_HISTORICO | typeof PERMISSAO_RELATORIO;
function oidValido(v: unknown): v is string {
  return typeof v === 'string' && v.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) &&
    v !== '00000000-0000-0000-0000-000000000000';
}
function objeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
// Pagina por versao (chave unica grupo_id, versao_nova), sem OFFSET ou Number.
const SQL_HISTORICO = `${SQL_GUARDA_PPO}
DECLARE @t uniqueidentifier=CONVERT(uniqueidentifier,?), @o uniqueidentifier=CONVERT(uniqueidentifier,?),
 @g int=CONVERT(int,?), @p nvarchar(128)=CONVERT(nvarchar(128),?), @a varchar(128)=CONVERT(varchar(128),?), @permitido bit=NULL;
DECLARE @pagina TABLE(grupo_id int, grupo_nome nvarchar(max), status_anterior bit, status_novo bit,
 versao_anterior varchar(20), versao_nova varchar(20), usuario_nome nvarchar(max), motivo nvarchar(max), data_utc varchar(28));
INSERT @pagina EXEC dbo.USP_PPO_HML_LER_EVENTOS_E19_CANDIDATA @TenantId=@t,@OperadorOid=@o,@GrupoId=@g,@Permissao=@p,@Antes=@a,@Permitido=@permitido OUTPUT;
SELECT CONVERT(int,@permitido) AS permitido,h.grupo_id,h.grupo_nome,h.status_anterior,h.status_novo,
 h.versao_anterior,h.versao_nova,h.usuario_nome,h.motivo,h.data_utc
FROM (SELECT 1 AS marcador) m LEFT JOIN @pagina h ON 1=1 ORDER BY CONVERT(bigint,h.versao_nova) DESC;`;
const CAMPOS_EVENTO = ['grupo_id','grupo_nome','status_anterior','status_novo','versao_anterior','versao_nova','usuario_nome','motivo','data_utc'];
export class ErroHistoricoPPO extends Error {
  constructor(public readonly codigo: string) {
    super(codigo); Object.setPrototypeOf(this, ErroHistoricoPPO.prototype);
  }
}
function falha(codigo: string): never { throw new ErroHistoricoPPO(codigo); }
function texto(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max && v.indexOf('\u0000') < 0;
}
function menor(a: string,b: string): boolean { return a.length < b.length || (a.length === b.length && a < b); }
function incrementar(s: string): string {
  const d = s.split('');
  for (let i=d.length-1;i>=0;i--) { if (d[i] !== '9') { d[i]=String(Number(d[i])+1); return d.join(''); } d[i]='0'; }
  return '1'+d.join('');
}
function bit(v: unknown): boolean {
  if (v === 1 || v === true) return true;
  if (v === 0 || v === false) return false;
  return falha('HISTORICO_RETORNO_INVALIDO');
}
export interface EventoStatusPPO {
  grupo_id: number; grupo_nome: string; status_anterior: boolean; status_novo: boolean;
  versao_anterior: string; versao_nova: string; usuario_nome: string; motivo: string; data_utc: string;
}
export interface PaginaHistoricoPPO { eventos: EventoStatusPPO[]; proximaVersao: string | null; }
function validarEvento(v: unknown, grupo: number, antes: string | null): EventoStatusPPO {
  const campos = ['grupo_id','grupo_nome','status_anterior','status_novo','versao_anterior','versao_nova','usuario_nome','motivo','data_utc'];
  if (!objeto(v) || Object.keys(v).length !== campos.length || !campos.every(k=>Object.prototype.hasOwnProperty.call(v,k)) ||
      v.grupo_id !== grupo || !texto(v.grupo_nome,255) || !texto(v.usuario_nome,255) || !texto(v.motivo,500) ||
      !versaoStatusValida(v.versao_anterior) || !versaoStatusValida(v.versao_nova) || incrementar(v.versao_anterior) !== v.versao_nova ||
      (antes !== null && !menor(v.versao_nova,antes)) || typeof v.data_utc !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(v.data_utc) ||
      !Number.isFinite(Date.parse(v.data_utc))) return falha('HISTORICO_RETORNO_INVALIDO');
  const anterior = bit(v.status_anterior), novo = bit(v.status_novo);
  if (anterior === novo) return falha('HISTORICO_RETORNO_INVALIDO');
  return {grupo_id:grupo, grupo_nome:v.grupo_nome, status_anterior:anterior, status_novo:novo,
    versao_anterior:v.versao_anterior, versao_nova:v.versao_nova, usuario_nome:v.usuario_nome, motivo:v.motivo, data_utc:v.data_utc};
}
// Sem rota, sem instancia, sem credenciais ou autenticador padrao.
export class PPOGrupoHistoricoStatus {
  private readonly autorizacao: PPOGrupoStatusAutorizacao;
  private readonly tenant: string;
  constructor(private readonly autenticacao: AutenticacaoStatusPPO, private readonly usuarios: Knex, private readonly ppo: Knex, tenant: string) {
    if (!autenticacao || typeof autenticacao.autenticar !== 'function') throw new Error('AUTENTICADOR_OBRIGATORIO');
    this.tenant = tenantPPO(tenant);
    this.autorizacao = new PPOGrupoStatusAutorizacao(usuarios,ppo,this.tenant);
  }
  async consultar(entrada: unknown, contexto: unknown): Promise<PaginaHistoricoPPO> {
    if (!objeto(entrada) || Object.keys(entrada).length !== 2 || !Object.prototype.hasOwnProperty.call(entrada,'grupoId') ||
        !Object.prototype.hasOwnProperty.call(entrada,'antesDaVersao') || typeof entrada.grupoId !== 'number' ||
        !Number.isInteger(entrada.grupoId) || entrada.grupoId <= 0 || entrada.grupoId > 2147483647 ||
        (entrada.antesDaVersao !== null && !versaoStatusValida(entrada.antesDaVersao))) return falha('ENTRADA_INVALIDA');
    const grupo = entrada.grupoId, antes = entrada.antesDaVersao;
    let identidade: unknown;
    try { identidade = await this.autenticacao.autenticar(contexto); } catch (_) { return falha('AUTENTICACAO_NAO_CONFIRMADA'); }
    if (!objeto(identidade) || !oidValido(identidade.oid) || !texto(identidade.nome,255)) return falha('IDENTIDADE_NAO_AUTENTICADA');
    const oid = identidade.oid.toLowerCase();
    let autorizado: boolean;
    try { autorizado = await this.autorizacao.autorizar(oid,PERMISSAO_HISTORICO,grupo); }
    catch (_) { return falha('AUTORIZACAO_NAO_CONFIRMADA'); }
    if (autorizado !== true) return falha('OPERACAO_NAO_AUTORIZADA');
    return lerPaginaHistorico(this.usuarios,this.ppo,this.tenant,oid,PERMISSAO_HISTORICO,grupo,antes);
  }
}

async function lerPaginaHistorico(usuarios: Knex, ppo: Knex, tenant: string, oid: string, permissao: PermissaoLeituraPPO, grupo: number, antes: string | null): Promise<PaginaHistoricoPPO> {
    let rows: unknown;
    try {
      validarConexoes(usuarios,ppo);
      rows = await ppo.raw(SQL_HISTORICO,[tenant,oid,grupo,permissao,antes]).debug(false);
    } catch (_) { return falha('HISTORICO_INDISPONIVEL'); }
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 51) return falha('HISTORICO_RETORNO_INVALIDO');
    const flag = rows[0] && rows[0].permitido;
    if ((flag !== 0 && flag !== 1) || !rows.every(row => objeto(row) && Object.keys(row).length === 10 &&
        row.permitido === flag && CAMPOS_EVENTO.every(k=>Object.prototype.hasOwnProperty.call(row,k)))) return falha('HISTORICO_RETORNO_INVALIDO');
    const vazio = (row: Record<string,unknown>) => CAMPOS_EVENTO.every(k=>row[k] === null);
    if (rows.length === 1 && vazio(rows[0])) {
      if (flag !== 1) return falha('OPERACAO_NAO_AUTORIZADA');
      return {eventos:[],proximaVersao:null};
    }
    if (flag !== 1 || rows.some(vazio)) return falha('HISTORICO_RETORNO_INVALIDO');
    const eventos: EventoStatusPPO[] = [];
    let cursor = antes;
    for (const row of rows) {
      const dado: Record<string,unknown> = {};
      for (const k of CAMPOS_EVENTO) dado[k] = row[k];
      const evento=validarEvento(dado,grupo,cursor); eventos.push(evento); cursor=evento.versao_nova;
    }
    const mais = eventos.length === 51;
    const pagina = eventos.slice(0,50);
    return {eventos:pagina, proximaVersao:mais ? pagina[49].versao_nova : null};
}

// Relatorio por grupos explicitamente selecionados: maximo 10 x 50 eventos.
// Cada grupo possui cursor proprio; nao existe ordenacao cronologica global.
export interface GrupoRelatorioPPO { grupoId: number; antesDaVersao: string | null; }
export interface PaginaRelatorioGrupoPPO extends PaginaHistoricoPPO { grupoId: number; }
export class PPOGrupoRelatorioAuditoria {
  private readonly autorizacao: PPOGrupoStatusAutorizacao;
  private readonly tenant: string;
  constructor(private readonly autenticacao: AutenticacaoStatusPPO, private readonly usuarios: Knex, private readonly ppo: Knex, tenant: string) {
    if (!autenticacao || typeof autenticacao.autenticar !== 'function') throw new Error('AUTENTICADOR_OBRIGATORIO');
    this.tenant = tenantPPO(tenant);
    this.autorizacao = new PPOGrupoStatusAutorizacao(usuarios,ppo,this.tenant);
  }
  async consultar(entrada: unknown, contexto: unknown): Promise<{grupos: PaginaRelatorioGrupoPPO[]}> {
    if (!objeto(entrada) || Object.keys(entrada).length !== 1 || !Object.prototype.hasOwnProperty.call(entrada,'grupos') ||
        !Array.isArray(entrada.grupos) || entrada.grupos.length < 1 || entrada.grupos.length > 10) return falha('ENTRADA_INVALIDA');
    const grupos: GrupoRelatorioPPO[] = [];
    const vistos = new Set<number>();
    for (const item of entrada.grupos) {
      if (!objeto(item) || Object.keys(item).length !== 2 || !Object.prototype.hasOwnProperty.call(item,'grupoId') ||
          !Object.prototype.hasOwnProperty.call(item,'antesDaVersao') || typeof item.grupoId !== 'number' ||
          !Number.isInteger(item.grupoId) || item.grupoId <= 0 || item.grupoId > 2147483647 || vistos.has(item.grupoId) ||
          (item.antesDaVersao !== null && !versaoStatusValida(item.antesDaVersao))) return falha('ENTRADA_INVALIDA');
      vistos.add(item.grupoId); grupos.push({grupoId:item.grupoId, antesDaVersao:item.antesDaVersao});
    }
    let identidade: unknown;
    try { identidade = await this.autenticacao.autenticar(contexto); } catch (_) { return falha('AUTENTICACAO_NAO_CONFIRMADA'); }
    if (!objeto(identidade) || !oidValido(identidade.oid) || !texto(identidade.nome,255)) return falha('IDENTIDADE_NAO_AUTENTICADA');
    const oid = identidade.oid.toLowerCase();
    for (const grupo of grupos) {
      let permitido: boolean;
      try { permitido = await this.autorizacao.autorizar(oid,PERMISSAO_RELATORIO,grupo.grupoId); }
      catch (_) { return falha('AUTORIZACAO_NAO_CONFIRMADA'); }
      if (permitido !== true) return falha('OPERACAO_NAO_AUTORIZADA');
    }
    const paginas: PaginaRelatorioGrupoPPO[] = [];
    for (const grupo of grupos) {
      const pagina = await lerPaginaHistorico(this.usuarios,this.ppo,this.tenant,oid,PERMISSAO_RELATORIO,grupo.grupoId,grupo.antesDaVersao);
      paginas.push({grupoId:grupo.grupoId,eventos:pagina.eventos,proximaVersao:pagina.proximaVersao});
    }
    return {grupos:paginas};
  }
}
