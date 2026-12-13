/**
 * Ponto de entrada do módulo Tokens Dinâmicos (T20).
 * Conecta settings, UI, ponte Tokenizer 1/2, listeners de triggers e API pública.
 */
import { MOD, registrarSettings, lerConfig } from "./config.mjs";
import {
	esteClienteDeveProcessar, reavaliarTriggersAtor,
	aplicarPresetNoAtor, restaurarOriginalNoAtor, resolverAtorAlvo
} from "./triggers.mjs";
import { detectarTokenizers, registrarHooksTokenizer } from "./tokenizer-bridge.mjs";
import { registrarUI, abrirGerenciador, abrirMenuRapido, fecharMenuRapido } from "./ui.mjs";

/** Agenda reavaliação com leve debounce por ator (evita múltiplas trocas num mesmo batch). */
const timersPorAtor = new Map();
function agendarReavaliacao(actor, userId) {
	const alvo = resolverAtorAlvo(actor);
	if (!alvo || !esteClienteDeveProcessar(alvo, userId)) return;
	const config = lerConfig(alvo);
	if (!config.presets.some((p) => p.triggers?.length)) return;

	const id = alvo.uuid ?? alvo.id;
	if (timersPorAtor.has(id)) clearTimeout(timersPorAtor.get(id));
	timersPorAtor.set(id, setTimeout(async () => {
		timersPorAtor.delete(id);
		try {
			await reavaliarTriggersAtor(alvo);
		} catch (err) {
			console.error(`${MOD} | Erro ao reavaliar triggers de ${alvo.name}:`, err);
		}
	}, 60));
}

/** Resolve o ator dono de um ActiveEffect (seja direto no ator ou embutido em um Item). */
function atorDoEfeito(effect) {
	const parent = effect?.parent;
	if (!parent) return null;
	if (parent.documentName === "Actor") return parent;
	if (parent.documentName === "Item" && parent.parent?.documentName === "Actor") return parent.parent;
	return null;
}

Hooks.once("init", () => {
	registrarSettings();
});

Hooks.once("ready", () => {
	registrarUI();
	registrarHooksTokenizer();

	// Triggers de Efeito Ativo (criado, ligado/desligado, renomeado ou removido)
	Hooks.on("createActiveEffect", (effect, _options, userId) => {
		agendarReavaliacao(atorDoEfeito(effect), userId);
	});
	Hooks.on("updateActiveEffect", (effect, changes, _options, userId) => {
		if ("disabled" in changes || "name" in changes || "statuses" in changes || "transfer" in changes) {
			agendarReavaliacao(atorDoEfeito(effect), userId);
		}
	});
	Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
		agendarReavaliacao(atorDoEfeito(effect), userId);
	});

	// Triggers de Item Equipado / Desequipado (e criação/exclusão de item já equipado)
	Hooks.on("updateItem", (item, changes, _options, userId) => {
		const actor = item?.parent;
		if (actor?.documentName !== "Actor") return;
		const mexeuEquipado = "equipado" in (changes?.system ?? {})
			|| "equipado2" in (changes?.system ?? {})
			|| "name" in changes;
		if (mexeuEquipado) {
			agendarReavaliacao(actor, userId);
		}
	});
	Hooks.on("createItem", (item, _options, userId) => {
		const actor = item?.parent;
		if (actor?.documentName === "Actor") agendarReavaliacao(actor, userId);
	});
	Hooks.on("deleteItem", (item, _options, userId) => {
		const actor = item?.parent;
		if (actor?.documentName === "Actor") agendarReavaliacao(actor, userId);
	});

	// Triggers de Vida (PV atual ou máximo alterado — funciona para PJs e Bosses vinculados ou não-vinculados)
	Hooks.on("updateActor", (actor, changes, _options, userId) => {
		const mudouPv = changes?.system?.attributes?.pv !== undefined
			|| changes?.system?.resources?.pv !== undefined
			|| changes?.system?.pv !== undefined;
		if (mudouPv) {
			agendarReavaliacao(actor, userId);
		}
	});

	// API pública para macros e integração com outros módulos
	const api = {
		abrirGerenciador,
		abrirMenuRapido,
		fecharMenuRapido,
		obterConfig: lerConfig,
		detectarTokenizers,
		reavaliarTriggers: reavaliarTriggersAtor,
		restaurarOriginal: restaurarOriginalNoAtor,
		aplicarPreset: async (actor, idOuNome, opts = {}) => {
			const alvo = resolverAtorAlvo(actor);
			if (!alvo) return false;
			const config = lerConfig(alvo);
			const q = String(idOuNome ?? "").trim().toLowerCase();
			const preset = config.presets.find((p) => p.id === idOuNome || p.nome.trim().toLowerCase() === q);
			if (!preset) return false;
			return aplicarPresetNoAtor(alvo, preset, opts);
		}
	};

	const mod = game.modules.get(MOD);
	if (mod) mod.api = api;
	globalThis.TokensDinamicosT20 = api;

	console.log(`${MOD} | Pronto.`);
});
