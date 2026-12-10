import { mssqlPPO } from "../../database";
import type { Knex } from "knex";
import AppError from "../../models/AppError";
import TokenAd from "../../models/TokenAd";

interface IPPOMotoristasGruposRepository {
  findByName(nome: string): Promise<IGrupoMotorista | undefined>;
  create(grupoMotorista: IGrupoMotorista, user: string): Promise<any>;
  index(id: string): Promise<IGrupoMotorista | undefined>;
  search(filter: Record<string, any>): Promise<any[]>;
  delete(id: number, user: string): Promise<void>;
  motoristasAtivos(): Promise<any[]>;
  driverIsLinked(cpf: string): Promise<IMotorisLiked[]>;
  relatorioHistoricoMovimentacoes(
    query: Record<string, any>,
    page?: number,
    pageSize?: number
  ): Promise<any | undefined>;
}

interface IMotorisLiked {
  id: number;
  cpf: string;
  nome: string;
  nome_grupo: string;
  grupo_id: number;
}

interface IGrupoMotorista {
  grupo_id: number;
  nome: string;
  cpf: string;
  codigo_motorista: string;
  filial: string;
  empresa: string;
  codigo_empresa: string;
  status: string;
  cod_usu_create: string;
}

const isValid = (value: string | null | undefined) =>
  !["", null, undefined, "null", "undefined"].includes(value);

