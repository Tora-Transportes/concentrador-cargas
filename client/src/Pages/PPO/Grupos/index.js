import React, { useEffect, useRef, useState } from "react";
import { useFormik } from "formik";
import useLoadingScreen from "../../Components/LoadingScreen";
import Menusuperior from "../../Components/MenuSuperior/menusuperior";
import {
	Container,
	Row,
	Button,
	Form,
	Modal,
	InputGroup,
} from "react-bootstrap";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import {
	nameBodyTemplate,
	opcoesTemplate,
	usuarioBodyTemplate,
	renderHeader,
	criadoBodyTemplate,
	termoBodyTemplate,
	statusBodyTemplate,
	statusGrupo,
	grupoStatusValido,
	montarSolicitacaoStatus,
} from "./components/templateDataTable";
import swal from "sweetalert";
import ServicePPOGrupos from "src/services/PPO/ServicePPOGrupos";
import { useHistory } from "react-router-dom";
import * as Yup from "yup";

const GrupoSchema = Yup.object().shape({
	nome: Yup.string().required("nome é um campo obrigatório"),
	empresa: Yup.string().required("empresa é um campo obrigatório"),
	filial: Yup.string().required("filial é um campo obrigatório"),
	cod_filial: Yup.string().required("cod filial é um campo obrigatório"),
});

// Previa local: somente IDs dos grupos da listagem existente; sem transporte.
export function opcoesAuditoriaPPO(rows) {
	if (!Array.isArray(rows)) return [];
	const contagem = new Map();
	for (const row of rows) {
		if (row && Number.isInteger(row.id) && row.id > 0 && row.id <= 2147483647)
			contagem.set(row.id, (contagem.get(row.id) || 0) + 1);
	}
	return rows
		.filter(
			(row) =>
				row &&
				contagem.get(row.id) === 1 &&
				typeof row.nome === "string" &&
				row.nome.trim()
		)
		.map((row) => ({ id: row.id, nome: row.nome }));
}

export function montarSolicitacaoAuditoriaPPO(ids, rows) {
	if (
		!Array.isArray(ids) ||
		ids.length < 1 ||
		ids.length > 10 ||
		new Set(ids).size !== ids.length
	)
		return null;
	const disponiveis = new Set(opcoesAuditoriaPPO(rows).map((row) => row.id));
	if (!Array.from(ids).every((id) => disponiveis.has(id))) return null;
	// Primeira pagina de cada grupo. Nenhum cursor numerico ou dado de identidade.
	return { grupos: ids.map((id) => ({ grupoId: id, antesDaVersao: null })) };
}

