import { mssqlPPO, mssqlPPOView } from "../../database";
import IGrupo from "../../models/IGrupo";
import AppError from "../../models/AppError";
import TokenAd from "../../models/TokenAd";
import { dateAtualMoment } from "../../Utils/formatData";
import fs from "fs";

interface IPPOGruposRepository {
  findByName(nome: string): Promise<IGrupo | undefined>;
  create(grupo: IGrupo, fileBuffer: any, user: string): Promise<any>;
  update(
    id: number,
    grupo: IGrupo,
    existeFile: boolean,
    fileBuffer: any,
    user: string
  ): Promise<any>;
  index(id: string): Promise<IGrupo | undefined>;
  search(filter: Record<string, any>): Promise<any[]>;
  delete(id: number): Promise<void>;
  termos(filtro: Record<string, any>): Promise<any>;
}

// Cadastro convencional: status e versao pertencem a rotina auditada.
const CAMPOS_CADASTRO = ["nome", "empresa", "filial", "cod_filial", "cod_verba"];

function dadosCadastro(grupo: IGrupo): Record<string, any> {
  if (!grupo || typeof grupo !== "object" || Array.isArray(grupo)) {
    throw new AppError("Dados do grupo invalidos", 400);
  }
  const entrada = grupo as unknown as Record<string, unknown>;
  const dados: Record<string, any> = {};
  for (const campo of Object.keys(entrada)) {
    if (CAMPOS_CADASTRO.indexOf(campo) === -1) {
      throw new AppError("Campo nao permitido no cadastro convencional do grupo", 400);
    }
    const valor = entrada[campo];
    if (valor !== null && typeof valor !== "string") {
      throw new AppError("Valor cadastral invalido", 400);
    }
    dados[campo] = valor;
  }
  if (typeof dados.nome !== "string" || !dados.nome.trim()) {
    throw new AppError("Nome do grupo obrigatorio", 400);
  }
  return dados;
}

export class PPOGruposRepository implements IPPOGruposRepository {
  async index(id: string): Promise<IGrupo | undefined> {
    return await mssqlPPO("dbo.ppo_grupos").first().where("id", id);
  }

  async create(grupo: IGrupo, fileBuffer: any, user: string) {
    const dados = dadosCadastro(grupo);
    const gp = await this.findByName(dados.nome);
    dados.cod_usu_create = TokenAd.getClaims(user).name;
    dados.pdf_data = fileBuffer;
    if (gp != undefined) {
      throw new AppError("Esse nome já se encontra em uso", 400);
    } else {
      return mssqlPPO("dbo.ppo_grupos").insert(dados);
    }
  }

  async update(
    id: number,
    grupo: IGrupo,
    existeFile: boolean,
    fileBuffer: any,
    user: string
  ) {
    const dados = dadosCadastro(grupo);
    const gp = await this.findByName(dados.nome);
    dados.cod_usu_update = TokenAd.getClaims(user).name;
    dados.updated_at = new Date(dateAtualMoment());
    if (existeFile) dados.pdf_data = fileBuffer;
    if (gp != undefined && gp.id != id) {
      throw new AppError("Esse nome já se encontra em uso", 400);
    } else {
      return mssqlPPO("dbo.ppo_grupos").update(dados).where("id", id);
    }
  }

  // Bloqueio transitorio: nao confundir exclusao fisica com desativacao.
  // Reavaliar somente apos definicao da regra de negocio e dependencias.
  async delete(_id: number): Promise<void> {
    throw new AppError(
      "A exclusão física de grupos PPO está temporariamente bloqueada para preservar o histórico.",
      400
    );
  }

  async findByName(nome: string): Promise<IGrupo | undefined> {
    return mssqlPPO("dbo.ppo_grupos").select("*").where("nome", nome).first();
  }

  async search(filter: Record<string, any>) {
    // Preserve the original projection; overwrite the version with SQL text before JSON.
    const query = mssqlPPO("dbo.ppo_grupos")
      .select("*", mssqlPPO.raw("CONVERT(VARCHAR(20), [status_versao]) AS [__ppo_status_versao_textual]"))
      .orderBy("nome", "asc");
    for (const i in filter) {
      if (filter[i] !== undefined && filter[i] !== null) {
        query.where(i, filter[i]);
      }
    }
    const results = await query;

    const resultsWithBase64 = results.map((row) => {
      const versao = row["__ppo_status_versao_textual"];
      // Never reconstruct a version from a possibly rounded numeric value.
      row["status_versao"] = typeof versao === "string" && versao.trim() === versao &&
        /^(0|[1-9][0-9]{0,18})$/.test(versao) &&
        (versao.length < 19 || versao <= "9223372036854775807") ? versao : null;
      delete row["__ppo_status_versao_textual"];
      if (row["pdf_data"] instanceof Buffer) {
        row["pdf_data"] = row["pdf_data"].toString("base64");
      }
      return row;
    });

    return resultsWithBase64;
  }
  async termos(filtro: Record<string, any>) {
    const cpfInformado = filtro && filtro.cpf;
    if (typeof cpfInformado !== "string" ||
        !/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(cpfInformado)) {
      throw new AppError("CPF requerido em formato valido", 400);
    }
    const cpf = cpfInformado.replace(/\D/g, "").replace(
      /^(\d{3})(\d{3})(\d{3})(\d{2})$/,
      "$1.$2.$3-$4"
    );
    const filial = await mssqlPPOView.raw(
      `SELECT M0_FILIAL as filial FROM dbo.VW_DADO_MOTORISTA_PPO
       WHERE RA_CIC LIKE ?`,
      [`%${cpf}%`]
    );

    if (filial.length == 0) {
      throw new AppError("Motorista não existe ou cpf errado", 400);
    }

    const query = await mssqlPPO("dbo.ppo_grupos")
      .select(["id", "pdf_data"])
      .where("filial", filial[0]["filial"]);

    const resultsWithBase64 = query.map((row) => {
      if (row["pdf_data"] instanceof Buffer) {
        row["pdf_data"] = row["pdf_data"].toString("base64");
      }
      return row;
    });

    if (query.length == 0) {
      throw new AppError("filial não existe ou foi cadastrada errada", 400);
    }

    if (resultsWithBase64[0]["pdf_data"] == null) {
      throw new AppError("Termo não cadastrado no grupo da filial", 400);
    }

    const pdfBuffer = Buffer.from(resultsWithBase64[0]["pdf_data"], "base64");
    await fs.promises.writeFile(
      `static/termo${resultsWithBase64[0]["id"]}.pdf`,
      pdfBuffer
    );

    return {
      link: `static/termo${resultsWithBase64[0]["id"]}.pdf`,
    };
  }
}