export class PPOMotoristasGruposRepository
  implements IPPOMotoristasGruposRepository
{
  async index(id: string): Promise<IGrupoMotorista | undefined> {
    return await mssqlPPO("dbo.ppo_grupo_motorista").first().where("id", id);
  }

  async motoristasAtivos() {
    return await mssqlPPO.raw(`
      SELECT RA_NOME as nome
        ,RA_CIC as cpf
        ,RA_MAT as matricula
        ,M0_FILIAL as filial
        ,EMPRESA as empresa
        ,COD_FILIAL as cod_empresa
        ,TIPO_STATUS as status 
      FROM dbo.VW_VALIDACAO_GRUPO_PPO
`);
  }

  private validarPeriodo(): void {
    const dia = new Date().getDate();
    if (dia >= 1 && dia <= 5) {
      throw new AppError(
        "Alterações de grupo estão bloqueadas entre os dias 1 e 5 devido ao cálculo do PPO.",
        400
      );
    }
  }

  private idValido(valor: unknown): number {
    if (typeof valor !== "number" &&
        (typeof valor !== "string" || !/^[0-9]+$/.test(valor))) {
      throw new AppError("Identificador inválido", 400);
    }
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 2147483647) {
      throw new AppError("Identificador inválido", 400);
    }
    return id;
  }

  private cpfNormalizado(valor: unknown): string {
    if (typeof valor !== "string" ||
        !/^(?:[0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})$/.test(valor.trim())) {
      throw new AppError("CPF inválido", 400);
    }
    return valor.trim().replace(/[.\-]/g, "");
  }

  private responsavel(user: string): string {
    const nome = TokenAd.getClaims(user).name;
    if (typeof nome !== "string" || !nome.trim()) {
      throw new AppError("Responsável não identificado", 400);
    }
    return nome;
  }

  private dadosVinculo(grupo: IGrupoMotorista, nomeUsuario: string) {
    if (!grupo || typeof grupo !== "object" || Array.isArray(grupo)) {
      throw new AppError("Dados do vínculo inválidos", 400);
    }
    const campos = ["grupo_id", "nome", "cpf", "codigo_motorista", "filial",
      "empresa", "codigo_empresa", "status"];
    const entrada = grupo as unknown as Record<string, unknown>;
    if (Object.keys(entrada).some(c => campos.indexOf(c) < 0)) {
      throw new AppError("Campo não permitido no vínculo", 400);
    }
    this.cpfNormalizado(grupo.cpf);
    if (typeof grupo.nome !== "string" || !grupo.nome.trim()) {
      throw new AppError("Nome do motorista obrigatório", 400);
    }
    const dados: Record<string, any> = {
      grupo_id: this.idValido(grupo.grupo_id), cpf: grupo.cpf.trim(), nome: grupo.nome,
      cod_usu_create: nomeUsuario, active: 1,
    };
    for (const c of campos.slice(3)) {
      const v = entrada[c];
      if (v === null || typeof v === "string") dados[c] = v;
      else if (c === "codigo_empresa" && typeof v === "number" && Number.isSafeInteger(v)) dados[c] = String(v);
      else throw new AppError("Dados cadastrais do motorista inválidos", 400);
    }
    return dados;
  }

  // Serializa as movimentações deste repository antes de obter locks de grupo.
  // O lock pertence à transação, não à conexão do pool.
  private async bloquearMovimentacoes(trx: Knex.Transaction): Promise<void> {
    const r = await trx.raw(`
      DECLARE @rc INT;
      EXEC @rc = sys.sp_getapplock
        @Resource = N'PPO:VINCULOS:MOVIMENTACAO:V1',
        @LockMode = 'Exclusive', @LockOwner = 'Transaction',
        @LockTimeout = 5000, @DbPrincipal = 'public';
      SELECT @rc AS resultado;
    `);
    if (!Array.isArray(r) || r.length !== 1 ||
        (r[0].resultado !== 0 && r[0].resultado !== 1)) {
      throw new AppError("Não foi possível bloquear a movimentação. Tente novamente.", 409);
    }
  }

  // Mesmo protocolo da procedure de status: primeiro o grupo, depois os vínculos.
  private async bloquearGrupos(trx: Knex.Transaction, ids: number[]) {
    const grupos = new Map<number, boolean>();
    for (const id of Array.from(new Set(ids)).sort((a, b) => a - b)) {
      const rows = await trx.raw(`SELECT id, ativo FROM dbo.ppo_grupos
        WITH (UPDLOCK, HOLDLOCK) WHERE id = ?`, [id]);
      if (rows.length !== 1 || Number(rows[0].id) !== id ||
          ![true, false, 0, 1].includes(rows[0].ativo)) {
        throw new AppError("Grupo não encontrado ou inválido", 409);
      }
      grupos.set(id, rows[0].ativo === true || rows[0].ativo === 1);
    }
    return grupos;
  }

  private async vinculosAtuais(trx: Knex.Transaction, cpf: string, bloquear: boolean) {
    // As duas formas de CPF são equivalentes; NULL é tratado como vínculo pendente.
    const hint = bloquear ? "WITH (UPDLOCK, HOLDLOCK)" : "WITH (READCOMMITTEDLOCK)";
    return trx.raw(`SELECT id, grupo_id, cpf, active FROM dbo.ppo_grupo_motorista ${hint}
      WHERE REPLACE(REPLACE(LTRIM(RTRIM(cpf)), '.', ''), '-', '') = ?
      AND (active = 1 OR active IS NULL) ORDER BY id`, [cpf]);
  }

  private validarVinculos(rows: any[]): void {
    if (rows.length > 1 || rows.some(r => r.active !== true && r.active !== 1)) {
      throw new AppError("Vínculos inconsistentes. Necessária análise antes da movimentação.", 409);
    }
  }

  private async desativarVinculo(trx: Knex.Transaction, id: number): Promise<void> {
    const rows = await trx.raw(`
      DECLARE @afetados TABLE (id INT);
      UPDATE dbo.ppo_grupo_motorista SET active = 0
      OUTPUT inserted.id INTO @afetados WHERE id = ? AND active = 1;
      SELECT id FROM @afetados;`, [id]);
    if (rows.length !== 1 || Number(rows[0].id) !== id) {
      throw new AppError("Vínculo alterado durante a operação", 409);
    }
    const atual = await trx("dbo.ppo_grupo_motorista").where({ id }).first();
    if (!atual || (atual.active !== false && atual.active !== 0)) {
      throw new AppError("Desativação do vínculo não confirmada", 409);
    }
  }

  async create(grupo: IGrupoMotorista, user: string) {
    this.validarPeriodo();
    const dados = this.dadosVinculo(grupo, this.responsavel(user));
    const cpf = this.cpfNormalizado(dados.cpf);
    return mssqlPPO.transaction(async trx => {
      await this.bloquearMovimentacoes(trx);
      const antes = await this.vinculosAtuais(trx, cpf, false);
      this.validarVinculos(antes);
      const ids = [dados.grupo_id];
      if (antes.length) ids.push(this.idValido(antes[0].grupo_id));
      const grupos = await this.bloquearGrupos(trx, ids);
      if (grupos.get(dados.grupo_id) !== true) {
        throw new AppError("Não é permitido vincular motorista a grupo inativo", 409);
      }
      const atuais = await this.vinculosAtuais(trx, cpf, true);
      this.validarVinculos(atuais);
      if (antes.length !== atuais.length || (antes.length &&
          (antes[0].id !== atuais[0].id || antes[0].grupo_id !== atuais[0].grupo_id))) {
        throw new AppError("Vínculo modificado durante a operação", 409);
      }
      if (atuais.length && Number(atuais[0].grupo_id) === dados.grupo_id) {
        throw new AppError("Motorista já está no grupo", 409);
      }
      this.validarPeriodo();
      if (atuais.length) {
        const id = this.idValido(atuais[0].id);
        await this.desativarVinculo(trx, id);
        await this.createHistory(trx, id, "moved", dados.cod_usu_create, cpf);
      }
      const rows = await trx.raw(`
        DECLARE @novos TABLE (id INT);
        INSERT INTO dbo.ppo_grupo_motorista
          (grupo_id, nome, cpf, codigo_motorista, filial, empresa, codigo_empresa, status, cod_usu_create, active)
        OUTPUT inserted.id INTO @novos
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1);
        SELECT id FROM @novos;`, [dados.grupo_id, dados.nome, dados.cpf,
          dados.codigo_motorista, dados.filial, dados.empresa, dados.codigo_empresa,
          dados.status, dados.cod_usu_create]);
      if (rows.length !== 1) throw new AppError("Novo vínculo não confirmado", 409);
      const id = this.idValido(rows[0].id);
      const finais = await this.vinculosAtuais(trx, cpf, true);
      if (finais.length !== 1 || Number(finais[0].id) !== id ||
          Number(finais[0].grupo_id) !== dados.grupo_id ||
          (finais[0].active !== true && finais[0].active !== 1)) {
        throw new AppError("Estado final do vínculo inconsistente", 409);
      }
      await this.createHistory(trx, id, "create", dados.cod_usu_create, cpf);
      return id;
    });
  }

  async delete(id: number, user: string): Promise<void> {
    this.validarPeriodo();
    id = this.idValido(id);
    const nome = this.responsavel(user);
    await mssqlPPO.transaction(async trx => {
      await this.bloquearMovimentacoes(trx);
      const antes = await trx.raw(`SELECT id, grupo_id, cpf, active FROM dbo.ppo_grupo_motorista
        WITH (READCOMMITTEDLOCK) WHERE id = ?`, [id]);
      if (antes.length !== 1) throw new AppError("Vínculo não encontrado", 404);
      const cpf = this.cpfNormalizado(antes[0].cpf);
      await this.bloquearGrupos(trx, [this.idValido(antes[0].grupo_id)]);
      const atuais = await this.vinculosAtuais(trx, cpf, true);
      this.validarVinculos(atuais);
      if (!atuais.length || Number(atuais[0].id) !== id ||
          atuais[0].grupo_id !== antes[0].grupo_id) {
        throw new AppError("Vínculo não está ativo ou foi modificado", 409);
      }
      this.validarPeriodo();
      await this.desativarVinculo(trx, id);
      await this.createHistory(trx, id, "delete", nome, cpf);
    });
  }

  async findByName(nome: string): Promise<IGrupoMotorista | undefined> {
    return mssqlPPO("dbo.ppo_grupo_motorista")
      .select("*")
      .where("nome", nome)
      .first();
  }

  async driverIsLinked(cpf: string): Promise<IMotorisLiked[]> {
    const normalizado = this.cpfNormalizado(cpf);
    return mssqlPPO.raw(`
      SELECT pgm.id, pgm.nome, pgm.cpf, pg.nome AS nome_grupo, pgm.grupo_id
      FROM dbo.ppo_grupo_motorista pgm
      INNER JOIN dbo.ppo_grupos pg ON pg.id = pgm.grupo_id
      WHERE REPLACE(REPLACE(LTRIM(RTRIM(pgm.cpf)), '.', ''), '-', '') = ?
      AND pgm.active = 1`, [normalizado]);
  }

  private async createHistory(
    trx: Knex.Transaction, motoristas_grupos_id: number,
    status: "create" | "moved" | "delete", user_created: string, cpf: string
  ): Promise<void> {
    const ultima = await trx.raw(`
      SELECT TOP 1 pgmh.id AS id
      FROM dbo.ppo_grupo_motorista_historico pgmh
      INNER JOIN dbo.ppo_grupo_motorista pgm ON pgm.id = pgmh.motoristas_grupos_id
      WHERE REPLACE(REPLACE(LTRIM(RTRIM(pgm.cpf)), '.', ''), '-', '') = ?
      ORDER BY pgmh.id DESC`, [cpf]);
    const rows = await trx.raw(`
      DECLARE @eventos TABLE (id BIGINT);
      INSERT INTO dbo.ppo_grupo_motorista_historico
        (motoristas_grupos_id, tipo_movimentacao, user_created, ultima_movimentacao_id)
      OUTPUT inserted.id INTO @eventos VALUES (?, ?, ?, ?);
      SELECT 1 AS confirmado FROM dbo.ppo_grupo_motorista_historico h
      INNER JOIN @eventos e ON e.id = h.id;`, [motoristas_grupos_id, status, user_created,
        ultima.length ? ultima[0].id : null]);
    if (rows.length !== 1 || rows[0].confirmado !== 1) {
      throw new AppError("Histórico da movimentação não confirmado", 409);
    }
  }

  async search(filter: Record<string, any>) {
    const query = mssqlPPO("dbo.ppo_grupo_motorista")
      .select("*")
      .orderBy("nome", "asc");
    for (const i in filter) {
      if (filter[i] !== undefined && filter[i] !== null) {
        query.where(i, filter[i]);
      }
    }
    return query;
  }

  async relatorioHistoricoMovimentacoes(
    query: Record<string, any>,
    page = 1,
    pageSize = 5
  ): Promise<any | undefined> {
    const realPage = Number.isSafeInteger(Number(page)) && Number(page) >= 1 ? Number(page) : 1;
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1200000 ||
        !Number.isSafeInteger((realPage - 1) * pageSize) || (realPage - 1) * pageSize > 2147483647) {
      throw new AppError("Paginação inválida", 400);
    }

    let filtro = "";
    const bindings: string[] = [];

    if (isValid(query?.cpf)) {
      if (typeof query.cpf !== "string") throw new AppError("Filtro CPF inválido", 400);
      filtro += " AND pgm.cpf LIKE ?";
      bindings.push(`%${query.cpf}%`);
    }
    if (isValid(query?.nome)) {
      if (typeof query.nome !== "string") throw new AppError("Filtro nome inválido", 400);
      filtro += " AND pgm.nome LIKE ?";
      bindings.push(`%${query.nome}%`);
    }

    const total = await mssqlPPO.raw(
      `SELECT COUNT(0) as total 
          FROM ppo_grupo_motorista pgm
      INNER JOIN ppo_grupo_motorista_historico pgmh ON pgmh.motoristas_grupos_id = pgm.id
      INNER JOIN ppo_grupos pg ON pg.id = pgm.grupo_id
           WHERE 1=1
           ${filtro}
          `, bindings
    );

    let sql = "";
    if (isValid(query?.relatorio)) {
      sql = `    
SELECT 
    pgm.nome,
    pgm.cpf,
    pgm.filial,
    pgm.empresa,
    pgm.codigo_empresa,
    pgm.status AS status_mot,
    pgm.created_at AS pgm_created_at,
    pgm.cod_usu_create AS pgm_cod_usu,
    pgmh.id AS pgmh_id,
    CASE 
        WHEN pgmh.tipo_movimentacao = 'create' THEN 'Criação'
        WHEN pgmh.tipo_movimentacao = 'moved' THEN 'Trocou de Grupo'
        WHEN pgmh.tipo_movimentacao = 'delete' THEN 'Remoção'
        ELSE pgmh.tipo_movimentacao
    END AS tipo_movimentacao_label,
	    CASE 
        WHEN pgmh.tipo_movimentacao = 'create' THEN 'Entrou em'
        WHEN pgmh.tipo_movimentacao = 'moved' THEN 'Saiu de'
        WHEN pgmh.tipo_movimentacao = 'delete' THEN 'Removido de'
        ELSE pgmh.tipo_movimentacao
    END AS tipo_movimentacao,
	    pg.nome AS nome_grupo,
    pgmh.ultima_movimentacao_id,
    pgmh.user_created AS pgmh_cod_usu,
    pgmh.created_at AS pgmh_created_at
FROM ppo_grupo_motorista pgm
INNER JOIN ppo_grupo_motorista_historico pgmh ON pgmh.motoristas_grupos_id = pgm.id
INNER JOIN ppo_grupos pg ON pg.id = pgm.grupo_id
WHERE 1=1

      ${filtro}
      ORDER BY pgmh.created_at ASC, pgmh.id ASC
      OFFSET ? ROWS
      FETCH NEXT ? ROWS ONLY
      `;
    } else {
      sql = `    
      SELECT 
          pg.nome as nome_grupo,
          pgm.nome,
          pgm.cpf,
          pgm.filial,
          pgm.empresa,
          pgm.codigo_empresa,
          pgm.status as status_mot,
          pgm.created_at as pgm_created_at,
          pgm.cod_usu_create as pgm_cod_usu,
          pgmh.id as pgmh_id,
          pgmh.tipo_movimentacao,
          pgmh.ultima_movimentacao_id,
          pgmh.user_created as pgmh_cod_usu,
          pgmh.created_at as pgmh_created_at
      FROM ppo_grupo_motorista pgm
      INNER JOIN ppo_grupo_motorista_historico pgmh ON pgmh.motoristas_grupos_id = pgm.id
      INNER JOIN ppo_grupos pg ON pg.id = pgm.grupo_id
      WHERE 1=1
      ${filtro}
      ORDER BY pgmh.created_at ASC, pgmh.id ASC
      OFFSET ? ROWS
      FETCH NEXT ? ROWS ONLY
      `;
    }
    const results = await mssqlPPO.raw(sql, [...bindings, (realPage - 1) * pageSize, pageSize]);
    const totalRegisters = Number(total[0]["total"]) || 0;

    return {
      page: realPage,
      total_pages: Math.ceil(totalRegisters / pageSize),
      total_registers: totalRegisters,
      results: results,
    };
  }
}