// CANDIDATO E13 - NAO PUBLICAR. Sem transporte padrao ou credencial sintetica.
// A composicao operacional futura deve injetar um transporte autorizado pelo servidor.
const Grupos = ({ transporteAdministrativoPPO = null } = {}) => {
	const history = useHistory();
	const [LoadingScreen, setLoading] = useLoadingScreen();
	const [parametros, setParametros] = useState([]);
	const [globalFilter, setGlobalFilter] = useState();
	const dadosTabela = useRef(null);
	const [open, setOpen] = useState(false);
	const [openCreate, setOpenCreate] = useState(false);
	const [idEdit, setIdEdit] = useState(null);
	const inputFile = useRef(null);
	const [grupoStatus, setGrupoStatus] = useState(null);
	const [motivoStatus, setMotivoStatus] = useState("");
	const [grupoHistorico, setGrupoHistorico] = useState(null);
	const [auditoriaAberta, setAuditoriaAberta] = useState(false);
	const [gruposAuditoria, setGruposAuditoria] = useState([]);
	const [ocupadoPPO, setOcupadoPPO] = useState(false);
	const operacaoPPO = useRef(false);
	const [mensagemPPO, setMensagemPPO] = useState("");
	const [statusExigeRecarga, setStatusExigeRecarga] = useState(false);
	const statusEnviado = useRef(false);
	const [paginaHistorico, setPaginaHistorico] = useState(null);
	const [paginaAuditoria, setPaginaAuditoria] = useState(null);
	const [pedidoAuditoria, setPedidoAuditoria] = useState(null);
	const transporteDisponivel =
		transporteAdministrativoPPO !== null &&
		["alterarStatus", "consultarHistorico", "consultarAuditoria"].every(
			(metodo) => typeof transporteAdministrativoPPO[metodo] === "function"
		);
	const mensagensPPO = {
		ENTRADA_INVALIDA: "Dados inválidos.",
		AUTENTICACAO_NECESSARIA: "Autenticação necessária.",
		OPERACAO_NAO_AUTORIZADA: "Operação não autorizada.",
		CONFLITO_RECARREGAR:
			"Conflito de versão. Recarregue a página e confira o estado.",
		SERVICO_INDISPONIVEL: "Serviço indisponível.",
		RECURSO_NAO_ENCONTRADO: "Recurso não encontrado.",
		RESULTADO_NAO_CONFIRMADO:
			"Resultado não confirmado. Não reenvie sem consultar o estado.",
		COMUNICACAO_INDISPONIVEL: "Comunicação indisponível.",
	};
	async function executarPPO(metodo, pedido, sucesso) {
		if (!transporteDisponivel || !pedido || operacaoPPO.current) return;
		if (metodo === "alterarStatus") {
			if (statusEnviado.current) return;
			statusEnviado.current = true;
			setStatusExigeRecarga(true);
		}
		operacaoPPO.current = true;
		setOcupadoPPO(true);
		setMensagemPPO("");
		try {
			const resposta = await transporteAdministrativoPPO[metodo](pedido);
			if (resposta && resposta.ok === true) sucesso(resposta.data);
			else {
				const codigo = resposta && resposta.codigo;
				setMensagemPPO(
					Object.prototype.hasOwnProperty.call(mensagensPPO, codigo)
						? mensagensPPO[codigo]
						: mensagensPPO.RESULTADO_NAO_CONFIRMADO
				);
			}
		} catch (_) {
			setMensagemPPO(mensagensPPO.RESULTADO_NAO_CONFIRMADO);
		} finally {
			operacaoPPO.current = false;
			setOcupadoPPO(false);
		}
	}
	function confirmarStatusPPO() {
		const pedido = montarSolicitacaoStatus(grupoStatus, motivoStatus);
		return executarPPO("alterarStatus", pedido, (data) => {
			setMensagemPPO(
				(data.alterado ? "Status alterado." : "Nenhuma alteração realizada.") +
					" Recarregue a página para obter o estado atual."
			);
		});
	}
	function consultarHistoricoPPO(cursor = null) {
		if (!grupoHistorico || operacaoPPO.current) return;
		setPaginaHistorico(null);
		return executarPPO(
			"consultarHistorico",
			{ grupoId: grupoHistorico.id, antesDaVersao: cursor },
			setPaginaHistorico
		);
	}
	function consultarAuditoriaPPO(pedido) {
		if (!pedido || operacaoPPO.current) return;
		setPaginaAuditoria(null);
		setPedidoAuditoria(null);
		return executarPPO("consultarAuditoria", pedido, (data) => {
			setPaginaAuditoria(data);
			setPedidoAuditoria(pedido);
		});
	}
	function avancarAuditoriaPPO(id, cursor) {
		if (!pedidoAuditoria || typeof cursor !== "string") return;
		return consultarAuditoriaPPO({
			grupos: pedidoAuditoria.grupos.map((g) =>
				g.grupoId === id ? { ...g, antesDaVersao: cursor } : g
			),
		});
	}
	function linhasPPO(eventos, incluirGrupo) {
		return eventos.map((e) => (
			<tr key={`${e.grupo_id}-${e.versao_nova}`}>
				{incluirGrupo && <td>{e.grupo_nome}</td>}
				<td>{e.data_utc}</td>
				<td>{e.usuario_nome}</td>
				<td>{e.status_anterior ? "Ativo" : "Inativo"}</td>
				<td>{e.status_novo ? "Ativo" : "Inativo"}</td>
				<td>{e.versao_nova}</td>
				<td>{e.motivo}</td>
			</tr>
		));
	}
	const opcoesAuditoria = opcoesAuditoriaPPO(parametros);
	const solicitacaoAuditoria = montarSolicitacaoAuditoriaPPO(
		gruposAuditoria,
		parametros
	);
	function fecharAuditoria() {
		if (operacaoPPO.current) return;
		setPaginaAuditoria(null);
		setPedidoAuditoria(null);
		setMensagemPPO("");
		setAuditoriaAberta(false);
		setGruposAuditoria([]);
	}
	function alternarGrupoAuditoria(id) {
		if (operacaoPPO.current) return;
		setPaginaAuditoria(null);
		setPedidoAuditoria(null);
		setMensagemPPO("");
		setGruposAuditoria((atuais) => {
			if (atuais.includes(id)) return atuais.filter((item) => item !== id);
			if (atuais.length >= 10 || !opcoesAuditoria.some((row) => row.id === id))
				return atuais;
			return [...atuais, id];
		});
	}
	function handleOpen() {
		setOpen(!open);
	}
	function handleOpenCreate() {
		setOpenCreate(!openCreate);
	}

	async function loadParametros() {
		setLoading(true);
		ServicePPOGrupos.list().then(({ data }) => {
			setParametros(data.data);
		});
		setLoading(false);
	}

	const formik = useFormik({
		initialValues: {
			nome: "",
			empresa: "",
			filial: "",
			cod_filial: "",
		},
		validationSchema: GrupoSchema,
		onSubmit: async (values) => {
			setLoading(true);
			try {
				if (inputFile.current) {
					console.log(inputFile.current);
					const files = inputFile.current.files;
					if (files.length === 0) {
						swal("Ops!", "Nenhum arquivo foi selecionado.", "error");
					} else {
						await ServicePPOGrupos.create(files[0], values);
						await loadParametros();
						handleOpenCreate();
						swal("Sucesso!", "O grupo foi cadastrado", "success");
						formik.resetForm();
						inputFile.current.value = "";
					}
				}
			} catch (error) {
				console.log(error);
			}
			setLoading(false);
		},
	});
	useEffect(() => {
		loadParametros();
		setGlobalFilter("");
	}, []);

	async function handleRedirect(id, nome) {
		history.push(`/ppo/grupos/${id}/parametros?nome=${nome}`);
	}

	async function handleRedirectDrivers(id, nome) {
		history.push(`/ppo/grupos/${id}/motoristas?nome_grupo=${nome}`);
	}

	function handleStatus(row) {
		if (!grupoStatusValido(row) || operacaoPPO.current) return;
		setMensagemPPO("");
		setMotivoStatus("");
		setGrupoStatus({
			id: row.id,
			nome: row.nome,
			ativo: statusGrupo(row),
			status_versao: row.status_versao,
		});
	}

	function abrirHistorico(row) {
		if (
			!row ||
			!Number.isInteger(row.id) ||
			row.id <= 0 ||
			row.id > 2147483647 ||
			operacaoPPO.current
		)
			return;
		setPaginaHistorico(null);
		setMensagemPPO("");
		setGrupoHistorico({
			id: row.id,
			nome: typeof row.nome === "string" ? row.nome : "Grupo",
		});
	}

	function fecharStatus() {
		if (operacaoPPO.current) return;
		setMensagemPPO("");
		setGrupoStatus(null);
		setMotivoStatus("");
	}

	async function submitEdit() {
		try {
			if (inputFile.current) {
				console.log(inputFile.current);
				const files = inputFile.current.files;
				if (files.length === 0) {
					await ServicePPOGrupos.update(idEdit, false, null, formik.values);
					swal("Sucesso", "Grupo atualizado!", "success");
					handleOpen();
					await loadParametros();
				} else {
					await ServicePPOGrupos.update(idEdit, true, files[0], formik.values);
					swal("Sucesso", "Grupo atualizado!", "success");
					handleOpen();
					await loadParametros();
				}
			}
			formik.resetForm();
		} catch (error) {
			console.log(error);
		}
	}

	async function handleEditGrupo(objeto, id) {
		setIdEdit(id);
		formik.values.nome = objeto.nome;
		formik.values.empresa = objeto.empresa;
		formik.values.filial = objeto.filial;
		formik.values.cod_filial = objeto.cod_filial;
		handleOpen();
	}

	const getOpcoesTemplate = (rowData) => {
		return opcoesTemplate(
			rowData,
			swal,
			handleEditGrupo,
			handleStatus,
			handleRedirect,
			handleRedirectDrivers,
			abrirHistorico
		);
	};

	const getRenderHeader = () => {
		return renderHeader(
			inputFile,
			formik,
			globalFilter,
			setGlobalFilter,
			openCreate,
			handleOpenCreate
		);
	};

	return (
		<>
			<LoadingScreen />
			<Menusuperior />
			<Modal
				show={auditoriaAberta}
				onHide={fecharAuditoria}
				size="lg"
				backdrop={ocupadoPPO ? "static" : true}
				keyboard={!ocupadoPPO}
			>
				<Modal.Header closeButton={!ocupadoPPO}>
					<Modal.Title>Auditoria de grupos</Modal.Title>
				</Modal.Header>
				<Modal.Body>
					<p role="status">
						{!transporteDisponivel
							? "Consulta ainda não liberada."
							: mensagemPPO || (ocupadoPPO ? "Consultando..." : "")}
					</p>
					<p>
						Selecione até 10 grupos. Cada grupo terá até 50 eventos por página.
					</p>
					<div
						role="group"
						aria-label="Grupos para auditoria"
						style={{ maxHeight: 220, overflowY: "auto" }}
					>
						{opcoesAuditoria.map((row) => (
							<Form.Check
								key={row.id}
								id={`ppo-auditoria-${row.id}`}
								type="checkbox"
								label={row.nome}
								checked={gruposAuditoria.includes(row.id)}
								disabled={
									ocupadoPPO ||
									(!gruposAuditoria.includes(row.id) &&
										gruposAuditoria.length >= 10)
								}
								onChange={() => alternarGrupoAuditoria(row.id)}
							/>
						))}
						{opcoesAuditoria.length === 0 && (
							<p>Nenhum grupo disponível para seleção.</p>
						)}
					</div>
					<p>
						{gruposAuditoria.length}/10 selecionados —{" "}
						{solicitacaoAuditoria
							? "Seleção válida"
							: "Selecione grupos válidos"}
					</p>
					<Button
						variant="outline-secondary"
						disabled={ocupadoPPO}
						onClick={() => {
							if (!operacaoPPO.current) {
								setGruposAuditoria([]);
								setPaginaAuditoria(null);
								setPedidoAuditoria(null);
								setMensagemPPO("");
							}
						}}
					>
						Limpar seleção
					</Button>
					<div className="table-responsive mt-3">
						<table className="table table-striped">
							<thead>
								<tr>
									<th>Grupo</th>
									<th>Data/hora (UTC)</th>
									<th>Operador</th>
									<th>Anterior</th>
									<th>Novo</th>
									<th>Versão</th>
									<th>Motivo</th>
								</tr>
							</thead>
							<tbody>
								{paginaAuditoria ? (
									paginaAuditoria.grupos.some((g) => g.eventos.length) ? (
										paginaAuditoria.grupos.map((g) =>
											linhasPPO(g.eventos, true)
										)
									) : (
										<tr>
											<td colSpan={7}>Nenhum evento encontrado.</td>
										</tr>
									)
								) : (
									<tr>
										<td colSpan={7}>Sem resultado de consulta.</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</Modal.Body>
				<Modal.Footer>
					{paginaAuditoria &&
						paginaAuditoria.grupos.map(
							(g) =>
								g.proximaVersao !== null && (
									<Button
										key={g.grupoId}
										variant="outline-primary"
										disabled={ocupadoPPO || !transporteDisponivel}
										onClick={() =>
											avancarAuditoriaPPO(g.grupoId, g.proximaVersao)
										}
									>
										Próxima página — grupo {g.grupoId}
									</Button>
								)
						)}
					<Button
						variant="secondary"
						disabled={ocupadoPPO}
						onClick={fecharAuditoria}
					>
						Fechar
					</Button>
					<Button
						variant="primary"
						disabled={
							!transporteDisponivel || ocupadoPPO || !solicitacaoAuditoria
						}
						onClick={() => consultarAuditoriaPPO(solicitacaoAuditoria)}
					>
						Consultar{!transporteDisponivel ? " (bloqueado)" : ""}
					</Button>
				</Modal.Footer>
			</Modal>
			<Modal
				show={grupoHistorico !== null}
				onHide={() => {
					if (!operacaoPPO.current) {
						setGrupoHistorico(null);
						setPaginaHistorico(null);
						setMensagemPPO("");
					}
				}}
				size="lg"
				backdrop={ocupadoPPO ? "static" : true}
				keyboard={!ocupadoPPO}
			>
				<Modal.Header closeButton={!ocupadoPPO}>
					<Modal.Title>Histórico de status</Modal.Title>
				</Modal.Header>
				<Modal.Body>
					{grupoHistorico && (
						<p>
							<strong>Grupo:</strong> {grupoHistorico.nome}
						</p>
					)}
					<p role="status">
						{!transporteDisponivel
							? "Consulta ainda não liberada."
							: mensagemPPO || (ocupadoPPO ? "Consultando..." : "")}
					</p>
					<div className="table-responsive">
						<table className="table table-striped">
							<thead>
								<tr>
									<th>Data/hora (UTC)</th>
									<th>Operador</th>
									<th>Anterior</th>
									<th>Novo</th>
									<th>Versão</th>
									<th>Motivo</th>
								</tr>
							</thead>
							<tbody>
								{paginaHistorico ? (
									paginaHistorico.eventos.length ? (
										linhasPPO(paginaHistorico.eventos, false)
									) : (
										<tr>
											<td colSpan={6}>Nenhum evento encontrado.</td>
										</tr>
									)
								) : (
									<tr>
										<td colSpan={6}>Sem resultado de consulta.</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</Modal.Body>
				<Modal.Footer>
					<Button
						variant="secondary"
						disabled={ocupadoPPO}
						onClick={() => {
							if (!operacaoPPO.current) {
								setGrupoHistorico(null);
								setPaginaHistorico(null);
								setMensagemPPO("");
							}
						}}
					>
						Fechar
					</Button>
					<Button
						variant="primary"
						disabled={!transporteDisponivel || ocupadoPPO}
						onClick={() => consultarHistoricoPPO(null)}
					>
						Consultar{!transporteDisponivel ? " (bloqueado)" : ""}
					</Button>
					{paginaHistorico && paginaHistorico.proximaVersao !== null && (
						<Button
							variant="outline-primary"
							disabled={ocupadoPPO || !transporteDisponivel}
							onClick={() =>
								consultarHistoricoPPO(paginaHistorico.proximaVersao)
							}
						>
							Próxima página
						</Button>
					)}
				</Modal.Footer>
			</Modal>
			<Modal
				show={grupoStatus !== null}
				onHide={fecharStatus}
				backdrop={ocupadoPPO ? "static" : true}
				keyboard={!ocupadoPPO}
			>
				<Modal.Header closeButton={!ocupadoPPO}>
					<Modal.Title>
						{grupoStatus && grupoStatus.ativo === 1 ? "Desativar" : "Ativar"}{" "}
						grupo
					</Modal.Title>
				</Modal.Header>
				<Modal.Body>
					<p role="status">
						{!transporteDisponivel
							? "Operação ainda não liberada."
							: mensagemPPO ||
							  (ocupadoPPO
									? "Enviando..."
									: statusExigeRecarga
									? "Recarregue a página e confira o estado antes de qualquer nova alteração."
									: "")}
					</p>
					{grupoStatus && (
						<>
							<p>
								<strong>Grupo:</strong> {grupoStatus.nome}
							</p>
							<p>
								<strong>Versão atual:</strong> {grupoStatus.status_versao}
							</p>
						</>
					)}
					<Form.Group controlId="ppoGrupoMotivoStatus">
						<Form.Label>Motivo obrigatório</Form.Label>
						<Form.Control
							as="textarea"
							rows={3}
							maxLength={500}
							value={motivoStatus}
							disabled={ocupadoPPO || statusExigeRecarga}
							onChange={(e) => setMotivoStatus(e.target.value)}
						/>
						<Form.Text>
							{motivoStatus.length}/500 —{" "}
							{montarSolicitacaoStatus(grupoStatus, motivoStatus)
								? "Motivo válido"
								: "Informe um motivo válido"}
						</Form.Text>
					</Form.Group>
				</Modal.Body>
				<Modal.Footer>
					<Button
						variant="secondary"
						disabled={ocupadoPPO}
						onClick={fecharStatus}
					>
						Fechar
					</Button>
					<Button
						variant="primary"
						disabled={
							!transporteDisponivel ||
							ocupadoPPO ||
							statusExigeRecarga ||
							!montarSolicitacaoStatus(grupoStatus, motivoStatus)
						}
						onClick={confirmarStatusPPO}
					>
						Confirmar{!transporteDisponivel ? " (bloqueado)" : ""}
					</Button>
				</Modal.Footer>
			</Modal>
			<Modal show={open} onHide={handleOpen}>
				<Modal.Header closeButton>
					<Modal.Title>Editando Grupo</Modal.Title>
				</Modal.Header>
				<Modal.Body>
					<Form>
						<Form.Group className="mb-3" controlId="validationFormikNomeEdit">
							<Form.Label>Nome</Form.Label>
							<InputGroup hasValidation>
								<Form.Control
									type="text"
									placeholder="Nome"
									aria-describedby="inputGroupPrepend"
									name="nome"
									value={formik.values.nome}
									onChange={formik.handleChange}
									isInvalid={!!formik.errors.nome}
								/>
								<Form.Control.Feedback type="invalid">
									{formik.errors.nome}
								</Form.Control.Feedback>
							</InputGroup>
						</Form.Group>
						<Form.Group
							className="mb-3"
							controlId="validationFormikEmpresaEdit"
						>
							<Form.Label>Empresa</Form.Label>
							<InputGroup hasValidation>
								<Form.Control
									type="text"
									placeholder="Empresa"
									aria-describedby="inputGroupPrepend"
									name="empresa"
									value={formik.values.empresa}
									onChange={formik.handleChange}
									isInvalid={!!formik.errors.empresa}
								/>
								<Form.Control.Feedback type="invalid">
									{formik.errors.empresa}
								</Form.Control.Feedback>
							</InputGroup>
						</Form.Group>
						<Form.Group className="mb-3" controlId="validationFormikFilialEdit">
							<Form.Label>Filial</Form.Label>
							<InputGroup hasValidation>
								<Form.Control
									type="text"
									placeholder="Filial"
									aria-describedby="inputGroupPrepend"
									name="filial"
									value={formik.values.filial}
									onChange={formik.handleChange}
									isInvalid={!!formik.errors.filial}
								/>
								<Form.Control.Feedback type="invalid">
									{formik.errors.filial}
								</Form.Control.Feedback>
							</InputGroup>
						</Form.Group>
						<Form.Group
							className="mb-3"
							controlId="validationFormikCodFilialEdit"
						>
							<Form.Label>Cod. Filial</Form.Label>
							<InputGroup hasValidation>
								<Form.Control
									type="text"
									placeholder="Cod. Filial"
									aria-describedby="inputGroupPrepend"
									name="cod_filial"
									value={formik.values.cod_filial}
									onChange={formik.handleChange}
									isInvalid={!!formik.errors.cod_filial}
								/>
								<Form.Control.Feedback type="invalid">
									{formik.errors.cod_filial}
								</Form.Control.Feedback>
							</InputGroup>
						</Form.Group>
						<Form.Group className="mb-3" controlId="validationFormikTermo">
							<Form.Label>Termo</Form.Label>
							<Form.Control
								type="file"
								accept=".pdf"
								required
								ref={inputFile}
							/>
						</Form.Group>
					</Form>
				</Modal.Body>
				<Modal.Footer>
					<Button variant="secondary" onClick={handleOpen}>
						Fechar
					</Button>
					<Button variant="primary" onClick={submitEdit}>
						Salvar
					</Button>
				</Modal.Footer>
			</Modal>
			<Container className="pagina-produtos">
				<Row>
					<h1 className="class-title-produto">Grupos</h1>
					<div className="mb-3">
						<Button
							variant="outline-secondary"
							onClick={() => {
								if (!operacaoPPO.current) {
									setGruposAuditoria([]);
									setPaginaAuditoria(null);
									setPedidoAuditoria(null);
									setMensagemPPO("");
									setAuditoriaAberta(true);
								}
							}}
						>
							Auditoria de grupos
						</Button>
					</div>
					<div className="datatable-responsive-demoPermissoes">
						<DataTable
							className="p-datatable-responsive-demoPermissoes"
							ref={dadosTabela}
							globalFilter={globalFilter}
							value={parametros}
							header={getRenderHeader()}
							paginator
							rows={60}
							paginatorTemplate=" PrevPageLink PageLinks NextPageLink  CurrentPageReport RowsPerPageDropdown"
							emptyMessage="Não foram encontrados resultados nessa busca."
							rowsPerPageOptions={[80, 100]}
							stripedRows
						>
							<Column
								body={nameBodyTemplate}
								field="nome"
								header="Nome"
								bodyStyle={{ color: "red" }}
								//className="table-column-nome"
							/>
							<Column
								field="empresa"
								header="Empresa"
								bodyStyle={{ color: "red" }}
								//className="table-column-nome"
							/>
							<Column
								field="filial"
								header="Filial"
								bodyStyle={{ color: "red" }}
								//className="table-column-nome"
							/>
							<Column
								field="cod_filial"
								header="Cod. Filial"
								bodyStyle={{ color: "red" }}
								//className="table-column-nome"
							/>
							<Column
								body={criadoBodyTemplate}
								field="cod_usu_create"
								header="Criado por:"
								className="table-column-email"
							/>
							<Column
								body={usuarioBodyTemplate}
								field="cod_usu_update"
								header="Atualizado por:"
								className="table-column-email"
							/>
							<Column
								body={termoBodyTemplate}
								field="pdf_data"
								header="Termo"
								className="table-column-email"
							/>
							<Column field="ativo" header="Status" body={statusBodyTemplate} />
							<Column
								header="Ações"
								body={getOpcoesTemplate}
								className="table-column-acoes"
							/>
						</DataTable>
					</div>
				</Row>
			</Container>
		</>
	);
};

export default Grupos;
