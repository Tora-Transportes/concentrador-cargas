import database from "../../database";
import IUsersGrupos from "../../models/IUsersGrupos";
import { IGrupos } from "../../models/IUsersGrupos";
import { mssqlPPO } from "../../database";
import TokenAd from "../../models/TokenAd";
import AppError from "../../models/AppError";
import type { Knex } from "knex";

interface IPPOPermissoesVisualizacaoRepository {
  findByOid(oid: string): Promise<any | undefined>;
  create(body: IUsersGrupos, user: string): Promise<any | undefined>;
  getUsers(): Promise<any | undefined>;
  index(): Promise<any>;
  delete(id: string, uid: string): Promise<any>;
  deleteUser(uid: string): Promise<any>;
  updateUser(
    body: IGrupos,
    uid: string,
    user: string
  ): Promise<any | undefined>;
}

export class PPOPermissoesVisualizacaoRepository
  implements IPPOPermissoesVisualizacaoRepository
{
  async findByOid(oid: string): Promise<any> {
    return await mssqlPPO("dbo.ppo_visualizacao_usuarios")
      .first()
      .where("oid", oid);
  }
  async getUsers() {
    return await database("con_usuarios")
      .select(["oid as value", "nome as label", "email"])
      .distinct();
  }

  // Serializa as escritas deste repository, sem alterar permissoes de outros modulos.
  private async bloquearEscritas(trx: Knex.Transaction): Promise<void> {
    const rows = await trx.raw(`
      DECLARE @rc INT;
      EXEC @rc = sys.sp_getapplock
        @Resource = N'PPO:VISUALIZACAO:ESCRITA:V1',
        @LockMode = 'Exclusive', @LockOwner = 'Transaction',
        @LockTimeout = 5000, @DbPrincipal = 'public';
      SELECT @rc AS resultado;
    `);
    if (!Array.isArray(rows) || rows.length !== 1 ||
        (rows[0].resultado !== 0 && rows[0].resultado !== 1)) {
      throw new AppError("Não foi possível bloquear as permissões. Tente novamente.", 409);
    }
  }

  private idValido(valor: unknown): number {
    if (typeof valor !== "number" &&
        (typeof valor !== "string" || !/^[0-9]+$/.test(valor))) {
      throw new AppError("Identificador inválido", 400);
    }
    const id = Number(valor);
    if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
      throw new AppError("Identificador inválido", 400);
    }
    return id;
  }

  private gruposValidos(body: IGrupos): number[] {
    if (!body || !Array.isArray(body.grupos) || body.grupos.length === 0) {
      throw new AppError("Informe pelo menos um grupo", 400);
    }
    const ids = body.grupos.map(grupo => this.idValido(grupo && grupo.value));
    if (new Set(ids).size !== ids.length) {
      throw new AppError("Grupos duplicados na solicitação", 400);
    }
    return ids.sort((a, b) => a - b);
  }

  private async confirmarGrupos(trx: Knex.Transaction, ids: number[]): Promise<void> {
    for (const id of ids) {
      // A visualizacao historica continua permitida para grupos inativos.
      const rows = await trx.raw(`SELECT id FROM dbo.ppo_grupos
        WITH (UPDLOCK, HOLDLOCK) WHERE id = ?`, [id]);
      if (!Array.isArray(rows) || rows.length !== 1 || Number(rows[0].id) !== id) {
        throw new AppError("Grupo de visualização não encontrado", 400);
      }
    }
  }

  private async confirmarUsuario(trx: Knex.Transaction, uid: number): Promise<void> {
    const rows = await trx.raw(`SELECT id FROM dbo.ppo_visualizacao_usuarios
      WITH (UPDLOCK, HOLDLOCK) WHERE id = ?`, [uid]);
    if (!Array.isArray(rows) || rows.length !== 1 || Number(rows[0].id) !== uid) {
      throw new AppError("Usuário de visualização não encontrado", 404);
    }
  }

  async create(body: IUsersGrupos, user: string) {
    const ids = this.gruposValidos(body);
    if (!body.users || [body.users.value, body.users.label, body.users.email]
        .some(v => typeof v !== "string" || !v.trim())) {
      throw new AppError("Dados do usuário inválidos", 400);
    }
    const codUsuario = TokenAd.getClaims(user).name;
    return mssqlPPO.transaction(async trx => {
      await this.bloquearEscritas(trx);
      const existente = await trx("dbo.ppo_visualizacao_usuarios")
        .first().where("oid", body.users.value);
      if (existente) {
        throw new AppError("Esse usuário já existe favor editar", 400);
      }
      await this.confirmarGrupos(trx, ids);
      const resultado = await trx("dbo.ppo_visualizacao_usuarios").insert({
        oid: body.users.value,
        nome: body.users.label,
        email: body.users.email,
        cod_usu_create: codUsuario,
      }).returning("id");
      if (!Array.isArray(resultado) || resultado.length !== 1) {
        throw new AppError("Inserção do usuário não confirmada", 409);
      }
      const uid = this.idValido(resultado[0]);
      // Escritas sequenciais e aguardadas na mesma transacao.
      for (const id of ids) {
        await trx("dbo.ppo_visualizacao_usuarios_grupos").insert({
          id_ppo_visualizacao_usuario: uid,
          id_ppo_grupos: id,
          cod_usu_create: codUsuario,
        });
      }
      return { msg: "Inserido com sucesso" };
    });
  }

  async index(): Promise<any> {
    return await mssqlPPO("dbo.ppo_visualizacao_usuarios")
      .select(
        "ppo_visualizacao_usuarios.id AS usuario_id",
        "ppo_visualizacao_usuarios.oid AS usuario_oid",
        "ppo_visualizacao_usuarios.nome AS usuario_nome",
        "ppo_visualizacao_usuarios.email AS usuario_email",
        "ppo_visualizacao_usuarios.created_at AS usuario_created_at",
        "ppo_visualizacao_usuarios.cod_usu_create AS usuario_cod_usu_create",
        "ppo_visualizacao_usuarios_grupos.id AS grupo_id",
        "ppo_visualizacao_usuarios_grupos.id_ppo_grupos AS grupo_ppo_grupos",
        "ppo_visualizacao_usuarios_grupos.created_at AS  grupo_created_at",
        "ppo_visualizacao_usuarios_grupos.cod_usu_create AS  grupo_cod_usu_create",
        "ppo_grupos.filial as filial"
      )
      .from("ppo_visualizacao_usuarios")
      .leftJoin(
        "ppo_visualizacao_usuarios_grupos",
        "ppo_visualizacao_usuarios.id",
        "ppo_visualizacao_usuarios_grupos.id_ppo_visualizacao_usuario"
      )
      .leftJoin(
        "ppo_grupos",
        "ppo_grupos.id",
        "ppo_visualizacao_usuarios_grupos.id_ppo_grupos"
      )
      .then((rows) => {
        // Organize os dados em um formato de array de usuários com seus grupos
        const usuariosComGrupos = rows.reduce((acc, row) => {
          const usuarioExistente = acc.find(
            (user: any) => user.id === row.usuario_id
          );
          if (usuarioExistente) {
            usuarioExistente.grupos.push({
              id: row.grupo_id,
              id_ppo_grupos: row.grupo_ppo_grupos,
              nome: row.filial,
              created_at: row.grupo_created_at,
              cod_usu_create: row.grupo_cod_usu_create,
            });
          } else {
            acc.push({
              id: row.usuario_id,
              oid: row.usuario_oid,
              nome: row.usuario_nome,
              email: row.usuario_email,
              created_at: row.usuario_created_at,
              cod_usu_create: row.usuario_cod_usu_create,
              grupos: row.grupo_id
                ? [
                    {
                      id: row.grupo_id,
                      id_ppo_grupos: row.grupo_ppo_grupos,
                      nome: row.filial,
                      created_at: row.grupo_created_at,
                      cod_usu_create: row.grupo_cod_usu_create,
                    },
                  ]
                : [],
            });
          }
          return acc;
        }, []);

        return usuariosComGrupos;
      })
      .catch((error) => {
        console.error(error);
        throw new AppError(error, 400);
      });
  }

  async delete(id: string, uid: string): Promise<any> {
    const vinculoId = this.idValido(id);
    const usuarioId = this.idValido(uid);
    return mssqlPPO.transaction(async trx => {
      await this.bloquearEscritas(trx);
      await this.confirmarUsuario(trx, usuarioId);
      const permissoes = await trx("dbo.ppo_visualizacao_usuarios_grupos")
        .select("id").where("id_ppo_visualizacao_usuario", usuarioId);
      if (!permissoes.some(p => Number(p.id) === vinculoId)) {
        throw new AppError("Permissão não pertence ao usuário informado", 404);
      }
      const removidos = await trx("dbo.ppo_visualizacao_usuarios_grupos")
        .where({ id: vinculoId, id_ppo_visualizacao_usuario: usuarioId }).delete();
      if (removidos !== 1) {
        throw new AppError("Exclusão da permissão não confirmada", 409);
      }
      // Preserva a regra existente: ao remover o ultimo grupo, remover o cadastro.
      if (permissoes.length === 1) {
        const usuarios = await trx("dbo.ppo_visualizacao_usuarios")
          .where({ id: usuarioId }).delete();
        if (usuarios !== 1) {
          throw new AppError("Exclusão do usuário não confirmada", 409);
        }
        return;
      }
      return removidos;
    });
  }

  async deleteUser(uid: string): Promise<any> {
    const usuarioId = this.idValido(uid);
    return mssqlPPO.transaction(async trx => {
      await this.bloquearEscritas(trx);
      await this.confirmarUsuario(trx, usuarioId);
      await trx("dbo.ppo_visualizacao_usuarios_grupos")
        .where({ id_ppo_visualizacao_usuario: usuarioId }).delete();
      const removidos = await trx("dbo.ppo_visualizacao_usuarios")
        .where({ id: usuarioId }).delete();
      if (removidos !== 1) {
        throw new AppError("Exclusão do usuário não confirmada", 409);
      }
      return { message: "deletado com sucesso" };
    });
  }

  async updateUser(body: IGrupos, uid: string, user: string): Promise<any> {
    const usuarioId = this.idValido(uid);
    const ids = this.gruposValidos(body);
    const codUsuario = TokenAd.getClaims(user).name;
    return mssqlPPO.transaction(async trx => {
      await this.bloquearEscritas(trx);
      await this.confirmarUsuario(trx, usuarioId);
      await this.confirmarGrupos(trx, ids);
      const atuais = await trx("dbo.ppo_visualizacao_usuarios_grupos")
        .select("id_ppo_grupos").where("id_ppo_visualizacao_usuario", usuarioId);
      if (atuais.some(p => ids.indexOf(Number(p.id_ppo_grupos)) !== -1)) {
        throw new AppError("Usuário já possui um dos grupos informados", 409);
      }
      // A tela atual adiciona grupos; nao substitui a lista existente.
      return await trx("dbo.ppo_visualizacao_usuarios_grupos").insert(
        ids.map(id => ({
          id_ppo_visualizacao_usuario: usuarioId,
          id_ppo_grupos: id,
          cod_usu_create: codUsuario,
        }))
      );
    });
  }
}
