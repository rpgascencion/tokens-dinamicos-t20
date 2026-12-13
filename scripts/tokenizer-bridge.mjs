/**
 * Ponte de integração com o Tokenizer 2 (`tokenizer-2`) e o Tokenizer clássico (`vtta-tokenizer`).
 * Ambos são 100% opcionais: se não estiverem ativos, o módulo opera normalmente com o FilePicker nativo.
 */
import { MOD } from "./config.mjs";

/** Cache em memória do último salvamento do Tokenizer 2 por ator (para captura rápida). */
const ultimoSaveT2 = new Map();

/** Detecta quais versões do Tokenizer estão instaladas e ativas no mundo. */
export function detectarTokenizers() {
	const modT2 = game.modules?.get("tokenizer-2");
	const t2 = modT2?.active ? (modT2.api ?? globalThis.Tokenizer2 ?? null) : null;

	const modT1 = game.modules?.get("vtta-tokenizer");
	const t1 = modT1?.active ? (modT1.api ?? globalThis.Tokenizer ?? null) : null;

	return {
		t2,
		t1,
		temT2: Boolean(t2?.openEditorStandalone),
		temT1: Boolean(t1?.launch),
		disponivel: Boolean(t2?.openEditorStandalone || t1?.launch)
	};
}

/** Escuta o hook `tokenizer-2.postSave` (quando disponível) para facilitar captura de variantes. */
export function registrarHooksTokenizer() {
	Hooks.on("tokenizer-2.postSave", (payload) => {
		const actorId = payload?.actor?.id;
		if (!actorId) return;
		ultimoSaveT2.set(actorId, {
			path: payload.path ?? null,
			layers: payload.layers ?? null,
			timestamp: Date.now()
		});
	});
}

/** Extrai o objeto de Dynamic Ring de um patch plano (`prototypeToken.ring.*`) retornado pelo Tokenizer 2. */
export function extrairRingDePatch(protoPatch) {
	if (!protoPatch || typeof protoPatch !== "object") return null;
	const expandido = globalThis.foundry?.utils?.expandObject
		? foundry.utils.expandObject(protoPatch)
		: protoPatch;
	const ring = expandido?.prototypeToken?.ring ?? expandido?.ring ?? null;
	if (!ring || typeof ring !== "object") return null;
	return structuredClone(ring);
}

/** Extrai escala de um patch plano (`prototypeToken.texture.scaleX`) retornado pelo Tokenizer 2. */
export function extrairEscalaDePatch(protoPatch) {
	if (!protoPatch || typeof protoPatch !== "object") return null;
	const sx = protoPatch["prototypeToken.texture.scaleX"]
		?? protoPatch?.prototypeToken?.texture?.scaleX
		?? protoPatch?.texture?.scaleX;
	const n = Number(sx);
	return Number.isFinite(n) && n > 0 ? n : null;
}

/** Limpa query string de cache-bust (`?12345`) de caminhos de imagem. */
export function limparCaminhoImagem(caminho) {
	return typeof caminho === "string" ? caminho.split("?")[0].trim() : "";
}

/** Gera um nome seguro para arquivo a partir do nome do ator e do preset. */
function slugNome(actor, preset) {
	const base = `${actor?.name || "token"}-${preset?.nome || "forma"}`
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-zA-Z0-9_-]+/g, "_")
		.replace(/^_+|_+$/g, "");
	return base || "token_preset";
}

/** Captura eventuais camadas salvas pelo Tokenizer 2 diretamente nas flags do ator. */
export function lerCamadasTokenizer2DoAtor(actor) {
	if (!actor) return { layerStack: null, avatarLayerStack: null };
	const flagsT2 = actor.flags?.["tokenizer-2"];
	const recente = ultimoSaveT2.get(actor.id);
	return {
		layerStack: flagsT2?.layerStack ? structuredClone(flagsT2.layerStack)
			: (recente?.layers ? structuredClone(recente.layers) : null),
		avatarLayerStack: flagsT2?.avatarLayerStack ? structuredClone(flagsT2.avatarLayerStack) : null
	};
}

/**
 * Abre o editor standalone do Tokenizer 2 (`Tokenizer2.openEditorStandalone`) para criar ou
 * editar um preset sem sobrescrever o ator diretamente.
 * Preserva `layerStack`, `avatarLayerStack`, `ring` dinâmico e `oversizedScale`.
 */
