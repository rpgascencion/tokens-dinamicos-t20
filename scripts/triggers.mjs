/**
 * Motor de avaliação de triggers (Efeitos Ativos e Itens Equipados) e aplicação
 * de presets de token/retrato/escala/anel dinâmico no ator e nos tokens em cena.
 */
import { MOD, FLAG_CONFIG, cfg, normalizar, lerConfig } from "./config.mjs";

/** Bloqueio por ator para evitar reentrância quando a atualização dispara novos hooks. */
const emAtualizacao = new Set();

/**
 * Determina se um item do Tormenta20 está equipado.
 * Suporta tanto armas (system.equipado numérico: 0, 1 ou 2 mãos),
 * quanto equipamentos/acessórios (booleano) e o formato equipado2.slot.
 */
export function itemEstaEquipado(item) {
	const sys = item?.system;
	if (!sys) return false;
	if (typeof sys.equipado === "number") return sys.equipado > 0;
	if (typeof sys.equipado === "boolean") return sys.equipado;
	if (sys.equipado2 && typeof sys.equipado2 === "object") {
		return Number(sys.equipado2.slot) > 0;
	}
	return Boolean(sys.equipado);
}

/** Lê os PV atuais e máximos do ator (compatível com personagens e ameaças/bosses do T20). */
export function lerVidaAtor(actor) {
	const fontes = [
		actor?.system?.attributes?.pv,
		actor?.system?.resources?.pv,
		actor?.system?.pv
	];
	for (const obj of fontes) {
		if (obj && typeof obj === "object" && (obj.value !== undefined || obj.max !== undefined)) {
			const atual = Number(obj.value) || 0;
			const max = Number(obj.max) || 0;
			const pct = max > 0 ? (atual / max) * 100 : (atual > 0 ? 100 : 0);
			return { atual, max, pct };
		}
	}
	return null;
}

/** Verifica se uma definição de trigger está preenchida e válida para avaliação. */
export function triggerEhValido(t) {
	if (!t) return false;
	if (t.tipo === "vida") return Number.isFinite(Number(t.valor));
	return normalizar(t.alvo).length > 0;
}

/**
 * Coleta um retrato instantâneo dos efeitos ativos (incluindo status/condições),
 * itens equipados e vida (PV) de um ator para avaliação de triggers.
 */
export function coletarEstadoAtor(actor) {
	const efeitosAtivos = new Set();
	const itensEquipados = new Set();
	const itensNoAtor = new Set();
	const vida = lerVidaAtor(actor);

	if (!actor) return { efeitosAtivos, itensEquipados, itensNoAtor, vida };

	// Efeitos ativos aplicados no ator (próprios + transferidos de itens/habilidades)
	const listaEfeitos = [];
	if (typeof actor.allApplicableEffects === "function") {
		for (const ef of actor.allApplicableEffects()) listaEfeitos.push(ef);
	} else if (actor.appliedEffects) {
		for (const ef of actor.appliedEffects) listaEfeitos.push(ef);
	}
	if (actor.effects) {
		for (const ef of actor.effects) {
			if (!listaEfeitos.includes(ef)) listaEfeitos.push(ef);
		}
	}

	for (const ef of listaEfeitos) {
		if (!ef || ef.disabled || ef.isSuppressed) continue;
		const nome = normalizar(ef.name ?? ef.label);
		if (nome) efeitosAtivos.add(nome);
		if (ef.statuses) {
			for (const st of ef.statuses) {
				const nst = normalizar(st);
				if (nst) efeitosAtivos.add(nst);
			}
		}
	}

	// Status diretamente presentes em actor.statuses (Foundry v12+)
	if (actor.statuses) {
		for (const st of actor.statuses) {
			const nst = normalizar(st);
			if (nst) efeitosAtivos.add(nst);
		}
	}

	// Itens do ator e itens equipados
	if (actor.items) {
		for (const item of actor.items) {
			if (!item) continue;
			const nome = normalizar(item.name);
			if (!nome) continue;
			itensNoAtor.add(nome);
			if (itemEstaEquipado(item)) {
				itensEquipados.add(nome);
			}
		}
	}

	return { efeitosAtivos, itensEquipados, itensNoAtor, vida };
}

