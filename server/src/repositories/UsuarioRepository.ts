import database from "../database";
import { mssqlPPO } from "../database";
import { Knex } from "knex";
import IUsuario from "../models/IUsuario";
import AppError from "../models/AppError";
import { ISavePermission } from "../domain/UseCaseUsuario";
import GMPermissoesController from "../controllers/GestaoMultas/Permissoes/GMPermissoesController";
export class UsuarioRepository {
  async search(filter: Record<string, any>, more: boolean, page = 1) {
    if (!filter || typeof filter !== "object" || Array.isArray(filter) ||
        Object.keys(filter).some(k => ["query", "oid", "nome", "email"].indexOf(k) < 0 ||
          typeof filter[k] !== "string")) {
      throw new AppError("Filtro de usuario invalido", 400);
    }
    const results = database("con_usuarios").select("*");

    const funcToFilter = (qb: Knex.QueryBuilder) => {
      if (filter.query) {
        qb.orWhere("nome", "like", `%${filter.query}%`);
        qb.orWhere("email", "like", `%${filter.query}%`);
      }
      for (const i in filter) {
        if (i === "query") continue;
        qb.andWhere(i, filter[i]);
      }
    };
    results.where(funcToFilter);

    const usersAndPermissions = await database
      .from(results.as("usuarios"))
      .leftJoin(
        "con_usuarios_permissoes",
        "usuarios.oid",
        "con_usuarios_permissoes.fk_usuario"
      )
      .select("*")
      .orderBy("nome");

    const outputUsers: Record<string, any> = [];
    const formattedUsersAndPermissions: Record<string, number> = Object.create(null);

    for (const i of usersAndPermissions) {
      const { oid, nome, email, permissao } = i;
      if (formattedUsersAndPermissions[oid] === undefined) {
        if (!more) {
          const gestao_multas = await GMPermissoesController.permissionsUser(
            oid
          );
          const permissoes_visualizacao = await mssqlPPO.raw(`
        SELECT G.id,G.nome,G.filial FROM ppo_visualizacao_usuarios_grupos VUG
          INNER JOIN ppo_visualizacao_usuarios VU ON VU.id = VUG.id_ppo_visualizacao_usuario
          INNER JOIN ppo_grupos G ON G.id = VUG.id_ppo_grupos
        WHERE VU.oid = ?
        `, [oid]);
          const permissao_aprovacao_ppo_eventos =
            await mssqlPPO.raw(`SELECT oid,nome,email,permissao 
        FROM [dbo].[ppo_sascar_eventos_usuarios_permissoes]
        WHERE oid = ?`, [oid]);

          outputUsers.push({
            oid,
            nome,
            email,
            permissoes: [],
            permissoes_visualizacao: permissoes_visualizacao,
            permissao_aprovacao_ppo_eventos: permissao_aprovacao_ppo_eventos,
            gestao_multas: gestao_multas,
          });
        } else {
          outputUsers.push({
            oid,
            nome,
            email,
            permissoes: [],
          });
        }
        formattedUsersAndPermissions[oid] = outputUsers.length - 1;
      }
      if (permissao) {
        outputUsers[formattedUsersAndPermissions[oid]].permissoes.push(
          String(permissao)
        );
      }
    }

    return {
      page,
      results: outputUsers,
    };
  }

  async searchName(filter: any) {
    const result = database("con_cargas")
      .select([
        "con_cargas.usuario as nome",
        "con_usuarios.oid as oid",
        "con_usuarios.email as email",
      ])
      .leftJoin("con_usuarios", "con_usuarios.nome", "con_cargas.usuario")
      .orderBy("con_cargas.usuario")
      .distinct();
    const funcToFilter = (qb: Knex.QueryBuilder) => {
      if (filter.query === "csn") {
        qb.orWhere("carga_csn", 1);
      }
    };
    result.where(funcToFilter);
    const rows = await result;
    return { results: rows };
  }

  // Reserved until authenticated administrative provisioning is implemented.
  private permissaoReservada(value: string): boolean {
    return [
      "PPO_GRUPO_ALTERAR_STATUS",
      "PPO_GRUPO_HISTORICO_STATUS",
      "PPO_GRUPO_RELATORIO_AUDITORIA",
    ].indexOf(value.trim().toUpperCase()) >= 0;
  }

