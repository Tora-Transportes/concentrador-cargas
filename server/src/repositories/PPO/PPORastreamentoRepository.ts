import { mssqlPPO } from "../../database";
import AppError from "../../models/AppError";
import TokenAd from "../../models/TokenAd";

interface Motorista {
  nome: string;
  cpf: string;
  matricula: string;
  filial: string;
  empresa: string;
  cod_empresa: string;
  status: string;
}

interface ValorItem {
  item: string;
  referencia: string;
  valor: string; // ou `number` se for convertido posteriormente
}

interface ItemSelect {
  value: string;
  label: string;
}

interface DadosMotorista {
  motorista: Motorista;
  motivo: string;
  mes: string;
  ano: string;
  valores: ValorItem[];
  item: ItemSelect;
}

interface IPPORastreamentoRepository {
  create(data: DadosMotorista, user: string): Promise<any>;
}
const isValid = (value: string | null | undefined) =>
  !["", null, undefined, "null", "undefined"].includes(value);

export class PPORastreamentoRepository implements IPPORastreamentoRepository {
  // A filial do Protheus pode ser compartilhada por vários grupos PPO.
  // Resolver uma única vez; não escolher TOP 1 entre grupos diferentes.
  private async resolverGrupo(trx: any, data: DadosMotorista, cpf: string): Promise<number> {
    const cadastro = await trx.raw(`
      SELECT RA_CIC, RA_MAT, M0_FILIAL, COD_FILIAL, VALIDACAO
      FROM dbo.VW_VALIDACAO_GRUPO_PPO
      WHERE REPLACE(REPLACE(REPLACE(RA_CIC, '.', ''), '-', ''), ' ', '') = ?
    `, [cpf]);
    if (cadastro.length !== 1) {
      throw new AppError("Não foi possível identificar um cadastro único do motorista na view PPO.", 400);
    }
    const mot = cadastro[0];
    if (String(mot.RA_MAT).trim() !== String(data.motorista.matricula).trim()) {
      throw new AppError("Matrícula divergente do cadastro atual do motorista.", 400);
    }
    const validacao = String(mot.VALIDACAO).trim();
    const filial = String(mot.M0_FILIAL || "").trim();
    if (!filial || !["0", "1"].includes(validacao)) {
      throw new AppError("Cadastro do motorista sem filial/grupo válido.", 400);
    }
    let grupos: any[];
    if (validacao === "1") {
      // O ID do vínculo explícito é mais seguro do que comparar apenas nomes.
      grupos = await trx.raw(`
        SELECT DISTINCT g.id, g.nome
        FROM dbo.ppo_grupo_motorista pgm
        INNER JOIN dbo.ppo_grupos g ON g.id = pgm.grupo_id
        WHERE REPLACE(REPLACE(REPLACE(pgm.cpf, '.', ''), '-', ''), ' ', '') = ?
          AND pgm.active = 1
      `, [cpf]);
      if (grupos.length !== 1 || String(grupos[0].nome).trim() !== filial) {
        throw new AppError("Vínculo personalizado do motorista ambíguo ou divergente da view PPO.", 400);
      }
    } else {
      // Mesma ideia de identificação do grupo padrão usada pelo Calculador:
      // empresa + filial + nome do grupo contendo a filial, sem TOP 1.
      grupos = await trx.raw(`
        SELECT g.id, g.nome
        FROM dbo.ppo_grupos g
        WHERE g.empresa = ? AND g.filial = ? AND CHARINDEX(?, g.nome) > 0
      `, [String(mot.COD_FILIAL).trim(), filial, filial]);
      if (grupos.length !== 1) {
        throw new AppError("Grupo padrão não encontrado ou ambíguo para a empresa/filial do motorista. Revise os vínculos.", 400);
      }
    }
    const grupoId = Number(grupos[0].id);
    if (!Number.isInteger(grupoId) || grupoId <= 0) {
      throw new AppError("Grupo PPO inválido.", 400);
    }
    // Não trocar o grupo histórico silenciosamente em uma correção manual.
    const historico = await trx.raw(`
      SELECT DISTINCT pg.grupo_id
      FROM dbo.ppo_resultado r
      INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
      WHERE REPLACE(REPLACE(REPLACE(r.cpf, '.', ''), '-', ''), ' ', '') = ?
        AND r.mes_avaliacao = ? AND r.ano_avaliacao = ? AND r.tipo = 1
    `, [cpf, data.mes, data.ano]);
    if (historico.length > 1 || (historico.length === 1 && Number(historico[0].grupo_id) !== grupoId)) {
      throw new AppError("Grupo do cálculo automático diverge do vínculo atual. Necessária análise da competência antes da inclusão manual.", 400);
    }
    return grupoId;
  }