/** Avalia uma condição individual contra o estado atual do ator. */
export function condicaoSatisfeita(cond, estado) {
	if (!cond) return false;
	if (cond.tipo === "vida") {
		if (!estado?.vida) return false;
		const atual = cond.unidade === "abs" ? estado.vida.atual : estado.vida.pct;
		const limite = Number(cond.valor);
		if (!Number.isFinite(limite)) return false;
		const eps = 1e-6;
		switch (cond.operador) {
			case "lt":  return atual < limite - eps;
			case "gte": return atual >= limite - eps;
			case "gt":  return atual > limite + eps;
			case "eq":  return Math.abs(atual - limite) <= (cond.unidade === "abs" ? eps : 0.05);
			case "lte":
			default:    return atual <= limite + eps;
		}
	}

	const alvo = normalizar(cond.alvo);
	if (!alvo) return false;
	const presente = cond.tipo === "item"
		? estado.itensEquipados.has(alvo)
		: estado.efeitosAtivos.has(alvo);
	return cond.negar ? !presente : presente;
}

/** Verifica se todos (ou qualquer um) os triggers válidos de um preset estão satisfeitos. */
export function presetTriggerAtivo(preset, estado) {
	const validos = (preset?.triggers ?? []).filter(triggerEhValido);
	if (!validos.length) return false;
	if (preset.modoTrigger === "any") {
		return validos.some((c) => condicaoSatisfeita(c, estado));
	}
	return validos.every((c) => condicaoSatisfeita(c, estado));
}

/**
 * Avalia todos os presets configurados do ator e determina qual preset
 * deve estar ativo agora por causa de triggers.
 *
 * Regras:
 * - Presets com triggers válidos são ordenados por prioridade decrescente (estável).
 * - O primeiro preset cujos triggers forem satisfeitos vence.
 * - Se nenhum trigger estiver ativo e antes havia um trigger ativo, reverte para o
 *   preset base (basePresetId → preset marcado como padrão → backup original).
 * - Se nenhum trigger estiver ativo e também não havia trigger antes, retorna null
 *   para não sobrescrever a escolha manual do jogador.
 */
export function avaliarTriggers(config, estado) {
	const presets = Array.isArray(config?.presets) ? config.presets : [];
	const candidatos = presets
		.map((preset, indice) => ({ preset, indice }))
		.filter(({ preset }) => (preset.triggers ?? []).some(triggerEhValido))
		.sort((a, b) => {
			const pa = Number(a.preset.prioridade) || 0;
			const pb = Number(b.preset.prioridade) || 0;
			if (pb !== pa) return pb - pa;
			return a.indice - b.indice;
		});

	for (const { preset } of candidatos) {
		if (presetTriggerAtivo(preset, estado)) {
			return { acao: "trigger", preset };
		}
	}

	// Nenhum trigger ativo no momento: só reverte se antes estava num preset ativado por trigger
	if (config?.activeTriggerId) {
		const base = presets.find((p) => p.id === config.basePresetId)
			?? presets.find((p) => p.padrao)
			?? null;
		if (base) {
			return { acao: "reverter-base", preset: base };
		}
		if (config.originalBackup) {
			return { acao: "reverter-original", backup: config.originalBackup };
		}
		return { acao: "limpar-trigger" };
	}

	return null;
}

/** Captura um snapshot da aparência atual do ator para backup/reversão. */
export function capturarSnapshotAtor(actor) {
	const pt = actor?.prototypeToken ?? {};
	const tex = pt.texture ?? {};
	const ring = pt.ring ? {
		enabled: Boolean(pt.ring.enabled),
		colors: pt.ring.colors ? structuredClone(pt.ring.colors) : undefined,
		effects: pt.ring.effects,
		subject: pt.ring.subject ? structuredClone(pt.ring.subject) : undefined
	} : null;

	return {
		tokenSrc: String(tex.src ?? ""),
		avatarSrc: String(actor?.img ?? ""),
		escala: Number(tex.scaleX ?? 1) || 1,
		largura: Number(pt.width ?? 1) || 1,
		altura: Number(pt.height ?? 1) || 1,
		ring
	};
}

/** Lê dimensões e escala atuais de um token ou prototypeToken. */
export function lerDimensoesAtuais(tokenOuProto) {
	if (!tokenOuProto) return { width: 1, height: 1, scaleX: 1, scaleY: 1 };
	const tex = tokenOuProto.texture ?? {};
	return {
		width: Number(tokenOuProto.width ?? 1) || 1,
		height: Number(tokenOuProto.height ?? 1) || 1,
		scaleX: Number(tex.scaleX ?? 1) || 1,
		scaleY: Number(tex.scaleY ?? 1) || 1
	};
}

