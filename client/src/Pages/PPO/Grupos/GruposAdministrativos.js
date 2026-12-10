import React from "react";
import Grupos from "./index";
import { criarComponenteGruposAdministrativos } from "./composicaoAdministrativa.mjs";
import { authContext } from "../../../MicrosoftAuthentication/adalConfig";

// E23-B10: HML opt-in. TOKEN_SELF usa o recurso GUID existente, sem fallback.
function opcoesHml() {
	if (
		process.env.REACT_APP_PPO_ADMIN_HML_ENABLED !== "true" ||
		window.location.origin !== "https://dev.tora.com.br" ||
		typeof window.fetch !== "function"
	)
		return null;
	const tenant = process.env.REACT_APP_TENANT;
	const client = process.env.REACT_APP_CLIENT_ID;
	const api = process.env.REACT_APP_PPO_ADMIN_API_ID;
	const audience = process.env.REACT_APP_PPO_ADMIN_AUDIENCE;
	const guid =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
	const valido = (v) =>
		typeof v === "string" &&
		guid.test(v) &&
		![
			"00000000-0000-0000-0000-000000000000",
			"00000002-0000-0000-c000-000000000000",
			"00000003-0000-0000-c000-000000000000",
		].includes(v.toLowerCase());
	if (![tenant, client, api].every(valido)) return null;
	const modo = process.env.REACT_APP_PPO_ADMIN_AUTH_MODE;
	const self = modo === "TOKEN_SELF";
	if (self) {
		if (
			api !== client.toLowerCase() ||
			audience !== api ||
			process.env.REACT_APP_ENDPOINT !== api
		)
			return null;
	} else if (
		(modo !== undefined && modo !== "API_DEDICADA") ||
		api.toLowerCase() === client.toLowerCase() ||
		(audience !== api && audience !== `api://${api}`)
	)
		return null;
	const resource = self ? api : `api://${api}`;
	return {
		config: {
			enabled: true,
			environment: "HML",
			origin: "https://dev.tora.com.br:4011",
			resource,
			audience,
			tenant,
			scope: self ? "User.Read" : "PPO.Admin.Access",
		},
		acquireAccessToken: (requested) =>
			new Promise((resolve, reject) => {
				if (requested !== resource) {
					reject(new Error("RECURSO_PPO_INVALIDO"));
					return;
				}
				authContext.acquireToken(resource, (message, token) => {
					if (message || typeof token !== "string" || !token)
						reject(new Error("AUTENTICACAO_PPO_INDISPONIVEL"));
					else resolve(token);
				});
			}),
		fetchImpl: (...args) => window.fetch(...args),
	};
}

export default criarComponenteGruposAdministrativos({
	React,
	Grupos,
	opcoesTransporte: opcoesHml(),
});