  async create(data: DadosMotorista, user: string) {
    const userName = TokenAd.getClaims(user).name;
    const now = new Date();
    const cpf = String(data.motorista.cpf || "").replace(/\D/g, "");
    if (!/^\d{11}$/.test(cpf) || !/^(0[1-9]|1[0-2])$/.test(String(data.mes)) || !/^\d{4}$/.test(String(data.ano))) {
      throw new AppError("CPF ou competência inválidos.", 400);
    }
    if (!Array.isArray(data.valores) || data.valores.length === 0) {
      throw new AppError("Informe os parâmetros do PPO Manual.", 400);
    }
    const itens = data.valores.map(v => String(v.item || "").trim().toUpperCase());
    if (itens.some(i => !i || i.includes("FATOR_EXCLUSIVO")) || new Set(itens).size !== itens.length) {
      throw new AppError("Parâmetros vazios, duplicados ou não permitidos no PPO Manual.", 400);
    }

    await mssqlPPO.transaction(async (trx) => {
      const grupoId = await this.resolverGrupo(trx, data, cpf);
      const existentes = await trx.raw(`
        SELECT TOP 1 id FROM dbo.ppo_resultado WITH (UPDLOCK, HOLDLOCK)
        WHERE REPLACE(REPLACE(REPLACE(cpf, '.', ''), '-', ''), ' ', '') = ?
          AND mes_avaliacao = ? AND ano_avaliacao = ? AND ativo = 1
      `, [cpf, data.mes, data.ano]);
      if (existentes.length > 0) {
        throw new AppError("Já existe PPO ativo nesta competência. Remova-o pelo fluxo autorizado antes de cadastrar outro.", 400);
      }
      // Na estrutura atual, o ID de uma regra também serve de vínculo do
      // pilar manual. Não aplicar faixas nem recalcular o valor manual.
      // Escolher um ID estável SOMENTE dentro do grupo resolvido.
      const regras = await trx.raw(`
        SELECT p.nome AS parametro, MIN(pg.id) AS parametro_grupo_id
        FROM dbo.ppo_parametros_grupo pg
        INNER JOIN dbo.ppo_parametros p ON p.id = pg.parametro_id
        WHERE pg.grupo_id = ? AND pg.ativo = 1
          AND p.nome NOT LIKE '%FATOR_EXCLUSIVO%'
        GROUP BY p.nome
      `, [grupoId]);
      const mapa = new Map<string, number>();
      for (const regra of regras) {
        const nome = String(regra.parametro).trim().toUpperCase();
        const id = Number(regra.parametro_grupo_id);
        if (mapa.has(nome) || !Number.isInteger(id) || id <= 0) {
          throw new AppError("Configuração de parâmetros do grupo inconsistente.", 400);
        }
        mapa.set(nome, id);
      }
      const ids = itens.map(item => {
        const id = mapa.get(item);
        if (id === undefined) {
          throw new AppError(`Parâmetro ${item} não está ativo no grupo PPO identificado (${grupoId}).`, 400);
        }
        return id;
      });
      for (let i = 0; i < data.valores.length; i++) {
        const valor = data.valores[i];
        await trx("ppo_resultado").insert({
          nome_motorista: data.motorista.nome,
          cpf: data.motorista.cpf,
          matricula: data.motorista.matricula,
          parametro_grupo_id: ids[i],
          dado_verificado: valor.referencia,
          premio: valor.valor,
          apto: 1,
          ppo_cancelado: 0,
          observacao: data.motivo,
          mes_avaliacao: data.mes,
          ano_avaliacao: data.ano,
          hash: null,
          created_at: now,
          updated_at: now,
          ativo: 1,
          tipo: 2,
        });
      }
      // Validação pós-inserção no mesmo contexto transacional.
      const gravados = await trx.raw(`
        SELECT COUNT(*) AS qtd, COUNT(DISTINCT pg.grupo_id) AS grupos,
               MIN(pg.grupo_id) AS grupo_id
        FROM dbo.ppo_resultado r
        INNER JOIN dbo.ppo_parametros_grupo pg ON pg.id = r.parametro_grupo_id
        WHERE REPLACE(REPLACE(REPLACE(r.cpf, '.', ''), '-', ''), ' ', '') = ?
          AND r.mes_avaliacao = ? AND r.ano_avaliacao = ? AND r.ativo = 1 AND r.tipo = 2
      `, [cpf, data.mes, data.ano]);
      const resumo = gravados[0];
      if (!resumo || Number(resumo.qtd) !== ids.length || Number(resumo.grupos) !== 1 || Number(resumo.grupo_id) !== grupoId) {
        throw new AppError("Validação do PPO Manual falhou. Nenhum registro foi confirmado.", 400);
      }
      await trx("ppo_rastreamento").insert({
        mes: data.mes,
        ano: data.ano,
        cpf: data.motorista.cpf,
        tipo: "insercao",
        tipo_ppo: 2,
        created_user: userName,
        created_at: now,
        observacao: data.motivo,
      });
    });
  }