/** Compara apenas os campos de dimensão/escala que o módulo efetivamente aplicou. */
function dimensoesAindaSaoNossas(atual, aplicada) {
	if (!atual || !aplicada) return false;
	const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.001;
	for (const k of ["width", "height", "scaleX", "scaleY"]) {
		if (aplicada[k] !== undefined && !eq(atual[k], aplicada[k])) return false;
	}
	return true;
}

/**
 * Monta os patches de atualização para o ator (`prototypeToken` + opcional `img`)
 * e para os tokens colocados na cena.
 *
 * Regras de tamanho/escala:
 * - Se `preset.aplicarEscala` for `false`: NUNCA sobrescreve escala/dimensões já alteradas no token.
 *   Só reverte dimensões se o preset anterior do próprio módulo as tiver alterado E o token ainda
 *   estiver exatamente com os valores que o módulo aplicou (sem alteração externa no meio tempo).
 * - Se `preset.aplicarEscala` for `true`: SEMPRE atualiza `width` e `height` (Dimensões — Espaços da Grade),
 *   usando `largura`/`altura` (ou `escala` como fallback caso só escala tenha sido informada), e só mexe em
 *   `texture.scaleX`/`scaleY` se `escala` estiver preenchida (ou se o usuário mudou escala visual).
 */
export function montarPatchesPreset(preset, opts = {}) {
	const { escalaGerenciada = null, estadoAtualToken = null } = (opts && typeof opts === "object") ? opts : {};
	const tokenData = {};
	let proximaEscalaGerenciada = null;

	if (preset.tokenSrc) {
		tokenData["texture.src"] = preset.tokenSrc;
	}

	if (preset.aplicarEscala) {
		const esc = Number(preset.escala) > 0 ? Number(preset.escala) : null;
		const largura = Number(preset.largura) > 0 ? Number(preset.largura) : (esc ?? 1);
		const altura = Number(preset.altura) > 0 ? Number(preset.altura) : (esc ?? 1);

		// Sempre atualiza Dimensões (Espaços da Grade): Largura e Altura
		tokenData.width = largura;
		tokenData.height = altura;

		const aplicada = { width: largura, height: altura };
		// Só altera escala visual se explicitamente preenchida (quando largura/altura já foram informadas)
		// ou se apenas escala visual foi definida e for diferente da largura (evita dobrar tamanho no Foundry)
		if (esc !== null && (Number(preset.largura) > 0 || Number(preset.altura) > 0)) {
			tokenData["texture.scaleX"] = esc;
			tokenData["texture.scaleY"] = esc;
			aplicada.scaleX = esc;
			aplicada.scaleY = esc;
		}

		proximaEscalaGerenciada = {
			antes: escalaGerenciada?.antes
				? structuredClone(escalaGerenciada.antes)
				: (estadoAtualToken ? structuredClone(estadoAtualToken) : null),
			aplicada
		};
	} else if (escalaGerenciada?.antes && escalaGerenciada?.aplicada) {
		// Só reverte se ninguém alterou manualmente a escala/tamanho do token depois do nosso preset
		if (!estadoAtualToken || dimensoesAindaSaoNossas(estadoAtualToken, escalaGerenciada.aplicada)) {
			const { antes, aplicada } = escalaGerenciada;
			if (aplicada.width !== undefined && Number(antes.width) > 0) tokenData.width = Number(antes.width);
			if (aplicada.height !== undefined && Number(antes.height) > 0) tokenData.height = Number(antes.height);
			if (aplicada.scaleX !== undefined && Number(antes.scaleX) > 0) tokenData["texture.scaleX"] = Number(antes.scaleX);
			if (aplicada.scaleY !== undefined && Number(antes.scaleY) > 0) tokenData["texture.scaleY"] = Number(antes.scaleY);
		}
		proximaEscalaGerenciada = null;
	}

	if (preset.ring && typeof preset.ring === "object") {
		tokenData["ring.enabled"] = Boolean(preset.ring.enabled);
		if (preset.ring.colors) {
			if (preset.ring.colors.ring !== undefined) tokenData["ring.colors.ring"] = preset.ring.colors.ring;
			if (preset.ring.colors.background !== undefined) tokenData["ring.colors.background"] = preset.ring.colors.background;
		}
		if (preset.ring.effects !== undefined) tokenData["ring.effects"] = preset.ring.effects;
		if (preset.ring.subject) {
			if (preset.ring.subject.scale !== undefined) tokenData["ring.subject.scale"] = preset.ring.subject.scale;
			if (preset.ring.subject.texture !== undefined) tokenData["ring.subject.texture"] = preset.ring.subject.texture;
		}
	}

	const actorData = {};
	for (const [k, v] of Object.entries(tokenData)) {
		actorData[`prototypeToken.${k}`] = v;
	}
	if (preset.aplicarAvatar && preset.avatarSrc) {
		actorData.img = preset.avatarSrc;
	}

	return { tokenData, actorData, proximaEscalaGerenciada };
}

