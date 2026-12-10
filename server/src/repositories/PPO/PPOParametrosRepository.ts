import { mssqlPPO } from "../../database";
import IParametro from "../../models/IParametro";
import AppError from "../../models/AppError";
import TokenAd from "../../models/TokenAd";
import { dateAtualMoment } from "../../Utils/formatData";

interface IPPOParametrosRepository {
  findByName(nome: string): Promise<IParametro | undefined>;
  create(parametro: IParametro, user: string): Promise<any>;
  update(id: number, parametro: IParametro, user: string): Promise<any>;
  index(id: string): Promise<IParametro | undefined>;
  search(filter: Record<string, any>): Promise<any[]>;
  delete(id: number): Promise<void>;
}

export class PPOParametrosRepository implements IPPOParametrosRepository {
  async index(id: string): Promise<IParametro | undefined> {
    return await mssqlPPO("dbo.ppo_parametros").first().where("id", id);
  }

  private dadosParametro(input: IParametro): { nome: string; cod_verba: string } {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new AppError("Dados do parametro invalidos", 400);
    }
    if (Object.keys(input).some(k => k !== "nome" && k !== "cod_verba")) {
      throw new AppError("Campo nao permitido no parametro PPO", 400);
    }
    if (typeof input.nome !== "string" || /[\u0000-\u001f\u007f]/.test(input.nome) ||
        input.nome.trim().length < 2 || input.nome.trim().length > 100) {
      throw new AppError("Nome do parametro invalido", 400);
    }
    if (typeof input.cod_verba !== "string" || !/^\d{3}$/.test(input.cod_verba)) {
      throw new AppError("Codigo da verba deve conter tres digitos", 400);
    }
    return { nome: input.nome.trim(), cod_verba: input.cod_verba };
  }

  private ator(user: string): string {
    const nome = TokenAd.getClaims(user).name;
    if (typeof nome !== "string" || !nome.trim() || nome.length > 50 || /[\u0000-\u001f\u007f]/.test(nome)) {
      throw new AppError("Identificacao do usuario invalida", 400);
    }
    return nome;
  }

  async create(iparametro: IParametro, user: string) {
    const dados = this.dadosParametro(iparametro);
    const ator = this.ator(user);
    return mssqlPPO.transaction(async trx => {
      // Small catalog: serialize writes and retain database collation semantics.
      const existente = await trx.raw(`SELECT id FROM dbo.ppo_parametros
        WITH (TABLOCKX, HOLDLOCK) WHERE nome = ?`, [dados.nome]);
      if (!Array.isArray(existente)) throw new AppError("Retorno inesperado do catalogo PPO", 500);
      if (existente.length) throw new AppError("Esse nome já se encontra em uso", 400);
      return trx("dbo.ppo_parametros").insert({ ...dados, cod_usu_create: ator });
    });
  }

  async update(id: number, iparametro: IParametro, user: string) {
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
      throw new AppError("Identificador invalido", 400);
    }
    const dados = this.dadosParametro(iparametro);
    const ator = this.ator(user);
    return mssqlPPO.transaction(async trx => {
      const atual = await trx.raw(`SELECT id, nome, cod_verba FROM dbo.ppo_parametros
        WITH (TABLOCKX, HOLDLOCK) WHERE id = ?`, [id]);
      if (!Array.isArray(atual)) throw new AppError("Retorno inesperado do catalogo PPO", 500);
      if (atual.length !== 1 || Number(atual[0].id) !== id) {
        throw new AppError("Parametro inexistente", 404);
      }
      if (atual[0].nome === dados.nome && atual[0].cod_verba === dados.cod_verba) return 0;
      // Do not rewrite classifications or payroll codes used by existing rules.
      const referencias = await trx.raw(`SELECT TOP (1) id FROM dbo.ppo_parametros_grupo
        WITH (UPDLOCK, HOLDLOCK) WHERE parametro_id = ?`, [id]);
      if (!Array.isArray(referencias)) throw new AppError("Retorno inesperado das regras PPO", 500);
      if (referencias.length) throw new AppError("Alteracao de parametro referenciado temporariamente bloqueada", 409);
      const duplicado = await trx.raw(`SELECT id FROM dbo.ppo_parametros
        WITH (UPDLOCK, HOLDLOCK) WHERE nome = ? AND id <> ?`, [dados.nome, id]);
      if (!Array.isArray(duplicado)) throw new AppError("Retorno inesperado do catalogo PPO", 500);
      if (duplicado.length) throw new AppError("Esse nome já se encontra em uso", 400);
      return trx("dbo.ppo_parametros").update({
        ...dados, cod_usu_update: ator, updated_at: new Date(dateAtualMoment())
      }).where("id", id);
    });
  }

  // Preserve references until the historical versioning policy is defined.
  async delete(_id: number): Promise<void> {
    throw new AppError("Exclusao fisica de parametros PPO temporariamente bloqueada", 400);
  }

  async findByName(nome: string): Promise<IParametro | undefined> {
    return mssqlPPO("dbo.ppo_parametros")
      .select("*")
      .where("nome", nome)
      .first();
  }

  async search(filter: Record<string, any>) {
    const query = mssqlPPO("dbo.ppo_parametros")
      .select("*")
      .orderBy("nome", "asc");
    for (const i in filter) {
      if (filter[i] !== undefined && filter[i] !== null) {
        query.where(i, filter[i]);
      }
    }
    return query;
  }
}
