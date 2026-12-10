import React from "react";
import { BsPencilSquare, BsPersonVcardFill } from "react-icons/bs";
import { Button, Form, InputGroup, FormControl, Modal } from "react-bootstrap";
import { MdAddCircleOutline } from "react-icons/md";
import { IoMdOptions } from "react-icons/io";
import { BsInfoCircle } from "react-icons/bs";

export const renderHeader = (
	inputFile,
	formik,
	globalFilter,
	setGlobalFilter,
	open,
	handleOpen
) => {
	return (
		<div className="header-table-produto">
			<Button
				onClick={handleOpen}
				style={{ backgroundColor: "#00652e", borderColor: "#00652e" }}
			>
				<MdAddCircleOutline
					style={{ marginBottom: "3px", marginRight: "3px" }}
				/>
				Adicionar
			</Button>
			<Modal show={open} onHide={handleOpen}>
				<Modal.Header closeButton>
					<Modal.Title>Adicionar Grupo</Modal.Title>
				</Modal.Header>
				<Modal.Body>
					<Form>
						<Form.Group className="mb-3" controlId="validationFormikNome">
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
						<Form.Group className="mb-3" controlId="validationFormikEmpresa">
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
						<Form.Group className="mb-3" controlId="validationFormikFilial">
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
						<Form.Group className="mb-3" controlId="validationFormikCodFilial">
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
					<Button variant="primary" onClick={formik.handleSubmit}>
						Salvar
					</Button>
				</Modal.Footer>
			</Modal>
			<div className="header-table-filter-produto">
				<InputGroup>
					<FormControl
						placeholder="Pesquisar grupo"
						value={globalFilter}
						onChange={(e) => setGlobalFilter(e.target.value)}
					/>
					<i className="pi pi-search" />
				</InputGroup>
			</div>
		</div>
	);
};

// Unknown state must never be interpreted as inactive or version zero.
export function statusGrupo(row) {
	if (!row) return null;
	if (row.ativo === true || row.ativo === 1) return 1;
	if (row.ativo === false || row.ativo === 0) return 0;
	return null;
}

export function versaoGrupoValida(v) {
	return (
		typeof v === "string" &&
		v.trim() === v &&
		/^(0|[1-9][0-9]{0,18})$/.test(v) &&
		(v.length < 19 || v <= "9223372036854775807")
	);
}

export function grupoStatusValido(row) {
	return (
		!!row &&
		Number.isInteger(row.id) &&
		row.id > 0 &&
		row.id <= 2147483647 &&
		statusGrupo(row) !== null &&
		versaoGrupoValida(row.status_versao)
	);
}

export function montarSolicitacaoStatus(row, motivo) {
	if (
		!grupoStatusValido(row) ||
		typeof motivo !== "string" ||
		!motivo.trim() ||
		motivo.trim().length > 500 ||
		motivo.indexOf("\u0000") !== -1
	)
		return null;
	const atual = statusGrupo(row);
	return {
		grupoId: row.id,
		statusEsperado: atual,
		versaoEsperada: row.status_versao,
		novoStatus: atual === 1 ? 0 : 1,
		motivo: motivo.trim(),
	};
}

export const statusBodyTemplate = (row) => {
	const status = statusGrupo(row);
	return (
		<span
			style={{
				color: status === 1 ? "#00652e" : status === 0 ? "#a12626" : "#666",
			}}
		>
			{status === 1 ? "Ativo" : status === 0 ? "Inativo" : "Indisponível"}
		</span>
	);
};

export const opcoesTemplate = (
	rowData,
	swal,
	handleEditGrupo,
	handleStatus,
	handleRedirect,
	handleRedirectDrivers,
	abrirHistorico
) => {
	return (
		<div className="opcoes-table">
			<Button
				variant="outline-success"
				onClick={(e) => {
					e.preventDefault();
					handleRedirect(rowData.id, rowData.nome);
				}}
			>
				<IoMdOptions className="icon-editar" />
				Parâmetros
			</Button>
			<Button
				variant="outline-warning"
				onClick={(e) => {
					e.preventDefault();
					handleEditGrupo(rowData, rowData.id);
				}}
			>
				<BsPencilSquare className="icon-editar" />
				Editar
			</Button>
			<Button
				variant={
					statusGrupo(rowData) === 1 ? "outline-danger" : "outline-success"
				}
				disabled={!grupoStatusValido(rowData)}
				onClick={(e) => {
					e.preventDefault();
					if (grupoStatusValido(rowData)) handleStatus(rowData);
				}}
			>
				{statusGrupo(rowData) === 1
					? "Desativar"
					: statusGrupo(rowData) === 0
					? "Ativar"
					: "Status"}{" "}
				(prévia)
			</Button>
			<Button
				variant="outline-secondary"
				disabled={
					!Number.isInteger(rowData.id) ||
					rowData.id <= 0 ||
					rowData.id > 2147483647
				}
				title="Prévia do histórico auditado"
				onClick={(e) => {
					e.preventDefault();
					if (
						Number.isInteger(rowData.id) &&
						rowData.id > 0 &&
						rowData.id <= 2147483647
					)
						abrirHistorico(rowData);
				}}
			>
				Histórico
			</Button>
			<Button
				variant="outline-primary"
				onClick={(e) => {
					e.preventDefault();
					handleRedirectDrivers(rowData.id, rowData.nome);
				}}
			>
				<BsPersonVcardFill className="icon-des" />
				Motoristas
			</Button>
		</div>
	);
};

function openBase64PdfInNewTab(base64String, fileName = "document.pdf") {
	const byteCharacters = atob(base64String);

	const byteNumbers = new Array(byteCharacters.length);
	for (let i = 0; i < byteCharacters.length; i++) {
		byteNumbers[i] = byteCharacters.charCodeAt(i);
	}
	const byteArray = new Uint8Array(byteNumbers);
	const blob = new Blob([byteArray], { type: "application/pdf" });

	const blobUrl = URL.createObjectURL(blob);
	const newTab = window.open(blobUrl, "_blank");

	newTab.document.title = fileName;
}

export const nameBodyTemplate = (rowData) => {
	return <span style={{ color: "#000" }}>{rowData.nome}</span>;
};
export const usuarioBodyTemplate = (rowData) => {
	try {
		const [data, time] = rowData.updated_at?.split("T");
		return (
			<span style={{ color: "#000" }}>{`${rowData.cod_usu_update} | ${data
				.split("-")
				.reverse()
				.join("-")} às ${time.split(".")[0]}`}</span>
		);
	} catch (error) {
		return <>-</>;
	}
};

export const criadoBodyTemplate = (rowData) => {
	const [data, time] = rowData.created_at?.split("T");
	return (
		<span style={{ color: "#000" }}>{`${rowData.cod_usu_create} | ${data
			.split("-")
			.reverse()
			.join("-")} às ${time.split(".")[0]}`}</span>
	);
};

export const termoBodyTemplate = (rowData) => {
	if (rowData.pdf_data != null) {
		return (
			<Button
				variant="outline-primary"
				onClick={(e) => {
					e.preventDefault();
					openBase64PdfInNewTab(rowData.pdf_data);
				}}
			>
				<BsInfoCircle className="icon-info" />
				Visualizar
			</Button>
		);
	} else {
		return <span>Sem Termo anexado</span>;
	}
};