/** Monta os patches para restaurar o backup original do ator. */
export function montarPatchesOriginal(backup) {
	if (!backup) return { tokenData: {}, actorData: {} };
	const tokenData = {};
	if (backup.tokenSrc) tokenData["texture.src"] = backup.tokenSrc;
	if (Number(backup.escala) > 0) {
		tokenData["texture.scaleX"] = Number(backup.escala);
		tokenData["texture.scaleY"] = Number(backup.escala);
	}
	if (Number(backup.largura) > 0) tokenData.width = Number(backup.largura);
	if (Number(backup.altura) > 0) tokenData.height = Number(backup.altura);
	if (backup.ring && typeof backup.ring === "object") {
		tokenData["ring.enabled"] = Boolean(backup.ring.enabled);
		if (backup.ring.subject?.texture !== undefined) tokenData["ring.subject.texture"] = backup.ring.subject.texture;
		if (backup.ring.subject?.scale !== undefined) tokenData["ring.subject.scale"] = backup.ring.subject.scale;
	}
	const actorData = {};
	for (const [k, v] of Object.entries(tokenData)) {
		actorData[`prototypeToken.${k}`] = v;
	}
	if (backup.avatarSrc) actorData.img = backup.avatarSrc;
	return { tokenData, actorData };
}

/** Resolve o ator base (de mundo) quando o documento vem de um token vinculado. */
export function resolverAtorAlvo(actorOrToken) {
	if (!actorOrToken) return null;
	if (actorOrToken.documentName === "Token") return actorOrToken.actor;
	if (actorOrToken.isToken && actorOrToken.token?.actorLink && actorOrToken.token?.baseActor) {
		return actorOrToken.token.baseActor;
	}
	return actorOrToken;
}

/**
 * Aplica um preset ao ator (protótipo + retrato opcional + tokens na cena).
 * @param {Actor} actor
 * @param {object} preset
 * @param {object} [opts]
 * @param {boolean} [opts.porTrigger=false] - Se foi disparado por trigger automático.
 * @param {boolean} [opts.atualizarBase=true] - Se manual, atualiza o preset base para reversões futuras.
 * @param {TokenDocument} [opts.tokenDoc=null] - Token específico caso seja não-vinculado.
 */
export async function aplicarPresetNoAtor(actor, preset, { porTrigger = false, atualizarBase = true, tokenDoc = null } = {}) {
	if (!actor || !preset) return false;
	const chaveLock = actor.uuid ?? actor.id;
	if (emAtualizacao.has(chaveLock)) return false;

	emAtualizacao.add(chaveLock);
	try {
		const config = lerConfig(actor);
		if (!config.originalBackup) {
			config.originalBackup = capturarSnapshotAtor(actor);
		}

		const ehUnlinked = Boolean(tokenDoc && !tokenDoc.actorLink);
		const refToken = tokenDoc
			?? canvas?.scene?.tokens?.find((t) => t.actorId === actor.id && t.actorLink)
			?? actor.prototypeToken;
		const estadoAtualToken = lerDimensoesAtuais(refToken);

		const { tokenData, actorData, proximaEscalaGerenciada } = montarPatchesPreset(preset, {
			escalaGerenciada: config.escalaGerenciada,
			estadoAtualToken
		});

		const nextConfig = {
			...config,
			activePresetId: preset.id,
			activeTriggerId: porTrigger ? preset.id : null,
			basePresetId: (!porTrigger && atualizarBase) ? preset.id : config.basePresetId,
			escalaGerenciada: proximaEscalaGerenciada
		};

		if (ehUnlinked) {
			if (Object.keys(tokenData).length) await tokenDoc.update(tokenData);
			const unlinkedActorUpdate = { [`flags.${MOD}.${FLAG_CONFIG}`]: nextConfig };
			if (preset.aplicarAvatar && preset.avatarSrc) unlinkedActorUpdate.img = preset.avatarSrc;
			await actor.update(unlinkedActorUpdate);
		} else {
			const update = {
				...actorData,
				[`flags.${MOD}.${FLAG_CONFIG}`]: nextConfig
			};
			await actor.update(update);
			await atualizarTokensEmCena(actor, tokenData);
		}

		if (porTrigger && cfg("notificarTroca", false)) {
			ui.notifications?.info(`Tokens Dinâmicos: ${actor.name} → ${preset.nome}`);
		}
		return true;
	} finally {
		emAtualizacao.delete(chaveLock);
	}
}

