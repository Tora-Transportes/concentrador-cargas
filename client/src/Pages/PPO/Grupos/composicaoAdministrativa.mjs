import { criarTransporteAdministrativoPPO } from "../../../services/PPO/PPOTransporteAdministrativo.CANDIDATO.mjs";

// Candidate composition only. No ambient configuration, ADAL or fetch fallback.
export function criarComponenteGruposAdministrativos({
  React,
  Grupos,
  opcoesTransporte = null,
} = {}) {
  if (
    !React ||
    typeof React.createElement !== "function" ||
    typeof Grupos !== "function"
  ) {
    throw new Error("COMPOSICAO_INVALIDA");
  }
  const transporte =
    opcoesTransporte === null
      ? null
      : criarTransporteAdministrativoPPO(opcoesTransporte);
  return function GruposAdministrativos(props) {
    return React.createElement(Grupos, {
      ...props,
      transporteAdministrativoPPO: transporte,
    });
  };
}