  private validarPermissoes(values: string[]): void {
    if (!Array.isArray(values) || values.some(v =>
        typeof v !== "string" || !v.trim() || /[\u0000-\u001f\u007f]/.test(v))) {
      throw new AppError("Lista de permissoes invalida", 400);
    }
    if (values.some(v => this.permissaoReservada(v))) {
      throw new AppError("Permissoes administrativas PPO reservadas", 403);
    }
  }

  async update(oid: string, usuario: IUsuario) {
    if (typeof oid !== "string" || !oid.trim() || !usuario || usuario.oid !== oid) {
      throw new AppError("Identificador de usuario invalido", 400);
    }
    const { nome, email, permissoes } = usuario;
    this.validarPermissoes(permissoes);
    return database.transaction(async trx => {
      // Oracle row lock: serialize individual replacements for this user.
      const users = await trx("con_usuarios").where("oid", oid).forUpdate().select("oid");
      if (!Array.isArray(users) || users.length !== 1 || users[0].oid !== oid) {
        throw new AppError("Usuario inexistente ou ambiguo", 409);
      }
      const atuais = await trx("con_usuarios_permissoes").where("fk_usuario", oid).select("permissao");
      if (!Array.isArray(atuais) || atuais.some(p => !p || typeof p.permissao !== "string")) {
        throw new AppError("Retorno de permissoes inesperado", 500);
      }
      // Fail closed even when a legacy request omits an existing reserved grant.
      if (atuais.some(p => this.permissaoReservada(p.permissao))) {
        throw new AppError("Edicao convencional de usuario com permissao reservada bloqueada", 403);
      }
      await trx("con_usuarios").update({ nome, email }).where("oid", oid);
      await trx("con_usuarios_permissoes").delete().where("fk_usuario", oid);
      if (permissoes.length > 0) {
        await trx("con_usuarios_permissoes").insert(
          permissoes.map(i => ({ fk_usuario: oid, permissao: i }))
        );
      }
      return { oid, nome, email, permissoes };
    });
  }

  async index(oid: string) {
    const userData = await database("con_usuarios")
      .where("oid", oid)
      .select("*")
      .leftJoin(
        "con_usuarios_permissoes",
        "con_usuarios_permissoes.fk_usuario",
        "con_usuarios.oid"
      );
    if (userData.length === 0) {
      return undefined;
    }

    const usuario: IUsuario = {
      oid: userData[0].oid,
      nome: userData[0].nome,
      email: userData[0].email,
      permissoes: [],
    };
    for (const i of userData) {
      if (i.permissao) {
        usuario.permissoes.push(String(i.permissao));
      }
    }

    return usuario;
  }

  // Both batch operations use the same transaction and user row lock
  // as the individual replacement. New users are outside this snapshot.
  async aplicarPermissoesEmLote(permissoes: string[], incluir: boolean): Promise<void> {
    this.validarPermissoes(permissoes);
    if (permissoes.length === 0 || typeof incluir !== "boolean") {
      throw new AppError("Dados de permissoes invalidos", 400);
    }
    const lista = Array.from(new Set(permissoes));
    await database.transaction(async trx => {
      const users = await trx("con_usuarios").orderBy("oid", "asc").forUpdate().select("oid");
      if (!Array.isArray(users) || users.some(u => !u ||
          typeof u.oid !== "string" || !u.oid.trim()) ||
          new Set(users.map(u => u.oid)).size !== users.length) {
        throw new AppError("Retorno de usuarios inesperado", 500);
      }
      if (users.length === 0) return;
      // Restrict each write to the locked user set, preserving unrelated grants.
      const oids: string[] = users.map(u => u.oid);
      for (let i = 0; i < oids.length; i += 500) {
        for (let j = 0; j < lista.length; j += 500) {
          await trx("con_usuarios_permissoes").delete()
            .whereIn("fk_usuario", oids.slice(i, i + 500))
            .whereIn("permissao", lista.slice(j, j + 500));
        }
      }
      if (!incluir) return;
      let lote: ISavePermission[] = [];
      for (const fk_usuario of oids) {
        for (const permissao of lista) {
          lote.push({ fk_usuario, permissao });
          if (lote.length === 100) {
            await trx("con_usuarios_permissoes").insert(lote);
            lote = [];
          }
        }
      }
      if (lote.length > 0) await trx("con_usuarios_permissoes").insert(lote);
    });
  }
}
