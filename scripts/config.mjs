/**
 * Constantes, configurações do mundo/cliente e esquema de flags do ator
 * para o módulo Tokens Dinâmicos (T20).
 */
export const MOD = "tokens-dinamicos-t20";
export const FLAG_CONFIG = "config";

/** Normaliza texto para comparação insensível a maiúsculas, acentos e espaços extras. */
export function normalizar(texto) {
	return String(texto ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.trim()
		.replace(/\s+/g, " ");
}

/** Gera identificador curto único sem depender de APIs específicas de versão. */
export function gerarId(prefixo = "p") {
	const rand = globalThis.foundry?.utils?.randomID?.(8)
		?? Math.random().toString(36).slice(2, 10);
	return `${prefixo}_${rand}`;
}

/** Lê uma configuração registrada com fallback seguro. */
export function cfg(chave, padrao) {
	try {
		return game.settings.get(MOD, chave);
	} catch {
		return padrao;
	}
}

/** Verifica se o usuário atual pode editar presets/triggers deste ator. */
export function podeConfigurar(actor) {
	if (!actor) return false;
	if (game.user?.isGM) return true;
	if (!cfg("permitirJogadores", true)) return false;
	return Boolean(actor.isOwner);
}

/** Verifica se o usuário atual pode trocar o token deste ator. */
export function podeTrocar(actor) {
	if (!actor) return false;
	return Boolean(game.user?.isGM || actor.isOwner);
}

/** Estrutura vazia/padrão da configuração gravada na flag do ator. */
export function configVazia() {
	return {
		version: 1,
		basePresetId: null,
		activePresetId: null,
		activeTriggerId: null,
		originalBackup: null,
		escalaGerenciada: null,
		presets: []
	};
}

/** Cria um preset novo com valores padrão seguros. */
export function criarPresetVazio(parcial = {}) {
	const escRaw = parcial.escala;
	const escNum = (escRaw === null || escRaw === undefined || escRaw === "")
		? null
		: (Number.isFinite(Number(escRaw)) && Number(escRaw) > 0 ? Number(escRaw) : null);
	return {
		id: parcial.id || gerarId("preset"),
		nome: String(parcial.nome ?? "Nova Forma").trim() || "Nova Forma",
		tokenSrc: String(parcial.tokenSrc ?? ""),
		avatarSrc: String(parcial.avatarSrc ?? ""),
		aplicarAvatar: Boolean(parcial.aplicarAvatar),
		aplicarEscala: Boolean(parcial.aplicarEscala),
		escala: escNum,
		largura: Number.isFinite(Number(parcial.largura)) && Number(parcial.largura) > 0 ? Number(parcial.largura) : null,
		altura: Number.isFinite(Number(parcial.altura)) && Number(parcial.altura) > 0 ? Number(parcial.altura) : null,
		ring: parcial.ring ? structuredClone(parcial.ring) : null,
		tokenizer2Stack: parcial.tokenizer2Stack ? structuredClone(parcial.tokenizer2Stack) : null,
		tokenizer2AvatarStack: parcial.tokenizer2AvatarStack ? structuredClone(parcial.tokenizer2AvatarStack) : null,
		padrao: Boolean(parcial.padrao),
		modoTrigger: parcial.modoTrigger === "any" ? "any" : "all",
		prioridade: Number.isFinite(Number(parcial.prioridade)) ? Number(parcial.prioridade) : 0,
		triggers: Array.isArray(parcial.triggers)
			? parcial.triggers.map(criarTriggerVazio)
			: []
	};
}

/** Cria uma condição de trigger normalizada (efeito, item ou vida). */
export function criarTriggerVazio(parcial = {}) {
	const tipo = ["efeito", "item", "vida"].includes(parcial.tipo) ? parcial.tipo : "efeito";
	const operadoresValidos = ["lte", "lt", "gte", "gt", "eq"];
	const operador = operadoresValidos.includes(parcial.operador) ? parcial.operador : "lte";
	const unidade = parcial.unidade === "abs" ? "abs" : "pct";
	const valorNum = Number(parcial.valor);
	const valor = Number.isFinite(valorNum) ? valorNum : 50;

	return {
		id: parcial.id || gerarId("trg"),
		tipo,
		alvo: String(parcial.alvo ?? "").trim(),
		negar: Boolean(parcial.negar),
		operador,
		valor,
		unidade
	};
}

/** Sanitiza e clona a configuração de um ator. */
export function lerConfig(actor) {
	const bruto = actor?.getFlag?.(MOD, FLAG_CONFIG);
	if (!bruto || typeof bruto !== "object") return configVazia();
	const presets = Array.isArray(bruto.presets) ? bruto.presets.map(criarPresetVazio) : [];
	return {
		version: 1,
		basePresetId: bruto.basePresetId ?? null,
		activePresetId: bruto.activePresetId ?? null,
		activeTriggerId: bruto.activeTriggerId ?? null,
		originalBackup: bruto.originalBackup ? structuredClone(bruto.originalBackup) : null,
		escalaGerenciada: bruto.escalaGerenciada ? structuredClone(bruto.escalaGerenciada) : null,
		presets
	};
}

/** Grava a configuração completa na flag do ator. */
export async function salvarConfig(actor, config) {
	const limpa = {
		version: 1,
		basePresetId: config.basePresetId ?? null,
		activePresetId: config.activePresetId ?? null,
		activeTriggerId: config.activeTriggerId ?? null,
		originalBackup: config.originalBackup ? structuredClone(config.originalBackup) : null,
		escalaGerenciada: config.escalaGerenciada ? structuredClone(config.escalaGerenciada) : null,
		presets: (config.presets ?? []).map(criarPresetVazio)
	};
	await actor.setFlag(MOD, FLAG_CONFIG, limpa);
	return limpa;
}

/** Registra configurações do módulo no Foundry. */
export function registrarSettings() {
	game.settings.register(MOD, "mostrarNoCabecalho", {
		name: "TDT20.Config.CabecalhoNome",
		hint: "TDT20.Config.CabecalhoDica",
		scope: "client",
		config: true,
		type: Boolean,
		default: true
	});
	game.settings.register(MOD, "mostrarNoTokenHud", {
		name: "TDT20.Config.HudNome",
		hint: "TDT20.Config.HudDica",
		scope: "client",
		config: true,
		type: Boolean,
		default: true
	});
	game.settings.register(MOD, "mostrarNoT20AcoesHud", {
		name: "TDT20.Config.AcoesHudNome",
		hint: "TDT20.Config.AcoesHudDica",
		scope: "client",
		config: true,
		type: Boolean,
		default: true
	});
	game.settings.register(MOD, "notificarTroca", {
		name: "TDT20.Config.NotificarNome",
		hint: "TDT20.Config.NotificarDica",
		scope: "client",
		config: true,
		type: Boolean,
		default: false
	});
	game.settings.register(MOD, "permitirJogadores", {
		name: "TDT20.Config.JogadoresNome",
		hint: "TDT20.Config.JogadoresDica",
		scope: "world",
		config: true,
		type: Boolean,
		default: true
	});
}
