import database, {
  mssqlPPO,
  mssqlPPOView,
  mssqlAutentique,
} from "../../database";
import IAvaliacao from "../../models/IAvaliacao";
import IAtributo from "../../models/IAtributo";
import AppError from "../../models/AppError";
import { encrypt } from "../../Utils/utlis";
import TokenAd from "../../models/TokenAd";

interface IPPORepository {
  avaliacoes(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<IAvaliacao[] | undefined>;
  exporta_protheus(
    mes: string,
    ano: string,
    cpf: string,
    grupo_id: string
  ): Promise<any | undefined>;
  distancia(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<any | undefined>;
  infracoes(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<any | undefined>;
  interjornada(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<any | undefined>;
  atributos(): Promise<IAtributo[] | undefined>;
  resultado_ppo(
    cpf: string,
    mes: string,
    ano: string
  ): Promise<IAtributo[] | undefined>;
  relatorio_motoristas(
    query: Record<string, any>,
    page?: number,
    pageSize?: number
  ): Promise<any | undefined>;
  motorista_by_grupo(cpf: string, permissoes: string): Promise<any | undefined>;
  desativar_ppo(
    mes: string,
    ano: string,
    cpf: string,
    user: string,
    observacao: string
  ): Promise<any | undefined>;
}
const isValid = (value: string | null | undefined) =>
  !["", null, undefined, "null", "undefined"].includes(value);

export class PPORepository implements IPPORepository {
  async desativar_ppo(
    mes: string,
    ano: string,
    cpf: string,
    user: string,
    observacao: string
  ): Promise<any | undefined> {
    const userName = TokenAd.getClaims(user).name;

    const sqlSelect = `
      SELECT TOP 1 * FROM dbo.ppo_resultado
      WHERE mes_avaliacao = ?
        AND ano_avaliacao = ?
        AND cpf = ?;
    `;

    const sqlUpdate = `
      UPDATE dbo.ppo_resultado
      SET ativo = 0
      WHERE mes_avaliacao = ?
        AND ano_avaliacao = ?
        AND cpf = ?;
    `;

    const sqlDelete = `
    DELETE FROM dbo.ppo_resultado
    WHERE mes_avaliacao = ?
      AND ano_avaliacao = ?
      AND cpf = ?;
  `;

    const sqlDeleteAutentique = `
      delete from dbo.controle
      WHERE mes = ?
        AND ano = ?
        AND cpf = ?;
    `;

    const bindings = [mes, ano, cpf];
    const cpfAutentique = cpf.replace(".", "").replace(".", "").replace("-", "");

    // O Knex controla o commit/rollback apenas da transacao PPO.
    await mssqlPPO.transaction(async (transaction) => {
      const result = await transaction.raw(sqlSelect, bindings);
      const registro = result[0];

      if (!registro) {
        throw new Error("Registro não encontrado para o CPF informado.");
      }

      const tipo_ppo = registro.tipo;
      const now = new Date();

      if (tipo_ppo == 2) {
        await transaction.raw(sqlDelete, bindings);
      } else {
        await transaction.raw(sqlUpdate, bindings);
      }

      await transaction("ppo_rastreamento").insert({
        mes: mes,
        ano: ano,
        cpf: cpf,
        tipo: "exclusao",
        tipo_ppo: tipo_ppo,
        created_user: userName,
        created_at: now,
        observacao: observacao,
      });
    });

    // A transacao PPO ja terminou. Uma falha nesta segunda base
    // nao pode ser revertida pelo rollback da transacao anterior.
    // A consistencia entre as bases exige uma etapa propria.
    await mssqlAutentique.raw(sqlDeleteAutentique, [mes, ano, cpfAutentique]);

    return { success: true };
  }

  async exporta_protheus(
    mes: string,
    ano: string,
    cpf: string,
    grupo_id: string
  ): Promise<any | undefined> {
    let filtro = "";
    const filtros: (string | number)[] = [];
    if (cpf != "undefined") {
      filtro = filtro + ` AND r.cpf = ? `;
      filtros.push(cpf);
    }
    if (grupo_id != "undefined") {
      const grupoId = Number(grupo_id);
      if (typeof grupo_id !== "string" || !/^\d+$/.test(grupo_id) ||
          !Number.isSafeInteger(grupoId) || grupoId < 1 || grupoId > 2147483647) {
        throw new AppError("Grupo PPO inválido", 400);
      }
      filtro = filtro + ` AND g.id = ? `;
      filtros.push(grupoId);
    }

    const sql = `
    SELECT 
       x.filial
       ,x.matricula
       ,x.cod_verba
       ,x.total
       ,CONCAT(x.filial,x.matricula,x.cod_verba,x.total) as exporta_final
    FROM (
    SELECT 
      REPLICATE('0', 2 -LEN(g.cod_filial))+RTRIM(g.cod_filial) as filial,
      REPLICATE('0', 6 -LEN(r.matricula))+RTRIM(r.matricula) as matricula,
      REPLICATE('0', 3 -LEN(p.cod_verba))+RTRIM(p.cod_verba) as cod_verba,
      REPLICATE('0', 9 -LEN(CAST( FORMAT(SUM(CAST(r.premio AS FLOAT)), '0.00') AS varchar)))+RTRIM(CAST( FORMAT(SUM(CAST(r.premio AS FLOAT)), '0.00') AS varchar)) as total
    FROM dbo.ppo_resultado r
      INNER JOIN dbo.ppo_parametros_grupo pg on pg.id = r.parametro_grupo_id
      INNER JOIN dbo.ppo_grupos g on g.id=pg.grupo_id
      INNER JOIN dbo.ppo_parametros p on p.id = pg.parametro_id
      WHERE apto = 1
      AND r.mes_avaliacao = ?
      AND r.ano_avaliacao = ?
      AND r.ativo = 1
      ${filtro}
      GROUP BY r.matricula,g.cod_filial,p.cod_verba
    UNION
    SELECT 
      REPLICATE('0', 2 -LEN(g.cod_filial))+RTRIM(g.cod_filial) as filial,
      REPLICATE('0', 6 -LEN(r.matricula))+RTRIM(r.matricula) as matricula,
      REPLICATE('0', 3 -LEN(p.cod_verba))+RTRIM(p.cod_verba) as cod_verba,
      REPLICATE('0', 9 -LEN(CAST( FORMAT(SUM(CAST(r.premio AS FLOAT)), '0.00') AS varchar)))+RTRIM(CAST( FORMAT(SUM(CAST(r.premio AS FLOAT)), '0.00') AS varchar)) AS total
    FROM dbo.ppo_resultado r
    INNER JOIN dbo.ppo_parametros_grupo pg on pg.id = r.parametro_grupo_id
    INNER JOIN dbo.ppo_grupos g on g.id=pg.grupo_id
    INNER JOIN dbo.ppo_parametros p on p.id = pg.parametro_id
    WHERE ppo_cancelado = 1
    AND mes_avaliacao = ?
    AND ano_avaliacao = ?
    AND r.ativo = 1
    ${filtro}
    GROUP BY r.matricula,g.cod_filial,p.cod_verba
    ) X
  `;
    const exporta = await mssqlPPO.raw(sql, [mes, ano, ...filtros, mes, ano, ...filtros]);

    return exporta;
  }

  async avaliacoes(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<IAvaliacao[] | undefined> {
    return await mssqlPPO.raw(`
    select classificacao
          ,nome_motorista
          ,cpf
          ,pontuacao
          ,periodo_inicial
          ,periodo_final 
          from ppo_rank_avaliacao_fleet
    where cpf = ? 
    AND periodo_inicial BETWEEN ? AND ?
    AND periodo_final BETWEEN ? AND ?
    `, [cpf, data_ini, data_fim, data_ini, data_fim]);
  }
  async distancia(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<any | undefined> {
    const distancia = await mssqlPPO.raw(`
    SELECT
        SUBSTRING(motorista, 1, CHARINDEX('-', motorista) - 1) AS nome,
        SUBSTRING(motorista, CHARINDEX('-', motorista) + 1, LEN(motorista)) AS cpf,
        veiculo,
        CONCAT(distancia,' KM') as distancia
    FROM
        [dbo].[ppo_distancia_percorrida_fleet]
    WHERE
        motorista LIKE ?
        AND data_ini BETWEEN ? AND ?
        AND data_fim BETWEEN ? AND ?
    ORDER BY
    veiculo;
    `, [`%${cpf}%`, data_ini, data_fim, data_ini, data_fim]);
    return distancia;
  }
  async infracoes(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<any | undefined> {
    const dados_motorista = await mssqlPPOView.raw(`
    SELECT  
      RTRIM(LTRIM(RA_NOME)) as nome
      ,RA_CIC as cpf
      ,RTRIM(LTRIM(RA_MAT)) as matricula
      FROM dbo.VW_DADO_MOTORISTA_PPO
      WHERE RA_CIC = ?
    `, [cpf]);
    if (dados_motorista.length == 0) {
      return [];
    } else {
      const sql = `
      SELECT 
      SUBSTRING(motorista, 1, CHARINDEX('-', motorista + '-') - 1) AS nome,
      SUBSTRING(motorista, CHARINDEX('-', motorista) + 2, 
              CASE WHEN CHARINDEX('-', motorista) > 0 THEN LEN(motorista) - CHARINDEX('-', motorista) 
                   ELSE LEN(motorista) END) AS matricula,
      veiculo,
      CONCAT(velocidadekmh,' KM') as velocidade,
      tipo_evento
      FROM [dbo].[ppo_sascar_velocidade]
      WHERE velocidadekmh > '87.0' 
      AND CONVERT(date,data,105) BETWEEN ? AND ?
      AND motorista <> 'Sem Motorista'
      AND SUBSTRING(motorista, 1, CHARINDEX('-', motorista + '-') - 1) LIKE ?
      AND SUBSTRING(motorista, CHARINDEX('-', motorista) + 2, 
                  CASE WHEN CHARINDEX('-', motorista) > 0 THEN LEN(motorista) - CHARINDEX('-', motorista) 
                       ELSE LEN(motorista) END) LIKE ?
      `;
      const infracoes = await mssqlPPO.raw(sql, [
        data_ini, data_fim,
        `%${dados_motorista[0]["nome"]}%`,
        `%${dados_motorista[0]["matricula"]}%`,
      ]);
      return infracoes;
    }
  }

  async interjornada(
    cpf: string,
    data_ini: string,
    data_fim: string
  ): Promise<any | undefined> {
    const interjornadas = await mssqlPPO.raw(`
      SELECT [NomeMotorista] as nome
        ,[cpf]
        ,[Data] as data
        ,[JornadaNormal] as jornada_normal
        ,[JornadaDiaria] as jornada_diaria
        ,[Interjornada] as interjornada
      FROM [dbo].[ppo_interjornada]
      WHERE Data BETWEEN ? AND ?
      AND cpf LIKE ?`, [data_ini, data_fim, `%${cpf}%`]);
    return interjornadas;
  }

  async atributos(): Promise<any | undefined> {
    const atributos = await mssqlPPO.raw(`
    SELECT 
    pr.id as id_rotulo,
    CASE WHEN TABELAS.TABLE_SCHEMA IS NULL THEN 'dbo' ELSE TABELAS.TABLE_SCHEMA END AS schemas,
    CASE WHEN TABELAS.TABLE_NAME  IS NULL THEN pr.tabela ELSE TABELAS.TABLE_NAME END AS tabela,
    CASE WHEN COLUNAS.COLUMN_NAME  IS NULL THEN pr.campo ELSE COLUNAS.COLUMN_NAME END AS coluna,
    pr.rotulo as rotulo
    FROM INFORMATION_SCHEMA.COLUMNS AS COLUNAS
    INNER JOIN INFORMATION_SCHEMA.TABLES  AS TABELAS ON TABELAS.TABLE_NAME = COLUNAS.TABLE_NAME
    RIGHT JOIN [dbo].[ppo_de_para_rotulo] AS pr ON pr.tabela = CONCAT ( TABELAS.TABLE_SCHEMA, '.',TABELAS.TABLE_NAME) and pr.campo = COLUNAS.COLUMN_NAME  
    `);

    const tabelasAgrupadas: any = [];

    atributos.forEach(
      (objeto: {
        id_rotulo: number;
        schemas: string;
        tabela: string;
        coluna: string;
        rotulo: string;
      }) => {
        tabelasAgrupadas.push({
          id_rotulo: objeto.id_rotulo,
          tabela: `${objeto.schemas}.${objeto.tabela}`,
          coluna: objeto.coluna,
          rotulo: objeto.rotulo,
        });
      }
    );
    return tabelasAgrupadas;
  }

  async demonstrativos(filter: Record<string, any>): Promise<any | undefined> {
    let clausula = "";
    const bindings: (string | number)[] = [];
    const allowed = ["cpf", "mes_avaliacao", "ano_avaliacao", "assinado", "permissoes", "app_erro"];
    for (const key of Object.keys(filter)) {
      if (!allowed.includes(key)) {
        throw new AppError("Filtro de demonstrativo invalido", 400);
      }
    }
    // O marcador legado suprime somente o erro por ausencia de dados.
    const app_erro = !Object.prototype.hasOwnProperty.call(filter, "app_erro");
    for (const column of ["cpf", "mes_avaliacao", "ano_avaliacao"]) {
      const value = filter[column];
      if (value === undefined || value === null) continue;
      if (typeof value !== "string" &&
          (typeof value !== "number" || !Number.isFinite(value))) {
        throw new AppError("Filtro de demonstrativo invalido", 400);
      }
      clausula += ` AND r.${column} LIKE ?`;
      bindings.push(`%${value}%`);
    }
    const signed = filter.assinado;
    if (isValid(signed)) {
      if (signed === "1" || signed === 1) {
        clausula += " AND c.file_link_signed IS NOT NULL";
      } else if (signed === "0" || signed === 0) {
        clausula += " AND c.file_link_signed IS NULL";
      } else {
        throw new AppError("Filtro de assinatura invalido", 400);
      }
    }
    // Compatibilidade com a lista legada de filiais entre aspas.
    // Nao constitui autorizacao: a origem da lista ainda e o cliente.
    const raw = filter.permissoes;
    if (typeof raw !== "string" || raw.length > 65536 ||
        !/^\s*'(?:[^'\r\n]|'')+'\s*(?:,\s*'(?:[^'\r\n]|'')+'\s*)*$/.test(raw)) {
      throw new AppError("Lista de filiais invalida ou ausente", 400);
    }
    const filiais: string[] = [];
    const pattern = /'((?:[^'\r\n]|'')+)'/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw)) !== null) {
      const filial = match[1].replace(/''/g, "'");
      if (!filial.trim() || filial.length > 255) {
        throw new AppError("Filial invalida", 400);
      }
      if (!filiais.includes(filial)) filiais.push(filial);
    }
    if (!filiais.length || filiais.length > 1000) {
      throw new AppError("Lista de filiais invalida", 400);
    }
    if (!filiais.includes("TODAS")) {
      clausula += ` AND g.filial IN(${filiais.map(() => "?").join(",")})`;
      bindings.push(...filiais);
    }

    const query = ` 
    SELECT DISTINCT r.nome_motorista as nome
    ,r.cpf
    ,r.mes_avaliacao
    ,r.ano_avaliacao 
	  ,c.file_link_signed
    ,g.filial
    FROM dbo.ppo_resultado r
    inner join dbo.ppo_parametros_grupo pg on pg.id = r.parametro_grupo_id
    inner join dbo.ppo_parametros p on p.id =  pg.parametro_id
    inner join dbo.ppo_grupos g on g.id = pg.grupo_id
	  left join ASSINADOR_DIGITAL.DBO.controle c on  CONCAT(
        SUBSTRING(c.cpf, 1, 3), 
        '.', 
        SUBSTRING(c.cpf, 4, 3), 
        '.', 
        SUBSTRING(c.cpf, 7, 3), 
        '-', 
        SUBSTRING(c.cpf, 10, 2)
    ) = r.cpf and  c.mes = r.mes_avaliacao and  c.ano = r.ano_avaliacao 
    WHERE 1=1
    AND r.ativo = 1
    ${clausula}
  `;

    const data = await mssqlPPO.raw(query, bindings);

    if (data.length == 0 && app_erro) {
      throw new AppError("Sem dados de demonstrativo", 400);
    }

    return data;
  }

  async resultado_ppo(
    cpf: string,
    mes: string,
    ano: string
  ): Promise<any | undefined> {
    const data_hash = await mssqlPPO.raw(`
    SELECT 
    CONCAT( r.cpf,'|',
    RTRIM(LTRIM(r.matricula)),'|',
    g.nome,'|',  g.empresa,'|',
    sum(cast(r.premio as float)),'|',
	  r.mes_avaliacao,'|',r.ano_avaliacao) as hash
    FROM 
    dbo.ppo_resultado r
    INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
    INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
    INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
    WHERE  r.cpf = ?
    AND r.mes_avaliacao = ?
    AND r.ano_avaliacao = ?
    AND r.ativo = 1
    GROUP BY 
    r.cpf,r.matricula,g.nome, g.empresa, r.mes_avaliacao,
    r.ano_avaliacao;
    `, [cpf, mes, ano]);

    const total = await mssqlPPO.raw(`
      SELECT 'R$ '+CONVERT(VARCHAR, CAST(SUM(CAST(premio as float)) AS MONEY), 1) as valor FROM dbo.ppo_resultado
      WHERE cpf = ?
      AND apto = 1
      AND ativo = 1
      AND mes_avaliacao = ?
      AND ano_avaliacao = ?
      `, [cpf, mes, ano]);
    const valores = await mssqlPPO.raw(` 
        WITH RankedData AS (
            SELECT 
                p.nome,
                CASE 
                    WHEN p.nome = 'INFRAÇÃO VELOCIDADE' AND TRY_CAST(r.dado_verificado AS INT) > 0 THEN 1
                    WHEN p.nome = 'INFRAÇÃO DE INTERJORNADA' AND TRY_CAST(r.dado_verificado AS INT) > 0 THEN 1
                    ELSE 0
                END AS ADICIONAL,
                CASE 
                    WHEN p.nome = 'AVALIAÇÃO' AND r.dado_verificado IS NULL THEN 1
                    ELSE 0
                END AS ADICIONAL_AVAL,
                CASE 
                    WHEN p.nome = 'KM' AND r.dado_verificado IS NULL THEN 1
                    ELSE 0
                END AS ADICIONAL_KM,
                r.dado_verificado,
                CASE 
                    WHEN r.dado_verificado IS NULL THEN 'R$ 0.00' 
                    ELSE 'R$ ' + CONVERT(VARCHAR, CAST(r.premio AS MONEY), 1) 
                END AS valor,
                r.apto,
                ROW_NUMBER() OVER (
                    PARTITION BY p.nome 
                    ORDER BY r.apto DESC 
                ) AS row_num
            FROM dbo.ppo_resultado r
            INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
            INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
            WHERE r.cpf = ?
            AND r.mes_avaliacao = ?
            AND r.ano_avaliacao = ?
            AND r.ativo = 1
        )
        SELECT DISTINCT
            nome,
            COALESCE(dado_verificado, 'Sem informação') AS dado_verificado,
            CASE 
                WHEN ADICIONAL = 1 AND apto = 0 THEN 'R$ 0.00' 
                ELSE valor 
            END AS valor,
            apto
        FROM RankedData
        WHERE row_num = 1 
        AND (ADICIONAL = 1 OR apto = 1 OR ADICIONAL_AVAL = 1 OR ADICIONAL_KM = 1);
    `, [cpf, mes, ano]);

    const dados_motorista = await mssqlPPO.raw(` 
    SELECT DISTINCT 
    r.nome_motorista AS nome,
    r.cpf,
    r.matricula,
    CASE 
        WHEN r.ppo_cancelado = 1 THEN 'Sim' 
        ELSE 'Não' 
    END AS cancelado,
    CASE 
        WHEN r.ppo_cancelado = 1 THEN 
            CASE 
                WHEN r.dado_verificado IS NULL THEN r.observacao
                ELSE r.observacao + ' | ' + r.dado_verificado + ' KM' 
            END
        ELSE 
            CASE 
                WHEN r.observacao IS NOT NULL THEN r.observacao 
                ELSE 'Sem Observação' 
            END 
    END AS observacao,
    CONCAT(r.mes_avaliacao, '/', r.ano_avaliacao) AS mes_ano,
    pgr.nome as nome_grupo,
    pgr.filial as filial
FROM 
    dbo.ppo_resultado r
INNER JOIN 
    dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
JOIN 
    dbo.ppo_parametros p ON p.id = pg.parametro_id
INNER JOIN
    dbo.ppo_grupos pgr ON pgr.id = pg.grupo_id
    WHERE r.cpf = ?
    AND r.mes_avaliacao = ?
    AND r.ano_avaliacao = ?
    AND r.ativo = 1
  `, [cpf, mes, ano]);
    if (dados_motorista.length == 0) {
      throw new AppError("Sem dados para gerar demonstrativo", 400);
    }
    const hash = encrypt(data_hash[0]["hash"]);

    const update_hash = await mssqlPPO("dbo.ppo_resultado") //update hash
      .update({ hash: hash })
      .where("cpf", cpf)
      .andWhere("mes_avaliacao", mes)
      .andWhere("ano_avaliacao", ano);

    return {
      dados_motorista: dados_motorista[0],
      valores: valores,
      total: total[0]["valor"] ? total[0]["valor"] : "R$ 0.00",
      hash: hash,
    };
  }

  private filtrosMotoristas(query: Record<string, any>, excel: boolean) {
    let filtro = "";
    let filtroTot = "";
    const bindings: string[] = [];
    const bindingsTot: string[] = [];
    let ativo: string | undefined;
    const add = (column: string, totalColumn: string, exact: boolean) => {
      const value = query?.[column];
      if (!isValid(value)) return;
      if (typeof value !== "string" &&
          (typeof value !== "number" || !Number.isFinite(value))) {
        throw new AppError("Filtro de motorista invalido", 400);
      }
      const text = String(value);
      if (column === "ativo" && !/^[01]$/.test(text)) {
        throw new AppError("Filtro ativo invalido", 400);
      }
      if (column === "tipo" && !/^[12]$/.test(text)) {
        throw new AppError("Filtro tipo invalido", 400);
      }
      if (column === "ativo") ativo = text;
      const op = exact ? " = ?" : " LIKE ?";
      const binding = exact ? text : `%${text}%`;
      filtro += ` AND ${column}${op}`;
      bindings.push(binding);
      if (!excel) {
        filtroTot += ` AND ${totalColumn}${op}`;
        bindingsTot.push(binding);
      }
    };
    add("cpf", "r.cpf", false);
    if (!excel) {
      add("ativo", "r.ativo", true);
      add("tipo", "r.tipo", true);
    }
    add("matricula", "r.matricula", false);
    add("nome_motorista", "r.nome_motorista", false);
    add("mes_avaliacao", "r.mes_avaliacao", false);
    add("ano_avaliacao", "r.ano_avaliacao", false);
    add("ppo_cancelado", "r.ppo_cancelado", false);
    if (excel) {
      add("ativo", "r.ativo", true);
      add("tipo", "r.tipo", true);
    } else {
      add("grupo", "g.nome", false);
    }
    const raw = query?.permissoes;
    if (typeof raw !== "string" || raw.length > 65536 ||
        !/^\s*'(?:[^'\r\n]|'')+'\s*(?:,\s*'(?:[^'\r\n]|'')+'\s*)*$/.test(raw)) {
      throw new AppError("Lista de filiais invalida ou ausente", 400);
    }
    const filiais: string[] = [];
    const pattern = /'((?:[^'\r\n]|'')+)'/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw)) !== null) {
      const filial = match[1].replace(/''/g, "'");
      if (!filial.trim() || filial.length > 255) throw new AppError("Filial invalida", 400);
      if (!filiais.includes(filial)) filiais.push(filial);
    }
    if (!filiais.length || filiais.length > 1000) throw new AppError("Lista de filiais invalida", 400);
    // Preserva o alcance legado. Nao constitui autorizacao do usuario.
    if (!filiais.includes("TODAS")) {
      const placeholders = filiais.map(() => "?").join(",");
      if (excel) {
        filtro += ` AND filial IN (${placeholders})`;
        bindings.push(...filiais);
      } else {
        filtroTot += ` AND g.filial IN (${placeholders})`;
        bindingsTot.push(...filiais);
      }
    }
    return { filtro, filtroTot, bindings, bindingsTot, ativo };
  }

  private competenciaMotoristas(mes: any, ano: any, excel: boolean): [string, string] {
    // A listagem admite filtros de competencia vazios no frontend legado.
    // Mantem a conversao textual anterior para ausencias, sem concatenar SQL.
    const valid = (v: any, pattern: RegExp) =>
      (typeof v === "string" || typeof v === "number") && pattern.test(String(v));
    if ((excel || isValid(mes)) && !valid(mes, /^(0?[1-9]|1[0-2])$/)) {
      throw new AppError("Mes do relatorio invalido", 400);
    }
    if ((excel || isValid(ano)) && (!valid(ano, /^[0-9]{4}$/) || Number(ano) < 1)) {
      throw new AppError("Ano do relatorio invalido", 400);
    }
    return [String(mes), String(ano)];
  }

  async relatorio_motoristas(
    query: Record<string, any>,
    page = 1,
    pageSize = 5
  ): Promise<any | undefined> {
    const realPage = isNaN(Number(page)) || Number(page) < 1 ? 1 : Number(page);

    const offset = (realPage - 1) * pageSize;
    if (!Number.isSafeInteger(realPage) || !Number.isSafeInteger(pageSize) ||
        pageSize < 1 || pageSize > 1000 || !Number.isSafeInteger(offset) ||
        offset < 0 || offset > 2147483647) {
      throw new AppError("Paginacao de motoristas invalida", 400);
    }
    const [mes, ano] = this.competenciaMotoristas(query?.mes_avaliacao, query?.ano_avaliacao, false);
    const { filtro, filtroTot, bindings, bindingsTot, ativo } = this.filtrosMotoristas(query, false);
    const ativoQuery = ativo === undefined ? "" : " AND ativo = @filtroAtivo";
    const ativoQueryAs = ativo === undefined ? "" : " AND r.ativo = @filtroAtivo";
    const declareAtivo = ativo === undefined ? "" : "DECLARE @filtroAtivo BIT = ?;";

    const sqlTot = `
    select count(distinct(r.cpf)) as total from ppo_resultado r 
      inner join ppo_parametros_grupo p on p.id = r.parametro_grupo_id
      inner join ppo_grupos g on g.id=p.grupo_id
      where 1=1
      ${filtroTot}
    `;

    const tot = await mssqlPPO.raw(sqlTot, bindingsTot);

    const sql = `
    ${declareAtivo}
    DECLARE @tabelaRelatorio TABLE
    (
    id int,
    empresa NVARCHAR(255) NULL,
    grupo NVARCHAR(255) NULL,
    matricula  NVARCHAR(255) NULL,
    cpf NVARCHAR(255) NULL,
    nome_motorista NVARCHAR(255) NULL,
    QtdeEventosInterjornada NVARCHAR(255) NULL,
    QtdeEventosVelocidade  NVARCHAR(255) NULL,
    NotaAvaliacaoMotorista NVARCHAR(255) NULL ,
    KmRodado  NVARCHAR(255) NULL,
    ValorInterjornada DECIMAL(10,2) NULL,
    ValorVelocidade DECIMAL(10,2) NULL,
    ValorAvaliacao DECIMAL(10,2) NULL,
    ValorKMRodado DECIMAL(10,2) NULL,
    Total DECIMAL(10,2) NULL,
    ppo_cancelado BIT NULL,
    observacao NVARCHAR(MAX) NULL,
          mes_avaliacao NVARCHAR(10) NULL,
          ano_avaliacao NVARCHAR(10) NULL,
          ativo BIT NULL,
          tipo int NULL
   );

DECLARE @CPF_MOT VARCHAR(20),
        @Contador INT = 0,
            @PPO_Cancelado INT,
                @Column1 NVARCHAR(MAX),
                @Column2 NVARCHAR(MAX),
                @ColumnKM NVARCHAR(MAX),
                @mes NVARCHAR(2) = ?,
                @ano NVARCHAR(4) = ?;

DECLARE PPO_Cursor CURSOR FOR
      SELECT DISTINCT (r.cpf) FROM ppo_resultado r 
        INNER JOIN ppo_parametros_grupo p ON p.id = r.parametro_grupo_id
        INNER JOIN ppo_grupos g ON g.id=p.grupo_id
        where 1=1
        ${filtroTot}
        ORDER BY r.cpf ASC
        OFFSET ? ROWS
        FETCH NEXT  ? ROWS ONLY
        


OPEN PPO_Cursor;

FETCH NEXT FROM PPO_Cursor INTO
    @CPF_MOT;

WHILE @@FETCH_STATUS = 0
BEGIN
    SET @Contador = @Contador + 1; --id linha motorista

        -- verificando se o ppo foi cancelado
        SELECT  @PPO_Cancelado = COUNT(0) FROM [dbo].[ppo_resultado] WHERE cpf =  @CPF_MOT
        AND ppo_cancelado = 1
        AND mes_avaliacao = @mes
        AND ano_avaliacao =  @ano
        ${ativoQuery}

    IF @PPO_Cancelado > 0
      BEGIN

      SET @ColumnKM = NULL;
      SET @Column1 = NULL;
      SET @Column2 = NULL;

      -- busca KM
        SELECT 
            TOP 1
              @ColumnKM = COALESCE(SUM(distancia), 0)
        FROM ppo_distancia_percorrida_fleet
        WHERE motorista  like   ''+'%'+ @CPF_MOT+'%'+''
            AND MONTH(created_at) = CONVERT(INT,@mes)+1
            AND YEAR(created_at) = CONVERT(INT,@ano)
            AND veiculo = 'Todos'



        -- insert ppo cancelado
                 INSERT INTO @tabelaRelatorio
                 SELECT  @Contador,g.empresa,g.nome,r.matricula,r.cpf,r.nome_motorista,0,0,0,CASE WHEN @ColumnKM IS NULL THEN 0 ELSE @ColumnKM END,0,0,0,0,0,r.ppo_cancelado,r.observacao,r.mes_avaliacao,r.ano_avaliacao,r.ativo,r.tipo  FROM [dbo].[ppo_resultado] r
         INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
         INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
         WHERE cpf = @CPF_MOT
         AND ppo_cancelado = 1
                 AND mes_avaliacao = @mes
             AND ano_avaliacao =  @ano
             ${ativoQueryAs}
      END
    ELSE
      BEGIN

        SET @ColumnKM = NULL;
        SET @Column1 = NULL;
        SET @Column2 = NULL;

            -- insere dados motorista
                INSERT INTO @tabelaRelatorio (id,Empresa,Grupo,matricula,cpf,nome_motorista,PPO_Cancelado,Observacao,mes_avaliacao,ano_avaliacao,ativo,tipo)
        SELECT DISTINCT  @Contador,g.empresa,g.nome,r.matricula,r.cpf,r.nome_motorista,r.ppo_cancelado,NULL,r.mes_avaliacao,r.ano_avaliacao,r.ativo,r.tipo from [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        WHERE cpf = @CPF_MOT
                AND mes_avaliacao = @mes
                AND ano_avaliacao =  @ano
                ${ativoQueryAs}

                --insere avalicao
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'AVALIAÇÃO'
              AND mes_avaliacao = @mes
              AND ano_avaliacao =  @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET NotaAvaliacaoMotorista = ISNULL(@Column1,0),
           ValorAvaliacao  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere avalicao

        SET @Column1 = NULL;
        SET @Column2 = NULL;
           --insere INFRAÇÃO VELOCIDADE
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'INFRAÇÃO VELOCIDADE'
              AND mes_avaliacao = @mes
              AND ano_avaliacao =  @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET QtdeEventosVelocidade = ISNULL(@Column1,0),
           ValorVelocidade  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere INFRAÇÃO VELOCIDADE

        SET @Column1 = NULL;
        SET @Column2 = NULL;
           --insere INFRAÇÃO DE INTERJORNADA
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'INFRAÇÃO DE INTERJORNADA'
              AND mes_avaliacao = @mes
              AND ano_avaliacao = @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET QtdeEventosInterjornada = ISNULL(@Column1,0),
           ValorInterjornada  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere INFRAÇÃO DE INTERJORNADA

        SET @Column1 = NULL;
        SET @Column2 = NULL;
           --insere KM
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'KM'
              AND mes_avaliacao = @mes
              AND ano_avaliacao = @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET KmRodado = ISNULL(@Column1,0),
           ValorKMRodado  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere KM

           -- INSERE TOTAL
           -- O total deve refletir exatamente a soma dos quatro valores
           -- exibidos no relatorio. Antes, o codigo somava todos os registros
           -- aptos de ppo_resultado, o que duplicava/triplicava o premio quando
           -- existiam registros repetidos para um mesmo parametro.
           UPDATE @tabelaRelatorio
           SET Total =
               ISNULL(ValorInterjornada, 0)
             + ISNULL(ValorVelocidade, 0)
             + ISNULL(ValorAvaliacao, 0)
             + ISNULL(ValorKMRodado, 0)
           WHERE id = @Contador

      END

    FETCH NEXT FROM PPO_Cursor INTO  -- Busque a próxima linha
        @CPF_MOT;
END
CLOSE PPO_Cursor; -- Feche o cursor
DEALLOCATE PPO_Cursor; -- Libere recursos do cursor

select * from @tabelaRelatorio
WHERE 1=1
${filtro}
    `;

    const results = await mssqlPPO.raw(sql, [
      ...(ativo === undefined ? [] : [ativo]), mes, ano,
      ...bindingsTot, offset, pageSize, ...bindings
    ]);
    const totalRegisters = Number(tot[0]["total"]) || 0;

    return {
      page: realPage,
      total_pages: Math.ceil(totalRegisters / pageSize),
      total_registers: totalRegisters,
      results: results,
    };
  }

  async searchExcel(
    query: Record<string, any>,
    pageSize = 5
  ): Promise<any | undefined> {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1200000) {
      throw new AppError("Limite Excel de motoristas invalido", 400);
    }
    const [mes, ano] = this.competenciaMotoristas(query?.date_execel_inicio, query?.date_execel_fim, true);
    const { filtro, bindings, ativo } = this.filtrosMotoristas(query, true);
    const ativoQuery = ativo === undefined ? "" : " AND ativo = @filtroAtivo";
    const ativoQueryAs = ativo === undefined ? "" : " AND r.ativo = @filtroAtivo";
    const declareAtivo = ativo === undefined ? "" : "DECLARE @filtroAtivo BIT = ?;";

    const sql = `
    ${declareAtivo}
    DECLARE @tabelaRelatorio TABLE
    (
    id int,
    empresa NVARCHAR(255) NULL,
    filial NVARCHAR(255) NULL,
    grupo NVARCHAR(255) NULL,
    matricula  NVARCHAR(255) NULL,
    cpf NVARCHAR(255) NULL,
    nome_motorista NVARCHAR(255) NULL,
    QtdeEventosInterjornada NVARCHAR(255) NULL,
    QtdeEventosVelocidade  NVARCHAR(255) NULL,
    NotaAvaliacaoMotorista NVARCHAR(255) NULL ,
    KmRodado  NVARCHAR(255) NULL,
    ValorInterjornada DECIMAL(10,2) NULL,
    ValorVelocidade DECIMAL(10,2) NULL,
    ValorAvaliacao DECIMAL(10,2) NULL,
    ValorKMRodado DECIMAL(10,2) NULL,
    Total DECIMAL(10,2) NULL,
    ppo_cancelado BIT NULL,
    observacao NVARCHAR(MAX) NULL,
          mes_avaliacao NVARCHAR(10) NULL,
          ano_avaliacao NVARCHAR(10) NULL,
          ativo BIT NULL,
          tipo int NULL
   );

DECLARE @CPF_MOT VARCHAR(20),
        @Contador INT = 0,
            @PPO_Cancelado INT,
                @Column1 NVARCHAR(MAX),
                @Column2 NVARCHAR(MAX),
                @ColumnKM NVARCHAR(MAX),
                @mes NVARCHAR(2) = ?,
                @ano NVARCHAR(4) = ?;

DECLARE PPO_Cursor CURSOR FOR
    SELECT DISTINCT cpf
    FROM [dbo].[ppo_resultado]
    WHERE mes_avaliacao = @mes
        AND ano_avaliacao =  @ano

OPEN PPO_Cursor;

FETCH NEXT FROM PPO_Cursor INTO
    @CPF_MOT;

WHILE @@FETCH_STATUS = 0
BEGIN
    SET @Contador = @Contador + 1; --id linha motorista

        -- verificando se o ppo foi cancelado
        SELECT  @PPO_Cancelado = COUNT(0) FROM [dbo].[ppo_resultado] WHERE cpf =  @CPF_MOT
        AND ppo_cancelado = 1
        AND mes_avaliacao = @mes
        AND ano_avaliacao =  @ano
        ${ativoQuery}

    IF @PPO_Cancelado > 0
      BEGIN
       
      SET @ColumnKM = NULL;
      SET @Column1 = NULL;
      SET @Column2 = NULL;
      
      -- busca KM
        SELECT 
          TOP 1
              @ColumnKM = COALESCE(SUM(distancia), 0)
        FROM ppo_distancia_percorrida_fleet
        WHERE motorista  like   ''+'%'+ @CPF_MOT+'%'+''
            AND MONTH(created_at) = CONVERT(INT,@mes)+1
            AND YEAR(created_at) = CONVERT(INT,@ano)
            AND veiculo = 'Todos'


        -- insert ppo cancelado
                 INSERT INTO @tabelaRelatorio
                 SELECT  @Contador,g.empresa,g.filial,g.nome,r.matricula,r.cpf,r.nome_motorista,0,0,0,CASE WHEN @ColumnKM IS NULL THEN 0 ELSE @ColumnKM END,0,0,0,0,0,r.ppo_cancelado,r.observacao,r.mes_avaliacao,r.ano_avaliacao,r.ativo,r.tipo FROM [dbo].[ppo_resultado] r
         INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
         INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
         WHERE cpf = @CPF_MOT
         AND ppo_cancelado = 1
                 AND mes_avaliacao = @mes
             AND ano_avaliacao =  @ano
             ${ativoQueryAs}
      END
    ELSE
      BEGIN

        SET @ColumnKM = NULL;
        SET @Column1 = NULL;
        SET @Column2 = NULL;
            -- insere dados motorista
                INSERT INTO @tabelaRelatorio (id,Empresa,filial,Grupo,matricula,cpf,nome_motorista,PPO_Cancelado,Observacao,mes_avaliacao,ano_avaliacao,ativo,tipo)
        SELECT DISTINCT  @Contador,g.empresa,g.filial,g.nome,r.matricula,r.cpf,r.nome_motorista,r.ppo_cancelado,NULL,r.mes_avaliacao,r.ano_avaliacao,r.ativo,r.tipo from [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        WHERE cpf = @CPF_MOT
                AND mes_avaliacao = @mes
            AND ano_avaliacao =  @ano
            ${ativoQueryAs}

                --insere avalicao
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'AVALIAÇÃO'
              AND mes_avaliacao = @mes
              AND ano_avaliacao =  @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET NotaAvaliacaoMotorista = ISNULL(@Column1,0),
           ValorAvaliacao  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere avalicao
        
         SET @Column1 = NULL;
         SET @Column2 = NULL;

           --insere INFRAÇÃO VELOCIDADE
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'INFRAÇÃO VELOCIDADE'
              AND mes_avaliacao = @mes
              AND ano_avaliacao =  @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET QtdeEventosVelocidade = ISNULL(@Column1,0),
           ValorVelocidade  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere INFRAÇÃO VELOCIDADE

          SET @Column1 = NULL;
          SET @Column2 = NULL;
           --insere INFRAÇÃO DE INTERJORNADA
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'INFRAÇÃO DE INTERJORNADA'
              AND mes_avaliacao = @mes
              AND ano_avaliacao = @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

           UPDATE @tabelaRelatorio
           SET QtdeEventosInterjornada = ISNULL(@Column1,0),
           ValorInterjornada  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere INFRAÇÃO DE INTERJORNADA

        SET @Column1 = NULL;
        SET @Column2 = NULL;
           --insere KM
                SELECT
          top 1
          @Column1 = r.dado_verificado,
          @Column2 = CASE WHEN apto = 1 THEN r.premio ELSE '0' END
        FROM [dbo].[ppo_resultado] r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        INNER JOIN dbo.ppo_grupos g ON g.id = pg.grupo_id
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE cpf = @CPF_MOT
          AND p.nome = 'KM'
              AND mes_avaliacao = @mes
              AND ano_avaliacao = @ano
              ${ativoQueryAs}
       ORDER BY apto DESC

       
           UPDATE @tabelaRelatorio
           SET KmRodado = ISNULL(@Column1,0),
           ValorKMRodado  = ISNULL(@Column2,0)
           WHERE id =  @Contador
           --fim insere KM

           -- INSERE TOTAL
           -- O total deve refletir exatamente a soma dos quatro valores
           -- exibidos no relatorio. Antes, o codigo somava todos os registros
           -- aptos de ppo_resultado, o que duplicava/triplicava o premio quando
           -- existiam registros repetidos para um mesmo parametro.
           UPDATE @tabelaRelatorio
           SET Total =
               ISNULL(ValorInterjornada, 0)
             + ISNULL(ValorVelocidade, 0)
             + ISNULL(ValorAvaliacao, 0)
             + ISNULL(ValorKMRodado, 0)
           WHERE id = @Contador
           -- INSERE TOTAL

      END

    FETCH NEXT FROM PPO_Cursor INTO  -- Busque a próxima linha
        @CPF_MOT;
END
CLOSE PPO_Cursor; -- Feche o cursor
DEALLOCATE PPO_Cursor; -- Libere recursos do cursor

select 
empresa as Empresa,
grupo as Grupo,
matricula as Matricula,
cpf as CPF,
nome_motorista AS 'Nome Motorista',
QtdeEventosInterjornada 'Qtde. Eventos Interjornada' ,
QtdeEventosVelocidade 'Qtde. Eventos Velocidade',
NotaAvaliacaoMotorista 'Nota Avaliação Motorista',
KmRodado as 'Km Rodados',
CONVERT(VARCHAR, CAST(ValorInterjornada AS MONEY), 1) as 'Valor Interjornada',
CONVERT(VARCHAR, CAST(ValorVelocidade AS MONEY), 1) as 'Valor Velocidade',
CONVERT(VARCHAR, CAST(ValorAvaliacao AS MONEY), 1) as 'Valor Avaliação',
CONVERT(VARCHAR, CAST(ValorKMRodado AS MONEY), 1) as 'Valor Km Rodado',
Total,
CASE WHEN ppo_cancelado=1 THEN 'Sim' ELSE 'Não'END as 'PPO Cancelado',
CASE WHEN observacao is null THEN 'Sem Observação' ELSE observacao END 'Observação',
mes_avaliacao as Mês,
ano_avaliacao as Ano,
CASE WHEN tipo = 1 THEN 'Automático' ELSE 'Manual' END 'Tipo PPO',
CASE WHEN ativo = 1 THEN 'Ativo' ELSE 'Removido' END 'Situação PPO'
from @tabelaRelatorio
WHERE 1=1
${filtro}
ORDER BY id ASC
OFFSET 0 ROWS
FETCH NEXT  ? ROWS ONLY
    `;

    const rows = await mssqlPPO.raw(sql, [
      ...(ativo === undefined ? [] : [ativo]), mes, ano, ...bindings, pageSize
    ]);
    return {
      results: rows,
    };
  }

  private filtrosDocumentos(query: Record<string, any>, excel: boolean): {
    filtro: string; bindings: string[];
  } {
    let filtro = "";
    const bindings: string[] = [];
    const like = (column: string, value: any) => {
      if (!isValid(value)) return;
      if (typeof value !== "string" &&
          (typeof value !== "number" || !Number.isFinite(value))) {
        throw new AppError("Filtro de documento invalido", 400);
      }
      filtro += ` AND ${column} LIKE ?`;
      bindings.push(`%${value}%`);
    };
    const status = (column: string, value: any) => {
      if (!isValid(value)) return;
      if (value === "IS NULL") filtro += ` AND ${column} IS NULL`;
      else if (value === "IS NOT NULL") filtro += ` AND ${column} IS NOT NULL`;
      else throw new AppError("Filtro de status de documento invalido", 400);
    };
    if (isValid(query?.cpf)) {
      if (typeof query.cpf !== "string") throw new AppError("Filtro CPF invalido", 400);
      like("ass.cpf", query.cpf.replace(".", "").replace(".", "").replace("-", ""));
    }
    status("viewed", query?.viewed);
    status("signed", query?.signed);
    if (excel) {
      // O modal envia mes e ano nos dois campos legados, nao datas completas.
      const mes = query?.date_execel_inicio;
      const ano = query?.date_execel_fim;
      if ((typeof mes !== "string" && typeof mes !== "number") ||
          (typeof ano !== "string" && typeof ano !== "number") ||
          !/^(0?[1-9]|1[0-2])$/.test(String(mes)) ||
          !/^[0-9]{4}$/.test(String(ano)) || Number(ano) < 1) {
        throw new AppError("Mes e ano da exportacao invalidos ou ausentes", 400);
      }
      const mesSemZero = String(Number(mes));
      const mesComZero = mesSemZero.length === 1 ? "0" + mesSemZero : mesSemZero;
      filtro += " AND mes IN (?,?) AND ano = ?";
      bindings.push(mesSemZero, mesComZero, String(ano));
    } else {
      like("mes", query?.mes);
      like("ano", query?.ano);
    }
    status("rejected", query?.rejected);
    // Mesmo contrato legado da listagem de demonstrativos. Nao e autorizacao.
    const raw = query?.permissoes;
    if (typeof raw !== "string" || raw.length > 65536 ||
        !/^\s*'(?:[^'\r\n]|'')+'\s*(?:,\s*'(?:[^'\r\n]|'')+'\s*)*$/.test(raw)) {
      throw new AppError("Lista de filiais invalida ou ausente", 400);
    }
    const filiais: string[] = [];
    const pattern = /'((?:[^'\r\n]|'')+)'/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw)) !== null) {
      const filial = match[1].replace(/''/g, "'");
      if (!filial.trim() || filial.length > 255) throw new AppError("Filial invalida", 400);
      if (!filiais.includes(filial)) filiais.push(filial);
    }
    if (!filiais.length || filiais.length > 1000) throw new AppError("Lista de filiais invalida", 400);
    if (!filiais.includes("TODAS")) {
      filtro += ` AND m.filial IN (${filiais.map(() => "?").join(",")})`;
      bindings.push(...filiais);
    }
    like("m.filial", query?.filial);
    like("m.motorista", query?.nome);
    return { filtro, bindings };
  }

  async relatorioDocumentosExcel(
    query: Record<string, any>,
    pageSize = 5
  ): Promise<any | undefined> {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1200000) {
      throw new AppError("Limite de documentos invalido", 400);
    }
    const { filtro, bindings } = this.filtrosDocumentos(query, true);

    const results = mssqlPPO.raw(`
    SELECT
    CONCAT(
            SUBSTRING(ass.cpf, 1, 3), 
            '.', 
            SUBSTRING(ass.cpf, 4, 3), 
            '.', 
            SUBSTRING(ass.cpf, 7, 3), 
            '-', 
            SUBSTRING(ass.cpf, 10, 2)) as cpf
        ,m.motorista as nome
		,m.filial
        ,link
        ,file_link_original
        ,file_link_signed
        ,CASE WHEN viewed is null THEN 0 ELSE 1 END as viewed
        ,viewed as viewed_data
        ,CASE WHEN signed is null THEN 0 ELSE 1 END as signed
        ,signed as signed_data
        ,CASE WHEN rejected is null THEN 0 ELSE 1 END as rejected
        ,rejected as rejected_data
        ,mes
        ,ano
        ,created_at 
        ,updated_at
    FROM ASSINADOR_DIGITAL.DBO.controle ass
	LEFT JOIN PPO.dbo.motoristas m on m.cpf =  CONCAT(
            SUBSTRING(ass.cpf, 1, 3), 
            '.', 
            SUBSTRING(ass.cpf, 4, 3), 
            '.', 
            SUBSTRING(ass.cpf, 7, 3), 
            '-', 
            SUBSTRING(ass.cpf, 10, 2))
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

  async relatorioDocumentos(
    query: Record<string, any>,
    page = 1,
    pageSize = 5
  ): Promise<any | undefined> {
    const realPage = isNaN(Number(page)) || Number(page) < 1 ? 1 : Number(page);

    const offset = (realPage - 1) * pageSize;
    if (!Number.isSafeInteger(realPage) || !Number.isSafeInteger(pageSize) ||
        pageSize < 1 || pageSize > 1000 || !Number.isSafeInteger(offset) ||
        offset < 0 || offset > 2147483647) {
      throw new AppError("Paginacao de documentos invalida", 400);
    }
    const { filtro, bindings } = this.filtrosDocumentos(query, false);

    const total = await mssqlPPO.raw(
      `SELECT COUNT(0) as total FROM ASSINADOR_DIGITAL.DBO.controle ass
       LEFT JOIN PPO.dbo.motoristas m on m.cpf =  CONCAT(
        SUBSTRING(ass.cpf, 1, 3), 
        '.', 
        SUBSTRING(ass.cpf, 4, 3), 
        '.', 
        SUBSTRING(ass.cpf, 7, 3), 
        '-', 
        SUBSTRING(ass.cpf, 10, 2))
       WHERE 1=1
       ${filtro}
      `, bindings
    );

    const sql = `
    SELECT
    CONCAT(
            SUBSTRING(ass.cpf, 1, 3), 
            '.', 
            SUBSTRING(ass.cpf, 4, 3), 
            '.', 
            SUBSTRING(ass.cpf, 7, 3), 
            '-', 
            SUBSTRING(ass.cpf, 10, 2)) as cpf
        ,m.motorista as nome
		,m.filial
        ,link
        ,file_link_original
        ,file_link_signed
        ,CASE WHEN viewed is null THEN 0 ELSE 1 END as viewed
        ,viewed as viewed_data
        ,CASE WHEN signed is null THEN 0 ELSE 1 END as signed
        ,signed as signed_data
        ,CASE WHEN rejected is null THEN 0 ELSE 1 END as rejected
        ,rejected as rejected_data
        ,mes
        ,ano
        ,created_at 
        ,updated_at
    FROM ASSINADOR_DIGITAL.DBO.controle ass
	LEFT JOIN PPO.dbo.motoristas m on m.cpf =  CONCAT(
            SUBSTRING(ass.cpf, 1, 3), 
            '.', 
            SUBSTRING(ass.cpf, 4, 3), 
            '.', 
            SUBSTRING(ass.cpf, 7, 3), 
            '-', 
            SUBSTRING(ass.cpf, 10, 2))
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

  async motorista_by_grupo(cpf: string, permissoes: string): Promise<any> {
    if (typeof cpf !== "string" ||
        !/^(?:[0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})$/.test(cpf)) {
      throw new AppError("CPF invalido", 400);
    }
    // Compatibilidade com o formato legado; a lista do cliente nao e autorizacao.
    if (typeof permissoes !== "string" || permissoes.length > 65536 ||
        !/^\s*'(?:[^'\r\n]|'')+'\s*(?:,\s*'(?:[^'\r\n]|'')+'\s*)*$/.test(permissoes)) {
      throw new AppError("Lista de filiais invalida ou ausente", 400);
    }
    const filiais: string[] = [];
    const pattern = /'((?:[^'\r\n]|'')+)'/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(permissoes)) !== null) {
      const filial = match[1].replace(/''/g, "'");
      if (!filial.trim() || filial.length > 255) throw new AppError("Filial invalida", 400);
      if (!filiais.includes(filial)) filiais.push(filial);
    }
    if (!filiais.length || filiais.length > 1000) {
      throw new AppError("Lista de filiais invalida", 400);
    }
    // Preserva o retorno especial legado somente para os dois marcadores exatos.
    // Nao usar este retorno como prova de permissao no servidor.
    if (filiais.includes("TODAS") && filiais.includes("HISTORICO")) return [{}];
    const sql = `SELECT * FROM dbo.VW_DADO_MOTORISTA_PPO
      WHERE RA_CIC = ?
      AND M0_FILIAL IN (${filiais.map(() => "?").join(",")})
      `;
    return mssqlPPOView.raw(sql, [cpf, ...filiais]);
  }
}