export async function editarComTokenizer2(actor, preset) {
	const { t2, temT2 } = detectarTokenizers();
	if (!temT2) {
		ui.notifications?.warn("Tokenizer 2 não está ativo neste mundo.");
		return null;
	}

	if (!game.user?.can?.("FILES_UPLOAD")) {
		const precisaAprovacao = typeof t2.saveNeedsApproval === "function" ? t2.saveNeedsApproval() : true;
		if (precisaAprovacao) {
			ui.notifications?.warn(
				"Seu usuário não tem permissão para enviar arquivos diretamente. Peça ao Mestre para liberar ou enviar o token via Tokenizer 2."
			);
			return null;
		}
	}

	const options = {
		name: slugNome(actor, preset),
		type: actor?.type || "character",
		sourceImage: preset.avatarSrc || preset.tokenSrc || actor?.img || "icons/svg/mystery-man.svg",
		disposition: actor?.prototypeToken?.disposition ?? globalThis.CONST?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1,
		hasPlayerOwner: Boolean(actor?.hasPlayerOwner ?? actor?.type === "character")
	};

	if (preset.tokenizer2Stack) {
		options.layerStack = structuredClone(preset.tokenizer2Stack);
	}
	if (preset.tokenizer2AvatarStack) {
		options.avatarLayerStack = structuredClone(preset.tokenizer2AvatarStack);
	}
	if (preset.ring?.enabled) {
		options.isDynamicRingMode = true;
	}
	if (preset.aplicarEscala && Number(preset.escala) > 1) {
		options.oversizedScale = Number(preset.escala);
	}

	let res;
	try {
		res = await t2.openEditorStandalone(options);
	} catch (err) {
		console.error(`${MOD} | Erro ao abrir Tokenizer 2 standalone:`, err);
		ui.notifications?.error("Não foi possível abrir o Tokenizer 2 para este preset.");
		return null;
	}

	if (!res) return null;

	const tokenSrc = limparCaminhoImagem(
		res.tokenPath ?? res.prototypeToken?.["prototypeToken.texture.src"] ?? ""
	);
	const avatarSrc = limparCaminhoImagem(
		res.avatarPath ?? res.avatarUpdate?.img ?? ""
	);
	const ring = extrairRingDePatch(res.prototypeToken);
	const escala = extrairEscalaDePatch(res.prototypeToken);

	return {
		...(tokenSrc ? { tokenSrc } : {}),
		...(avatarSrc ? { avatarSrc, aplicarAvatar: true } : {}),
		...(ring ? { ring } : {}),
		...(escala && escala !== 1 ? { escala, aplicarEscala: true } : {}),
		...(res.layerStack ? { tokenizer2Stack: res.layerStack } : {}),
		...(res.avatarLayerStack ? { tokenizer2AvatarStack: res.avatarLayerStack } : {})
	};
}

/**
 * Abre o Tokenizer clássico (`vtta-tokenizer`, `Tokenizer.launch`) passando um callback próprio
 * que grava o arquivo salvo diretamente no preset sem alterar o token atual do ator.
 */
export async function editarComTokenizer1(actor, preset) {
	const { t1, temT1 } = detectarTokenizers();
	if (!temT1) {
		ui.notifications?.warn("Tokenizer (vtta-tokenizer) não está ativo neste mundo.");
		return null;
	}

	if (!game.user?.can?.("FILES_UPLOAD")) {
		const desabilitado = (() => {
			try { return game.settings.get("vtta-tokenizer", "disable-player"); } catch { return true; }
		})();
		if (desabilitado) {
			ui.notifications?.warn("Seu usuário não tem permissão de envio de arquivos para usar o Tokenizer.");
			return null;
		}
	}

	const options = {
		actor,
		name: slugNome(actor, preset),
		type: actor?.type === "character" ? "pc" : "npc",
		disposition: actor?.prototypeToken?.disposition ?? globalThis.CONST?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1,
		avatarFilename: preset.avatarSrc || actor?.img || "icons/svg/mystery-man.svg",
		tokenFilename: preset.tokenSrc || actor?.prototypeToken?.texture?.src || "icons/svg/mystery-man.svg",
		isWildCard: false
	};

	return new Promise((resolve) => {
		let resolvido = false;
		const concluir = (valor) => {
			if (resolvido) return;
			resolvido = true;
			resolve(valor);
		};

		try {
			t1.launch(options, (res) => {
				if (!res) return concluir(null);
				const tokenSrc = limparCaminhoImagem(res.tokenFilename);
				const avatarSrc = limparCaminhoImagem(res.avatarFilename);
				concluir({
					...(tokenSrc ? { tokenSrc } : {}),
					...(avatarSrc ? { avatarSrc } : {})
				});
			});
		} catch (err) {
			console.error(`${MOD} | Erro ao abrir Tokenizer clássico:`, err);
			ui.notifications?.error("Não foi possível abrir o Tokenizer para este preset.");
			concluir(null);
		}
	});
}

/** Abre o seletor de arquivos nativo do Foundry (compatível com v12, v13 e v14). */
export function abrirFilePicker(valorAtual, aoEscolher) {
	const FP = globalThis.foundry?.applications?.apps?.FilePicker?.implementation
		?? globalThis.FilePicker;
	if (!FP) {
		ui.notifications?.warn("FilePicker indisponível neste cliente.");
		return null;
	}
	const picker = new FP({
		type: "imagevideo",
		current: valorAtual || "",
		callback: (path) => aoEscolher?.(path)
	});
	picker.render(true);
	return picker;
}