/** Restaura o ator para o snapshot original salvo antes da primeira troca. */
export async function restaurarOriginalNoAtor(actor, { tokenDoc = null } = {}) {
	if (!actor) return false;
	const chaveLock = actor.uuid ?? actor.id;
	if (emAtualizacao.has(chaveLock)) return false;

	emAtualizacao.add(chaveLock);
	try {
		const config = lerConfig(actor);
		if (!config.originalBackup) return false;
		const { tokenData, actorData } = montarPatchesOriginal(config.originalBackup);

		const nextConfig = {
			...config,
			activePresetId: null,
			activeTriggerId: null,
			basePresetId: null,
			escalaGerenciada: null
		};

		if (tokenDoc && !tokenDoc.actorLink) {
			if (Object.keys(tokenData).length) await tokenDoc.update(tokenData);
			const unlinkedUpdate = { [`flags.${MOD}.${FLAG_CONFIG}`]: nextConfig };
			if (config.originalBackup.avatarSrc) unlinkedUpdate.img = config.originalBackup.avatarSrc;
			await actor.update(unlinkedUpdate);
		} else {
			await actor.update({
				...actorData,
				[`flags.${MOD}.${FLAG_CONFIG}`]: nextConfig
			});
			await atualizarTokensEmCena(actor, tokenData);
		}
		return true;
	} finally {
		emAtualizacao.delete(chaveLock);
	}
}

/** Atualiza todos os tokens vinculados deste ator nas cenas (cena ativa + visualizada). */
async function atualizarTokensEmCena(actor, tokenData) {
	if (!Object.keys(tokenData).length) return;
	const cenas = new Set();
	if (game.scenes?.active) cenas.add(game.scenes.active);
	if (canvas?.scene) cenas.add(canvas.scene);

	for (const cena of cenas) {
		const alvos = cena.tokens.filter((t) => t.actorId === actor.id && t.actorLink);
		if (!alvos.length) continue;
		const updates = alvos.map((t) => ({ _id: t.id, ...tokenData }));
		await cena.updateEmbeddedDocuments("Token", updates);
	}
}

/**
 * Garante que apenas UM cliente conectado processe o hook de trigger no multiplayer
 * (evita corrida quando GM e jogador recebem o mesmo evento simultaneamente).
 */
export function esteClienteDeveProcessar(actor, userId) {
	if (!actor) return false;
	if (userId && game.user?.id === userId && actor.isOwner) return true;
	const gmAtivo = game.users?.activeGM;
	if (gmAtivo) return gmAtivo.id === game.user?.id && !actor.testUserPermission?.(game.users.get(userId), "OWNER");
	return Boolean(actor.isOwner);
}

/** Reavalia todos os triggers de um ator e aplica/reverte o token se necessário. */
export async function reavaliarTriggersAtor(actor, { forcar = false } = {}) {
	const alvo = resolverAtorAlvo(actor);
	if (!alvo) return null;
	const config = lerConfig(alvo);
	if (!config.presets.length) return null;

	const tokenDoc = alvo.isToken ? alvo.token : null;
	const estado = coletarEstadoAtor(alvo);
	const resultado = avaliarTriggers(config, estado);
	if (!resultado) return null;

	if (resultado.acao === "trigger") {
		if (!forcar && config.activeTriggerId === resultado.preset.id && config.activePresetId === resultado.preset.id) {
			return resultado;
		}
		await aplicarPresetNoAtor(alvo, resultado.preset, { porTrigger: true, atualizarBase: false, tokenDoc });
		return resultado;
	}

	if (resultado.acao === "reverter-base") {
		await aplicarPresetNoAtor(alvo, resultado.preset, { porTrigger: false, atualizarBase: false, tokenDoc });
		return resultado;
	}

	if (resultado.acao === "reverter-original") {
		await restaurarOriginalNoAtor(alvo, { tokenDoc });
		return resultado;
	}

	if (resultado.acao === "limpar-trigger") {
		await alvo.setFlag(MOD, FLAG_CONFIG, { ...config, activeTriggerId: null });
		return resultado;
	}

	return null;
}
