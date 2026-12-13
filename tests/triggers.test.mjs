import test from "node:test";
import assert from "node:assert/strict";

import { normalizar, criarPresetVazio, criarTriggerVazio } from "../scripts/config.mjs";
import {
	itemEstaEquipado,
	coletarEstadoAtor,
	condicaoSatisfeita,
	avaliarTriggers,
	montarPatchesPreset,
	montarPatchesOriginal
} from "../scripts/triggers.mjs";
import {
	extrairRingDePatch,
	extrairEscalaDePatch,
	limparCaminhoImagem
} from "../scripts/tokenizer-bridge.mjs";

function criarAtorMock({ efeitos = [], items = [], statuses = [] } = {}) {
	return {
		id: "actor1",
		name: "Ramon",
		effects: efeitos,
		appliedEffects: efeitos.filter((e) => !e.disabled && !e.isSuppressed),
		statuses: new Set(statuses),
		items
	};
}

test("normalizar ignora acentos, caixa e espaços repetidos", () => {
	assert.equal(normalizar("  Máscara   de  Madeira "), "mascara de madeira");
	assert.equal(normalizar("FÚRIA"), "furia");
});

test("itemEstaEquipado reconhece armas numéricas, equipamentos booleanos e equipado2", () => {
	assert.equal(itemEstaEquipado({ type: "arma", system: { equipado: 0 } }), false);
	assert.equal(itemEstaEquipado({ type: "arma", system: { equipado: 1 } }), true);
	assert.equal(itemEstaEquipado({ type: "arma", system: { equipado: 2 } }), true);
	assert.equal(itemEstaEquipado({ type: "equipamento", system: { equipado: true } }), true);
	assert.equal(itemEstaEquipado({ type: "equipamento", system: { equipado: false } }), false);
	assert.equal(itemEstaEquipado({ type: "equipamento", system: { equipado2: { slot: 1 } } }), true);
	assert.equal(itemEstaEquipado({ type: "equipamento", system: { equipado2: { slot: 0 } } }), false);
});

test("matriz 2x2 (Máscara equipada x Olhos de Energia ativo) alterna e reverte corretamente", () => {
	const p1 = criarPresetVazio({
		id: "p1", nome: "Máscara + Energia", tokenSrc: "t1.webp", prioridade: 20, modoTrigger: "all",
		triggers: [
			criarTriggerVazio({ tipo: "item", alvo: "Máscara de Madeira", negar: false }),
			criarTriggerVazio({ tipo: "efeito", alvo: "Olhos de Energia", negar: false })
		]
	});
	const p2 = criarPresetVazio({
		id: "p2", nome: "Máscara Normal", tokenSrc: "t2.webp", prioridade: 10, modoTrigger: "all",
		triggers: [
			criarTriggerVazio({ tipo: "item", alvo: "Máscara de Madeira", negar: false })
		]
	});
	const p3 = criarPresetVazio({
		id: "p3", nome: "Sem Máscara + Energia", tokenSrc: "t3.webp", prioridade: 10, modoTrigger: "all",
		triggers: [
			criarTriggerVazio({ tipo: "efeito", alvo: "Olhos de Energia", negar: false })
		]
	});
	const p4 = criarPresetVazio({
		id: "p4", nome: "Sem Máscara Normal", tokenSrc: "t4.webp", padrao: true
	});

	const config = {
		version: 1,
		basePresetId: "p4",
		activePresetId: "p4",
		activeTriggerId: null,
		originalBackup: { tokenSrc: "orig.webp", avatarSrc: "orig_av.webp", escala: 1, largura: 1, altura: 1 },
		presets: [p1, p2, p3, p4]
	};

	// 1) Nada ativo e sem trigger prévio -> null (não mexe na seleção manual)
	let estado = coletarEstadoAtor(criarAtorMock({
		items: [{ name: "Máscara de Madeira", type: "equipamento", system: { equipado: false } }]
	}));
	assert.equal(avaliarTriggers(config, estado), null);

	// 2) Equipa Máscara -> p2
	estado = coletarEstadoAtor(criarAtorMock({
		items: [{ name: "Máscara de Madeira", type: "equipamento", system: { equipado: true } }]
	}));
	let res = avaliarTriggers(config, estado);
	assert.equal(res.acao, "trigger");
	assert.equal(res.preset.id, "p2");
	config.activePresetId = "p2";
	config.activeTriggerId = "p2";

	// 3) Ativa Olhos de Energia junto com Máscara -> p1 (prioridade 20 vence p2 e p3)
	estado = coletarEstadoAtor(criarAtorMock({
		items: [{ name: "Máscara de Madeira", type: "equipamento", system: { equipado: true } }],
		efeitos: [{ name: "Olhos de Energia", disabled: false }]
	}));
	res = avaliarTriggers(config, estado);
	assert.equal(res.acao, "trigger");
	assert.equal(res.preset.id, "p1");
	config.activePresetId = "p1";
	config.activeTriggerId = "p1";

	// 4) Desequipa Máscara mantendo Energia ativa -> cai direto para p3
	estado = coletarEstadoAtor(criarAtorMock({
		items: [{ name: "Máscara de Madeira", type: "equipamento", system: { equipado: false } }],
		efeitos: [{ name: "Olhos de Energia", disabled: false }]
	}));
	res = avaliarTriggers(config, estado);
	assert.equal(res.acao, "trigger");
	assert.equal(res.preset.id, "p3");
	config.activePresetId = "p3";
	config.activeTriggerId = "p3";

	// 5) Desativa efeito Olhos de Energia -> reverte automaticamente para base p4!
	estado = coletarEstadoAtor(criarAtorMock({
		items: [{ name: "Máscara de Madeira", type: "equipamento", system: { equipado: false } }],
		efeitos: [{ name: "Olhos de Energia", disabled: true }]
	}));
	res = avaliarTriggers(config, estado);
	assert.equal(res.acao, "reverter-base");
	assert.equal(res.preset.id, "p4");
});