  async search(
    query: Record<string, any>,
    page = 1,
    pageSize = 5
  ): Promise<any | undefined> {
    const numericPage = Number(page);
    const realPage = isNaN(numericPage) || numericPage < 1 ? 1 : numericPage;
    // O controller de exportacao utiliza page=0 e pageSize=1200000.
    if (!Number.isSafeInteger(realPage) || !Number.isSafeInteger(pageSize) ||
        pageSize < 1 || pageSize > 1200000) {
      throw new AppError("Paginação inválida.", 400);
    }
    const offset = (realPage - 1) * pageSize;
    if (!Number.isSafeInteger(offset) || offset > 2147483647) {
      throw new AppError("Paginação fora do intervalo permitido.", 400);
    }

    const clauses: string[] = [];
    const bindings: string[] = [];
    const columns = ["cpf", "mes", "ano", "tipo", "tipo_ppo"] as const;
    for (const column of columns) {
      const value = query?.[column];
      if (!isValid(value)) continue;
      if (typeof value !== "string" &&
          (typeof value !== "number" || !Number.isFinite(value))) {
        throw new AppError("Filtro de relatório inválido.", 400);
      }
      clauses.push(` AND ${column} LIKE ?`);
      bindings.push(`%${value}%`);
    }

    const inicio = query?.date_excel_inicio;
    const fim = query?.date_excel_fim;
    const hasInicio = isValid(inicio);
    const hasFim = isValid(fim);
    const validDate = (value: any): boolean => {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          value.slice(0, 4) === "0000") return false;
      const d = new Date(value + "T00:00:00.000Z");
      return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
    };
    if (hasInicio || hasFim) {
      if (!hasInicio || !hasFim || !validDate(inicio) || !validDate(fim) || inicio > fim) {
        throw new AppError("Período de relatório inválido.", 400);
      }
      // Manter a janela legada inclusiva ate 23:59:59, sem interpolar datas.
      clauses.push(" AND created_at BETWEEN CONVERT(datetime2(0), ?, 126) AND CONVERT(datetime2(0), ?, 126)");
      bindings.push(inicio + "T00:00:00", fim + "T23:59:59");
    }
    const filtro = clauses.join("");
    const total = await mssqlPPO.raw(
      `SELECT COUNT(0) as total FROM ppo_rastreamento WHERE 1=1 ${filtro}`,
      bindings.slice()
    );

    // Preservar os aliases da exportacao e a selecao convencional.
    const projection = isValid(query?.relatorio) ? `
          id,
          mes,
          ano,
          cpf as cpf_motorista,
          tipo,
          CASE WHEN tipo_ppo = 1 THEN 'Automático' ELSE 'Manual' END as tipo_ppo,
          created_user as criado_por,
          created_at as data_criacao` : "*";
    const sql = `SELECT ${projection} FROM ppo_rastreamento
      WHERE 1=1 ${filtro}
      ORDER BY id DESC
      OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`;
    const results = await mssqlPPO.raw(sql, [...bindings, offset, pageSize]);
    const totalRegisters = Number(total[0]["total"]) || 0;
    return {
      page: realPage,
      total_pages: Math.ceil(totalRegisters / pageSize),
      total_registers: totalRegisters,
      results: results,
    };
  }
}
