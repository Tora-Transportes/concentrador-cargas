import { UsuarioRepository } from "../repositories/UsuarioRepository";
import IUsuario from "../models/IUsuario";
import AppError from "../models/AppError";

type TPermissions = string[];
export interface ISavePermission {
  fk_usuario: string;
  permissao: string;
}

export class UseCaseUpdateUsuario {
  async run(usuario: Record<string, unknown>) {
    const { oid, nome, email, permissoes } = usuario;

    const usuarioRepository = new UsuarioRepository();

    const usuarioCompleto: IUsuario | undefined = await usuarioRepository.index(
      String(oid)
    );
    if (!usuarioCompleto) {
      throw new AppError("Usuário não existe", 404);
    }

    if (nome) {
      usuarioCompleto.nome = String(nome);
    }

    if (email) {
      usuarioCompleto.email = String(email);
    }

    if (permissoes && Array.isArray(permissoes)) {
      usuarioCompleto.permissoes = permissoes;
    }

    await usuarioRepository.update(String(oid), usuarioCompleto);
    return usuarioCompleto;
  }
}
export class UseCaseBatchPermissions {
  async run(permissoes: TPermissions): Promise<string> {
    const usuarioRepository = new UsuarioRepository();
    await usuarioRepository.aplicarPermissoesEmLote(permissoes, true);
    return "Permissões adicionadas com sucesso.";
  }
}
export class UseCaseDeleteAllPermissions {
  async run(permissoes: TPermissions): Promise<string> {
    const usuarioRepository = new UsuarioRepository();
    await usuarioRepository.aplicarPermissoesEmLote(permissoes, false);
    return "Permissões deletadas com sucesso.";
  }
}

export class UseCaseViewUsuario {
  async run(filter: Record<string, any>, more: boolean) {
    const usuarioRepository = new UsuarioRepository();
    return usuarioRepository.search(filter, more);
  }
}
export class UseCaseSearchName {
  async run(filter: Record<string, any>) {
    const usuarioRepository = new UsuarioRepository();
    return usuarioRepository.searchName(filter);
  }
}
