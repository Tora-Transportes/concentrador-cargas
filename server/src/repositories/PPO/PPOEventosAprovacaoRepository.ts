import { dateAtualMoment } from "../../Utils/formatData";
import { mssqlPPO } from "../../database";
import AppError from "../../models/AppError";
import IAprovacaoUpdateStatus from "../../models/IAprovacao";
import TokenAd from "../../models/TokenAd";

const isValid = (value: string | null | undefined) =>
  !["", null, undefined, "null", "undefined"].includes(value);

interface IPPOEventosAprovacaoRepository {
  index(filtro: Record<string, any>): Promise<Promise<any> | undefined>;
  detalhes(query: Record<string, any>): Promise<Promise<any> | undefined>;
  update(
    body: IAprovacaoUpdateStatus,
    oid: string,
    user: string
  ): Promise<Promise<any> | undefined>;
}

export class PPOEventosAprovacaoRepository
  implements IPPOEventosAprovacaoRepository
{
  async index(filtro: Record<string, any>): Promise<Promise<any> | undefined> {
    const query = mssqlPPO("ppo_sascar_eventos_aprovacao")
      .select("*")
      .orderBy("nome", "asc");

    query.whereRaw("?? > ??", ["horas", 24]);

    for (const i in filtro) {
      if (filtro[i] !== undefined && filtro[i] !== null) {
        query.where(i, filtro[i]);
      }
    }
    return await query;
  }

  async update(
    body: IAprovacaoUpdateStatus,
    id: string,
    user: string
  ): Promise<any> {
    const cod_usuario = TokenAd.getClaims(user).name;
    let data;
    if (body.status == 1 || body.status == 3) {
      //supervisor
      data = {
        status_aprovacao: body.status,
        obs_supervisor: body.observacao,
        cod_usu_update: cod_usuario,
        updated_at: new Date(dateAtualMoment()),
      };
    } else {
      //gerente
      if (body.status == 2) {
        //aprovado
        data = {
          status_aprovacao: body.status,
          obs_gerente: body.observacao,
          cod_usu_update: cod_usuario,
          aprovado: 1,
          updated_at: new Date(dateAtualMoment()),
        };
      } else {
        //reprovado
        data = {
          status_aprovacao: body.status,
          obs_gerente: body.observacao,
          cod_usu_update: cod_usuario,
          updated_at: new Date(dateAtualMoment()),
        };
      }
    }
    try {
      await mssqlPPO("dbo.ppo_sascar_eventos_aprovacao")
        .update(data)
        .where({ id: id });
      return { message: "Atualizado com sucesso" };
    } catch (error) {
      throw new AppError("Não foi possivel atualizar o registro", 400);
    }
  }

  async detalhes(
    query: Record<string, any>
  ): Promise<Promise<any> | undefined> {
    const inicio = query?.id_pacote_ini;
    const fim = query?.id_pacote_fim;

    if (!isValid(inicio) || !isValid(fim)) {
      throw new AppError(
        "parametro id_pacote_ini e id_pacote_fim ausentes ",
        400
      );
    }

    const pacoteValido = (value: unknown): boolean =>
      (typeof value === "string" && value.trim().length > 0 &&
        isValid(value.trim())) ||
      (typeof value === "number" && Number.isSafeInteger(value));

    if (!pacoteValido(inicio) || !pacoteValido(fim)) {
      throw new AppError("Identificador de pacote invalido", 400);
    }

    const sql = `    
    SELECT id_pacote,cod_evento,id_rastreador
    ,placa,cpf,matricula,cidade,UF,data_pacote
    ,ponto_ref,lat,long
    FROM PPO.dbo.ppo_sascar_eventos
    WHERE 1=1    
    AND id_pacote IN (?,?)
    ORDER BY data_pacote ASC
    `;
    return await mssqlPPO.raw(sql, [String(inicio), String(fim)]);
  }
}
