import { mssqlPPO } from "../../database";
import IParametroGrupo from "../../models/IParametroGrupo";
import AppError from "../../models/AppError";
import { Knex } from "knex";
import TokenAd from "../../models/TokenAd";
import { dateAtualMoment } from "../../Utils/formatData";

interface IPPOParametrosGrupoRepository {
  findByName(nome: string): Promise<IParametroGrupo | undefined>;
  create(parametro: IParametroGrupo, user: string): Promise<any>;
  update(id: number, parametro: IParametroGrupo, user: string): Promise<any>;
  index(id: string): Promise<IParametroGrupo | undefined>;
  search(filter: Record<string, any>): Promise<any[]>;
  delete(id: number): Promise<void>;
}

export class PPOParametrosGPRepository
  implements IPPOParametrosGrupoRepository
{
  async index(id: string): Promise<IParametroGrupo | undefined> {
    return await mssqlPPO("dbo.ppo_parametros_grupo").first().where("id", id);
  }

  // Whitelist of fields used by the current form. Audit fields are server-owned.
  private dadosRegra(input: IParametroGrupo, criando: boolean): Record<string, any> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new AppError("Dados da regra invalidos", 400);
    }
    const entrada = input as unknown as Record<string, unknown>;
    const ids = ["grupo_id", "parametro_id", "de_para_rotulo_id", "comparador_multiplicador_id"];
    const bits = ["faixa_valores", "multiplicar_premio", "multiplicar_premio_por_comparador", "ativo"];
    const textos = ["operador_logico_primario", "operador_logico_secundaria", "valor_primario", "valor_secundario", "tabela", "campo"];
    const permitidos = [...ids, ...bits, ...textos, "premio"];
    const dados: Record<string, any> = {};
    for (const campo of Object.keys(entrada)) {
      if (!permitidos.includes(campo)) throw new AppError("Campo nao permitido na regra PPO", 400);
      const valor = entrada[campo];
      if (ids.includes(campo)) {
        dados[campo] = valor === null && ["de_para_rotulo_id", "comparador_multiplicador_id"].includes(campo)
          ? null : this.idValido(valor);
      } else if (bits.includes(campo)) {
        if (![0, 1, true, false, "0", "1"].includes(valor as any)) {
          throw new AppError("Indicador invalido na regra PPO", 400);
        }
        dados[campo] = valor === true || valor === 1 || valor === "1" ? 1 : 0;
      } else if (campo === "premio") {
        if (typeof valor !== "number" && (typeof valor !== "string" || !valor.trim() || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(valor.trim()))) {
          throw new AppError("Premio invalido", 400);
        }
        if (!Number.isFinite(Number(valor))) throw new AppError("Premio invalido", 400);
        dados[campo] = Number(valor);
      } else {
        const comparacao = campo === "valor_primario" || campo === "valor_secundario";
        const texto = comparacao && typeof valor === "number" && Number.isFinite(valor) ? String(valor) : valor;
        const limite = campo === "tabela" || campo === "campo" ? 255 : 50;
        if (texto !== null && (typeof texto !== "string" || texto.length > limite || /\u0000/.test(texto))) {
          throw new AppError("Texto invalido na regra PPO", 400);
        }
        if (campo.startsWith("operador_logico") && texto !== null && texto !== "" &&
            ![">", "<", ">=", "<=", "=", "*"].includes(texto as string)) {
          throw new AppError("Operador invalido na regra PPO", 400);
        }
        dados[campo] = texto;
      }
    }
    if (!Object.keys(dados).length) throw new AppError("Nenhum campo informado", 400);
    if (criando) {
      for (const campo of ["grupo_id", "parametro_id", "de_para_rotulo_id", "operador_logico_primario", "valor_primario", "premio", "tabela", "campo"]) {
        if (dados[campo] === undefined || dados[campo] === null || dados[campo] === "") {
          throw new AppError("Campo obrigatorio ausente na regra PPO", 400);
        }
      }
    }
    return dados;
  }

  private idValido(valor: unknown): number {
    if (typeof valor !== "number" && (typeof valor !== "string" || !/^\d+$/.test(valor))) {
      throw new AppError("Identificador invalido", 400);
    }
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
      throw new AppError("Identificador invalido", 400);
    }
    return id;
  }

  private async bloquearGrupoAtivo(trx: Knex.Transaction, id: number): Promise<void> {
    const rows = await trx.raw(`SELECT id, ativo FROM dbo.ppo_grupos
      WITH (UPDLOCK, HOLDLOCK) WHERE id = ?`, [id]);
    if (!Array.isArray(rows) || rows.length !== 1 || Number(rows[0].id) !== id ||
        (rows[0].ativo !== 1 && rows[0].ativo !== true)) {
      throw new AppError("Grupo inexistente ou inativo", 409);
    }
  }

  async create(parametro_grupo: IParametroGrupo, user: string) {
    const dados = this.dadosRegra(parametro_grupo, true);
    dados.cod_usu_create = TokenAd.getClaims(user).name;
    return mssqlPPO.transaction(async trx => {
      await this.bloquearGrupoAtivo(trx, dados.grupo_id);
      return trx("dbo.ppo_parametros_grupo").insert(dados);
    });
  }

  async update(id: number, parametro_grupo: IParametroGrupo, user: string) {
    id = this.idValido(id);
    const dados = this.dadosRegra(parametro_grupo, false);
    dados.cod_usu_update = TokenAd.getClaims(user).name;
    dados.updated_at = new Date(dateAtualMoment());
    return mssqlPPO.transaction(async trx => {
      // Discover the group without retaining a rule lock before the group lock.
      const inicial = await trx.raw(`SELECT grupo_id FROM dbo.ppo_parametros_grupo
        WITH (READCOMMITTEDLOCK) WHERE id = ?`, [id]);
      if (!Array.isArray(inicial) || inicial.length !== 1) throw new AppError("Regra inexistente", 404);
      const grupoId = this.idValido(inicial[0].grupo_id);
      if (dados.grupo_id !== undefined && dados.grupo_id !== grupoId) {
        throw new AppError("Transferencia de regra entre grupos bloqueada", 409);
      }
      await this.bloquearGrupoAtivo(trx, grupoId);
      const atual = await trx.raw(`SELECT grupo_id FROM dbo.ppo_parametros_grupo
        WITH (UPDLOCK, HOLDLOCK) WHERE id = ?`, [id]);
      if (!Array.isArray(atual) || atual.length !== 1 || Number(atual[0].grupo_id) !== grupoId) {
        throw new AppError("Regra alterada durante a operacao", 409);
      }
      delete dados.grupo_id;
      if (Object.keys(dados).every(campo => campo === "cod_usu_update" || campo === "updated_at")) {
        throw new AppError("Nenhum campo de regra para atualizar", 400);
      }
      return trx("dbo.ppo_parametros_grupo").update(dados).where("id", id);
    });
  }

  // Preserve historical references until the deletion policy is approved.
  async delete(_id: number): Promise<void> {
    throw new AppError("Exclusao fisica de regras PPO temporariamente bloqueada", 400);
  }

  async findByName(nome: string): Promise<IParametroGrupo | undefined> {
    return mssqlPPO("dbo.ppo_parametros_grupo")
      .select("*")
      .where("nome", nome)
      .first();
  }

  async search(filter: Record<string, any>) {
    const query = mssqlPPO("dbo.ppo_parametros_grupo as pg")
      .select("pg.*", "p.nome as parametro_nome", "g.nome as grupo_nome")
      .innerJoin("dbo.ppo_parametros as p", "p.id", "pg.parametro_id")
      .innerJoin("dbo.ppo_grupos as g", "g.id", "pg.grupo_id")
      .orderBy("pg.id", "asc");
    for (const i in filter) {
      if (filter[i] !== undefined && filter[i] !== null) {
        query.where(i, filter[i]);
      }
    }
    return query;
  }
}
