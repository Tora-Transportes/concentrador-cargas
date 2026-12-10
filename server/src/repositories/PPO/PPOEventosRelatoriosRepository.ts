import { mssqlPPO } from "../../database";
import AppError from "../../models/AppError";

interface IPPOEventosRelatoriosRepository {
  relatorioAprovacoes(
    query: Record<string, any>,
    page?: number,
    pageSize?: number
  ): Promise<any | undefined>;

  relatorioEventos(
    query: Record<string, any>,
    page?: number,
    pageSize?: number
  ): Promise<any | undefined>;

  relatorioAprovacoesExcel(
    query: Record<string, any>,
    pageSize?: number
  ): Promise<any | undefined>;

  relatorioEventosExcel(
    query: Record<string, any>,
    pageSize?: number
  ): Promise<any | undefined>;
}

const isValid = (value: string | null | undefined) =>
  !["", null, undefined, "null", "undefined"].includes(value);

export class PPOEventosRelatoriosRepository
  implements IPPOEventosRelatoriosRepository
{
  private filtrosRelatorio(query: Record<string, any>, eventos: boolean, excel: boolean) {
    const clauses: string[] = [];
    const bindings: (string | number)[] = [];
    const text = (column: string, value: unknown, like: boolean) => {
      if (!isValid(value as any)) return;
      if (typeof value !== "string" &&
          (typeof value !== "number" || !Number.isSafeInteger(value))) {
        throw new AppError("Filtro de relatorio invalido", 400);
      }
      clauses.push(` AND ${column} ${like ? "LIKE" : "="} ?`);
      bindings.push(like ? `%${value}%` : String(value));
    };
    const integer = (column: string, value: unknown, min: number, max: number) => {
      if (!isValid(value as any)) return;
      if ((typeof value !== "string" && typeof value !== "number") ||
          !/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) ||
          Number(value) < min || Number(value) > max) {
        throw new AppError("Filtro numerico invalido", 400);
      }
      clauses.push(` AND ${column} = ?`);
      bindings.push(Number(value));
    };
    const columns = eventos
      ? ["id_pacote", "cod_evento", "id_rastreador", "placa", "cpf", "matricula", "cidade"]
      : ["cpf", "matricula", "nome"];
    for (const column of columns) text(column, query?.[column], true);
    if (eventos) text("uf", query?.uf, false);
    else {
      integer("status_aprovacao", query?.status_aprovacao, 0, 4);
      integer("aprovado", query?.aprovado, 0, 1);
    }
    let mes = query?.mes;
    let ano = query?.ano;
    if (excel) {
      if (isValid(query?.date_excel_inicio) || isValid(query?.date_excel_fim)) {
        mes = query?.date_excel_inicio;
        ano = query?.date_excel_fim;
      }
      if (!isValid(mes) || !isValid(ano)) {
        throw new AppError("Competencia da exportacao obrigatoria", 400);
      }
    }
    integer("MONTH(created_at)", mes, 1, 12);
    integer("YEAR(created_at)", ano, 1, 9999);
    return { filtro: clauses.join(""), bindings };
  }

  private paginacao(page: number, pageSize: number, excel: boolean) {
    const realPage = isNaN(Number(page)) || Number(page) < 1 ? 1 : Number(page);
    const limit = excel ? 1200000 : 1000;
    if (!Number.isSafeInteger(realPage) || !Number.isSafeInteger(pageSize) ||
        pageSize < 1 || pageSize > limit) {
      throw new AppError("Paginacao invalida", 400);
    }
    const offset = (realPage - 1) * pageSize;
    if (!Number.isSafeInteger(offset) || offset > 2147483647) {
      throw new AppError("Offset invalido", 400);
    }
    return { realPage, offset };
  }

  async relatorioAprovacoes(
    query: Record<string, any>,
    page = 1,
    pageSize = 5
  ): Promise<any | undefined> {
    const { realPage, offset } = this.paginacao(page, pageSize, false);
    const { filtro, bindings } = this.filtrosRelatorio(query, false, false);

    const total = await mssqlPPO.raw(
      `SELECT COUNT(0) as total FROM dbo.ppo_sascar_eventos_aprovacao
         WHERE 1=1
         ${filtro}
        `, bindings
    );

    const sql = `    
    select 
    MONTH(created_at) as mes,
    YEAR(created_at) as ano,
    * from ppo_sascar_eventos_aprovacao
    WHERE 1=1
    ${filtro}
    ORDER BY id ASC
    OFFSET ? ROWS
    FETCH NEXT  ? ROWS ONLY
    `;
    const results = await mssqlPPO.raw(sql, [...bindings, offset, pageSize]);
    const totalRegisters = Number(total[0]["total"]) || 0;

    return {
      page: realPage,
      total_pages: Math.ceil(totalRegisters / pageSize),
      total_registers: totalRegisters,
      results: results,
    };
  }

  async relatorioAprovacoesExcel(
    query: Record<string, any>,
    pageSize = 5
  ): Promise<any | undefined> {
    this.paginacao(1, pageSize, true);
    const { filtro, bindings } = this.filtrosRelatorio(query, false, true);

    const results = mssqlPPO.raw(`
    select 
    MONTH(created_at) as mes,
    YEAR(created_at) as ano,
	  cpf,
	  matricula,
	  nome,
	  horas,
	  id_pacote_ini,
	  id_pacote_fim,
	  CASE
        WHEN status_aprovacao = 0 THEN 'Aguardando aprovação supervisor'
        WHEN status_aprovacao = 1 THEN 'Aprovado Supervisor aguardando Gerente'
        WHEN status_aprovacao = 2 THEN 'Aprovado Supervisor e Gerente'
		    WHEN status_aprovacao = 3 THEN 'Reprovado pelo Superviso'
		    WHEN status_aprovacao = 4 THEN 'Reprovado pelo Gerente'
    ELSE 'Indefinido'
    END as status,
	  CASE
        WHEN aprovado = 0 THEN 'Não'
        WHEN aprovado = 1 THEN 'Sim'
        ELSE 'Indefinido'
    END as aprovado,
	  obs_supervisor as 'Obs. Supervisor',
	  obs_gerente  as 'Obs. Gerente',
	  cod_usu_create as 'Criado por',
	  created_at as 'Horário criado',
	  cod_usu_update as 'Atualizado por',
	  updated_at as 'Horário atualizado'
    from ppo_sascar_eventos_aprovacao
    WHERE 1=1
    ${filtro}
    ORDER BY id ASC
    OFFSET 0 ROWS
    FETCH NEXT  ? ROWS ONLY
    `, [...bindings, pageSize]);

    const rows = await results;
    return {
      results: rows,
    };
  }

  async relatorioEventos(
    query: Record<string, any>,
    page = 1,
    pageSize = 5
  ): Promise<any | undefined> {
    const { realPage, offset } = this.paginacao(page, pageSize, false);
    const { filtro, bindings } = this.filtrosRelatorio(query, true, false);

    const total = await mssqlPPO.raw(
      `SELECT COUNT(0) as total FROM [dbo].[ppo_sascar_eventos] WITH(NOLOCK)
         WHERE 1=1
         ${filtro}
        `, bindings
    );

    const sql = `    
    SELECT 
    MONTH(created_at) as mes,
    YEAR(created_at) as ano,
    * FROM [dbo].[ppo_sascar_eventos] WITH(NOLOCK)
    WHERE 1=1
    ${filtro}
    ORDER BY id ASC
    OFFSET ? ROWS
    FETCH NEXT  ? ROWS ONLY
    `;
    const results = await mssqlPPO.raw(sql, [...bindings, offset, pageSize]);
    const totalRegisters = Number(total[0]["total"]) || 0;

    return {
      page: realPage,
      total_pages: Math.ceil(totalRegisters / pageSize),
      total_registers: totalRegisters,
      results: results,
    };
  }

  async relatorioEventosExcel(
    query: Record<string, any>,
    pageSize = 5
  ): Promise<any | undefined> {
    this.paginacao(1, pageSize, true);
    const { filtro, bindings } = this.filtrosRelatorio(query, true, true);

    const results = mssqlPPO.raw(`
    select 
      MONTH(created_at) as mes,
      YEAR(created_at) as ano,
	    id_pacote as 'ID Pacote',
	    data_pacote as 'Data Pacote',
	    cod_evento as 'Cod. Evento',
	    id_rastreador as 'ID Rastreador',
	    placa as 'Placa',
	    cpf as 'CPF',
	    matricula as 'Matricula',
	    cidade as 'Cidade',
	    uf as 'UF',
	    lat as 'Latitude',
	    long as 'Longitude',
	    ponto_ref as 'Ponto Referência'
	  from [dbo].[ppo_sascar_eventos]
    WHERE 1=1
    ${filtro}
    ORDER BY id ASC
    OFFSET 0 ROWS
    FETCH NEXT  ? ROWS ONLY
    `, [...bindings, pageSize]);

    const rows = await results;
    return {
      results: rows,
    };
  }
}
