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

test("montarPatchesPreset aplica retrato, dimensões da grade, escala e ring, e preserva alterações externas", () => {
	const estadoInicial = { width: 1, height: 1, scaleX: 1.3, scaleY: 1.3 };

	// 1) Preset SEM aplicarEscala NUNCA mexe em width/height/scale já alterados no token!
	const presetSemEscala = criarPresetVazio({ nome: "Normal", tokenSrc: "normal.webp", aplicarEscala: false });
	const res0 = montarPatchesPreset(presetSemEscala, { escalaGerenciada: null, estadoAtualToken: estadoInicial });
	assert.equal(res0.tokenData["texture.src"], "normal.webp");
	assert.equal(res0.tokenData.width, undefined);
	assert.equal(res0.tokenData.height, undefined);
	assert.equal(res0.tokenData["texture.scaleX"], undefined);
	assert.equal(res0.proximaEscalaGerenciada, null);

	// 2) Preset COM aplicarEscala SEMPRE altera Dimensões (Espaços da Grade: width/height)
	const presetGrande = criarPresetVazio({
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
	const res1 = montarPatchesPreset(presetGrande, { escalaGerenciada: null, estadoAtualToken: estadoInicial });
	assert.equal(res1.tokenData["texture.src"], "urso.webp");
	assert.equal(res1.tokenData.width, 2);
	assert.equal(res1.tokenData.height, 2);
	assert.equal(res1.tokenData["texture.scaleX"], 1.5);
	assert.equal(res1.tokenData["ring.enabled"], true);
	assert.equal(res1.actorData.img, "urso_av.webp");
	assert.deepEqual(res1.proximaEscalaGerenciada.antes, estadoInicial);

	// 3) Ao voltar para preset sem aplicarEscala SEM alteração externa, restaura dimensões anteriores (1x1, 1.3)
	const resVolta = montarPatchesPreset(presetSemEscala, {
		escalaGerenciada: res1.proximaEscalaGerenciada,
		estadoAtualToken: { width: 2, height: 2, scaleX: 1.5, scaleY: 1.5 }
	});
	assert.equal(resVolta.tokenData.width, 1);
	assert.equal(resVolta.tokenData.height, 1);
	assert.equal(resVolta.tokenData["texture.scaleX"], 1.3);

	// 4) Se o usuário/Mestre alterou o tamanho manualmente no meio tempo (ex: 3x3), NÃO sobrescreve!
	const resPreservado = montarPatchesPreset(presetSemEscala, {
		escalaGerenciada: res1.proximaEscalaGerenciada,
		estadoAtualToken: { width: 3, height: 3, scaleX: 1.5, scaleY: 1.5 }
	});
	assert.equal(resPreservado.tokenData.width, undefined);
	assert.equal(resPreservado.tokenData.height, undefined);
	assert.equal(resPreservado.tokenData["texture.scaleX"], undefined);

	// 5) Preset legado com aplicarEscala=true e só escala=2 (sem largura/altura) ainda atualiza width/height da grade!
	const presetLegado = criarPresetVazio({ nome: "Gigante", tokenSrc: "gig.webp", aplicarEscala: true, escala: 2 });
	const resLeg = montarPatchesPreset(presetLegado, { escalaGerenciada: null, estadoAtualToken: estadoInicial });
	assert.equal(resLeg.tokenData.width, 2);
	assert.equal(resLeg.tokenData.height, 2);
	assert.equal(resLeg.tokenData["texture.scaleX"], undefined); // não dobra o tamanho visual em cima do 2x2

	const backup = { tokenSrc: "orig.webp", avatarSrc: "orig_av.webp", escala: 1, largura: 1, altura: 1 };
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

test("triggers de Vida (PV) em % e PV fixos alternam fases de boss e revertem ao curar", () => {
	const bossComPv = (value, max = 200) => ({
		id: "boss1",
		name: "Dragão Ancião",
		system: { attributes: { pv: { value, max } } },
		effects: [],
		appliedEffects: [],
		statuses: new Set(),
		items: []
	});

	const pFase3 = criarPresetVazio({
		id: "f3", nome: "Fase Final (≤ 50 PV)", tokenSrc: "f3.webp", prioridade: 30,
		triggers: [criarTriggerVazio({ tipo: "vida", operador: "lte", valor: 50, unidade: "abs" })]
	});
	const pFase2 = criarPresetVazio({
		id: "f2", nome: "Fase 2 (≤ 50%)", tokenSrc: "f2.webp", prioridade: 20,
		triggers: [criarTriggerVazio({ tipo: "vida", operador: "lte", valor: 50, unidade: "pct" })]
	});
	const pNormal = criarPresetVazio({ id: "f1", nome: "Normal", tokenSrc: "f1.webp", padrao: true });

	const config = {
		version: 1,
		basePresetId: "f1",
		activePresetId: "f1",
		activeTriggerId: null,
		presets: [pFase3, pFase2, pNormal]
	};

	// 180/200 (90%) -> nenhum trigger
	assert.equal(avaliarTriggers(config, coletarEstadoAtor(bossComPv(180, 200))), null);

	// 100/200 (exatamente 50%) -> Fase 2!
	let res = avaliarTriggers(config, coletarEstadoAtor(bossComPv(100, 200)));
	assert.equal(res.acao, "trigger");
	assert.equal(res.preset.id, "f2");
	config.activePresetId = "f2";
	config.activeTriggerId = "f2";

	// 50/200 (50 PV fixos, 25%) -> Fase Final (prioridade 30 vence Fase 2)!
	res = avaliarTriggers(config, coletarEstadoAtor(bossComPv(50, 200)));
	assert.equal(res.acao, "trigger");
	assert.equal(res.preset.id, "f3");
	config.activePresetId = "f3";
	config.activeTriggerId = "f3";

	// Boss curado de volta para 140/200 (70%) -> reverte automaticamente para Fase 1 (base)!
	res = avaliarTriggers(config, coletarEstadoAtor(bossComPv(140, 200)));
	assert.equal(res.acao, "reverter-base");
	assert.equal(res.preset.id, "f1");
});