test("modoTrigger 'any' (OU) e negação (negar: true) funcionam corretamente", () => {
	const p = criarPresetVazio({
		id: "p_ou", nome: "Combate", tokenSrc: "comb.webp", modoTrigger: "any",
		triggers: [
			criarTriggerVazio({ tipo: "efeito", alvo: "Fúria", negar: false }),
			criarTriggerVazio({ tipo: "item", alvo: "Espada de Obsidiana", negar: false })
		]
	});
	const estado1 = coletarEstadoAtor(criarAtorMock({
		items: [{ name: "Espada de Obsidiana", type: "arma", system: { equipado: 1 } }]
	}));
	const res1 = avaliarTriggers({ presets: [p], activeTriggerId: null }, estado1);
	assert.equal(res1.preset.id, "p_ou");

	const condNeg = criarTriggerVazio({ tipo: "item", alvo: "Escudo", negar: true });
	assert.equal(condicaoSatisfeita(condNeg, estado1), true);
});

test("montarPatchesPreset aplica retrato, escala, tamanho e ring do Tokenizer 2 e restaura original", () => {
	const backup = { tokenSrc: "orig.webp", avatarSrc: "orig_av.webp", escala: 1, largura: 1, altura: 1 };
	const preset = criarPresetVazio({
		nome: "Forma Selvagem",
		tokenSrc: "urso.webp",
		avatarSrc: "urso_av.webp",
		aplicarAvatar: true,
		aplicarEscala: true,
		escala: 1.5,
		largura: 2,
		altura: 2,
		ring: { enabled: true, colors: { ring: "#b02b2e" }, subject: { texture: "urso_subj.webp", scale: 1.2 } }
	});

	const { tokenData, actorData } = montarPatchesPreset(preset, backup);
	assert.equal(tokenData["texture.src"], "urso.webp");
	assert.equal(tokenData["texture.scaleX"], 1.5);
	assert.equal(tokenData.width, 2);
	assert.equal(tokenData.height, 2);
	assert.equal(tokenData["ring.enabled"], true);
	assert.equal(tokenData["ring.colors.ring"], "#b02b2e");
	assert.equal(actorData.img, "urso_av.webp");
	assert.equal(actorData["prototypeToken.texture.src"], "urso.webp");

	const orig = montarPatchesOriginal(backup);
	assert.equal(orig.tokenData["texture.src"], "orig.webp");
	assert.equal(orig.actorData.img, "orig_av.webp");
});

test("helpers de Tokenizer 2/1 extraem ring, escala e limpam cache-bust", () => {
	assert.equal(limparCaminhoImagem("worlds/x/tok.webp?1700000"), "worlds/x/tok.webp");
	assert.equal(extrairEscalaDePatch({ "prototypeToken.texture.scaleX": 1.3 }), 1.3);
	const ring = extrairRingDePatch({ prototypeToken: { ring: { enabled: true, colors: { ring: "#ff0000" } } } });
	assert.equal(ring.enabled, true);
	assert.equal(ring.colors.ring, "#ff0000");
});
