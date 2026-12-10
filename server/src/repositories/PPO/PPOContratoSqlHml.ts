// E23-B8: contratos SQL E18/E19. Sem credenciais ou conexoes proprias.
export function tenantPPO(valor: unknown): string {
  if (typeof valor !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(valor) ||
      valor === '00000000-0000-0000-0000-000000000000') throw new Error('TENANT_PPO_INVALIDO');
  return valor.toLowerCase();
}
export const GRUPO_HML_PPO = 52;
export const SQL_GUARDA_PPO = `SET NOCOUNT ON;
IF ISNULL(UPPER(CONVERT(nvarchar(128),SERVERPROPERTY('MachineName'))),N'')<>N'DBSQL-HML02'
 OR ISNULL(UPPER(CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))),N'')<>N'DBSQL-HML02'
 OR ISNULL(DB_NAME(),N'')<>N'PPO' THROW 51800,'AMBIENTE_HML_INVALIDO',1;
IF ISNULL(USER_NAME(),N'') COLLATE Latin1_General_100_BIN2<>N'PPO_HML_E18_BACKEND'
 OR ISNULL(SUSER_SNAME(),N'') COLLATE Latin1_General_100_BIN2<>N'PPO_HML_E18_BACKEND'
 THROW 51716,'IDENTIDADE_INTERNA_INVALIDA',1;
`;
