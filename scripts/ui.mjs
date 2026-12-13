/**
 * Interface do usuário do Tokens Dinâmicos (T20):
 *  - Botão "Tokens" no cabeçalho da ficha (AppV1 + AppV2, compatível com Ficha Hayd e fichas padrão T20)
 *  - Atalho no Token HUD (botão direito no token no mapa)
 *  - Popover flutuante de troca em 1 clique
 *  - Janela de configuração de Presets, Triggers (Efeito Ativo e Item Equipado) e integração Tokenizer 1/2
 */
import {
	MOD, cfg, normalizar, podeConfigurar, podeTrocar, lerConfig, salvarConfig,
	criarPresetVazio, criarTriggerVazio
} from "./config.mjs";
import {
	itemEstaEquipado, triggerEhValido, coletarEstadoAtor, condicaoSatisfeita, avaliarTriggers,
	capturarSnapshotAtor, aplicarPresetNoAtor, restaurarOriginalNoAtor,
	reavaliarTriggersAtor, resolverAtorAlvo
} from "./triggers.mjs";
import {
	detectarTokenizers, editarComTokenizer2, editarComTokenizer1,
	lerCamadasTokenizer2DoAtor, abrirFilePicker
} from "./tokenizer-bridge.mjs";

const esc = (s) => String(s ?? "")
	.replace(/&/g, "&amp;")
	.replace(/</g, "&lt;")
	.replace(/>/g, "&gt;")
	.replace(/"/g, "&quot;");

let popoverAtual = null;
const janelasAbertas = new Map();

/** Fecha o popover rápido se houver algum aberto. */
export function fecharMenuRapido() {
	if (!popoverAtual) return;
	popoverAtual.cleanup?.();
	popoverAtual.el?.remove();
	popoverAtual = null;
}

const OPERADORES_VIDA = { lte: "≤", lt: "<", gte: "≥", gt: ">", eq: "=" };

function formatarResumoTrigger(t) {
	if (t.tipo === "vida") {
		const op = OPERADORES_VIDA[t.operador] ?? "≤";
		const un = t.unidade === "abs" ? " PV" : "%";
		return `Vida ${op} ${t.valor}${un}`;
	}
	return `${t.negar ? "NÃO " : ""}${t.tipo === "item" ? "Item" : "Efeito"}: ${t.alvo}`;
}

let seletorAtual = null;
function fecharSeletorTrigger() {
	if (!seletorAtual) return;
	seletorAtual.cleanup?.();
	seletorAtual.el?.remove();
	seletorAtual = null;
}

/** Coleta opções agrupadas com ícones e status real para o seletor visual de triggers. */
function coletarGruposSeletor(actor, tipo, estado) {
	const grupos = [];
	if (tipo === "item") {
		const principais = [];
		const outros = [];
		const vistos = new Set();
		for (const item of actor?.items ?? []) {
			if (!item?.name) continue;
			const k = normalizar(item.name);
			if (!k || vistos.has(k)) continue;
			vistos.add(k);
			const equipado = itemEstaEquipado(item);
			const entry = {
				valor: item.name,
				titulo: item.name,
				sub: item.type === "arma" ? "Arma" : item.type === "equipamento" ? "Equipamento" : item.type,
				img: item.img || "icons/svg/item-bag.svg",
				ativo: equipado,
				badge: equipado ? "Equipado" : ""
			};
			if (["arma", "equipamento"].includes(item.type)) principais.push(entry);
			else if (["tesouro", "consumivel"].includes(item.type)) outros.push(entry);
		}
		principais.sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.titulo.localeCompare(b.titulo, "pt-BR"));
		outros.sort((a, b) => a.titulo.localeCompare(b.titulo, "pt-BR"));
		if (principais.length) grupos.push({ titulo: "Armas e Equipamentos", itens: principais });
		if (outros.length) grupos.push({ titulo: "Outros Itens", itens: outros });
		return grupos;
	}

	// Tipo "efeito": 1) Efeitos no ator, 2) Efeitos de poderes/magias/itens, 3) Condições do T20
	const efeitosAtor = [];
	const efeitosItens = [];
	const poderesSemEfeito = [];
	const condicoes = [];
	const vistosAtor = new Set();
	const vistosItens = new Set();

	for (const ef of actor?.effects ?? []) {
		const nome = ef?.name ?? ef?.label;
		if (!nome) continue;
		const k = normalizar(nome);
		if (!k || vistosAtor.has(k)) continue;
		vistosAtor.add(k);
		const ativo = !ef.disabled && !ef.isSuppressed;
		efeitosAtor.push({
			valor: nome,
			titulo: nome,
			sub: ativo ? "Ativo no ator" : "Desativado no ator",
			img: ef.img || ef.icon || "icons/svg/aura.svg",
			ativo,
			badge: ativo ? "Ativo" : "Off"
		});
	}

	for (const item of actor?.items ?? []) {
		if (!item?.name) continue;
		let achouEf = false;
		for (const ef of item.effects ?? []) {
			const nome = ef?.name ?? ef?.label;
			if (!nome) continue;
			achouEf = true;
			const k = normalizar(nome);
			if (!k || vistosAtor.has(k) || vistosItens.has(k)) continue;
			vistosItens.add(k);
			const ativo = estado.efeitosAtivos.has(k);
			efeitosItens.push({
				valor: nome,
				titulo: nome,
				sub: `de ${item.name}`,
				img: ef.img || ef.icon || item.img || "icons/svg/aura.svg",
				ativo,
				badge: ativo ? "Ativo" : ""
			});
		}
		if (!achouEf && ["poder", "magia"].includes(item.type)) {
			const k = normalizar(item.name);
			if (k && !vistosAtor.has(k) && !vistosItens.has(k)) {
				vistosItens.add(k);
				const ativo = estado.efeitosAtivos.has(k);
				poderesSemEfeito.push({
					valor: item.name,
					titulo: item.name,
					sub: item.type === "magia" ? "Magia do ator" : "Poder/Habilidade",
					img: item.img || "icons/svg/aura.svg",
					ativo,
					badge: ativo ? "Ativo" : ""
				});
			}
		}
	}

	const vistosCond = new Set();
	for (const st of CONFIG?.statusEffects ?? []) {
		if (!st?.id) continue;
		const loc = st.name ? (game.i18n?.localize?.(st.name) || st.name) : st.id;
		const k = normalizar(loc);
		if (!k || vistosCond.has(k)) continue;
		vistosCond.add(k);
		const ativo = estado.efeitosAtivos.has(k) || estado.efeitosAtivos.has(normalizar(st.id));
		condicoes.push({
			valor: loc,
			titulo: loc,
			sub: st.id !== loc ? `ID: ${st.id}` : "Condição",
			img: st.img || st.icon || "icons/svg/aura.svg",
			ativo,
			badge: ativo ? "Ativo" : ""
		});
	}

	efeitosAtor.sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.titulo.localeCompare(b.titulo, "pt-BR"));
	efeitosItens.sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.titulo.localeCompare(b.titulo, "pt-BR"));
	poderesSemEfeito.sort((a, b) => a.titulo.localeCompare(b.titulo, "pt-BR"));
	condicoes.sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.titulo.localeCompare(b.titulo, "pt-BR"));

	if (efeitosAtor.length) grupos.push({ titulo: "Efeitos no Ator", itens: efeitosAtor });
	if (efeitosItens.length) grupos.push({ titulo: "Efeitos de Poderes / Magias / Itens", itens: efeitosItens });
	if (poderesSemEfeito.length) grupos.push({ titulo: "Poderes e Magias da Ficha", itens: poderesSemEfeito });
	if (condicoes.length) grupos.push({ titulo: "Condições do Sistema (T20)", itens: condicoes });
	return grupos;
}

/** Abre o seletor visual pesquisável de Efeitos / Condições / Itens ancorado na linha do trigger. */
function abrirSeletorTrigger(actor, tipo, valorAtual, anchorEl, aoEscolher) {
	if (seletorAtual && seletorAtual.anchorEl === anchorEl) {
		fecharSeletorTrigger();
		return;
	}
	fecharSeletorTrigger();

	const estado = coletarEstadoAtor(actor);
	const grupos = coletarGruposSeletor(actor, tipo, estado);

	const pop = document.createElement("div");
	pop.className = "tdt20-picker-pop";
	pop.setAttribute("role", "dialog");

	pop.innerHTML = `
		<div class="tdt20-picker-search">
			<i class="fa-solid fa-magnifying-glass"></i>
			<input type="search" placeholder="${tipo === "item" ? "Buscar item equipado..." : "Buscar efeito, poder ou condição..."}" value="${esc(valorAtual || "")}" />
		</div>
		<div class="tdt20-picker-body"></div>`;

	const inp = pop.querySelector("input");
	const body = pop.querySelector(".tdt20-picker-body");

	const renderLista = (termo = "") => {
		const q = normalizar(termo);
		let html = "";
		let total = 0;
		let matchExato = false;

		for (const g of grupos) {
			const filtrados = q
				? g.itens.filter((it) => normalizar(it.titulo).includes(q) || normalizar(it.sub).includes(q))
				: g.itens;
			if (!filtrados.length) continue;
			total += filtrados.length;
			html += `<div class="tdt20-picker-group">${esc(g.titulo)}</div>`;
			for (const it of filtrados) {
				if (q && normalizar(it.valor) === q) matchExato = true;
				const sel = normalizar(it.valor) === normalizar(valorAtual);
				html += `
					<button type="button" class="tdt20-picker-item ${sel ? "sel" : ""}" data-pick-val="${esc(it.valor)}">
						<img src="${esc(it.img)}" alt="" />
						<div class="tdt20-picker-txt">
							<span class="tdt20-picker-nome">${esc(it.titulo)}</span>
							${it.sub ? `<span class="tdt20-picker-sub">${esc(it.sub)}</span>` : ""}
						</div>
						${it.badge ? `<span class="tdt20-picker-pill ${it.ativo ? "on" : "off"}">${esc(it.badge)}</span>` : ""}
					</button>`;
			}
		}

		if (termo.trim() && !matchExato) {
			html += `
				<button type="button" class="tdt20-picker-item custom" data-pick-val="${esc(termo.trim())}">
					<i class="fa-solid fa-plus tdt20-picker-custom-ico"></i>
					<div class="tdt20-picker-txt">
						<span class="tdt20-picker-nome">Usar nome personalizado: "${esc(termo.trim())}"</span>
						<span class="tdt20-picker-sub">Funciona mesmo se o efeito/item ainda não estiver na ficha</span>
					</div>
				</button>`;
		} else if (!total) {
			html = `<div class="tdt20-picker-vazio">Nenhum item encontrado. Digite o nome acima para usar um valor personalizado.</div>`;
		}

		body.innerHTML = html;
	};

	renderLista("");
	document.body.appendChild(pop);

	const rect = anchorEl?.getBoundingClientRect?.() ?? { left: 200, bottom: 200, top: 180 };
	const popRect = pop.getBoundingClientRect();
	let left = Math.min(rect.left, window.innerWidth - popRect.width - 12);
	left = Math.max(12, left);
	let top = rect.bottom + 4;
	if (top + popRect.height > window.innerHeight - 12) {
		top = Math.max(12, rect.top - popRect.height - 4);
	}
	pop.style.left = `${Math.round(left)}px`;
	pop.style.top = `${Math.round(top)}px`;

	inp.addEventListener("input", () => renderLista(inp.value));
	inp.addEventListener("keydown", (ev) => {
		if (ev.key === "Enter") {
			ev.preventDefault();
			const primeiro = body.querySelector("[data-pick-val]");
			const val = primeiro?.dataset.pickVal ?? inp.value.trim();
			if (val) {
				fecharSeletorTrigger();
				aoEscolher?.(val);
			}
		} else if (ev.key === "Escape") {
			ev.preventDefault();
			fecharSeletorTrigger();
		}
	});

	body.addEventListener("click", (ev) => {
		const itemBtn = ev.target.closest("[data-pick-val]");
		if (!itemBtn) return;
		const val = itemBtn.dataset.pickVal;
		fecharSeletorTrigger();
		aoEscolher?.(val);
	});

	const onOutside = (ev) => {
		if (pop.contains(ev.target) || anchorEl?.contains?.(ev.target)) return;
		fecharSeletorTrigger();
	};
	setTimeout(() => {
		document.addEventListener("pointerdown", onOutside, true);
		inp.focus();
		inp.select();
	}, 0);

	seletorAtual = {
		el: pop,
		anchorEl,
		cleanup: () => document.removeEventListener("pointerdown", onOutside, true)
	};
}

/**
 * Abre o popover flutuante de troca rápida de tokens ancorado próximo ao botão clicado.
 */
export function abrirMenuRapido(actor, anchorEl, { tokenDoc = null } = {}) {
	const alvo = resolverAtorAlvo(actor);
	if (!alvo || !podeTrocar(alvo)) return;

	// Se clicar no mesmo botão com o popover já aberto, apenas fecha (toggle)
	if (popoverAtual && popoverAtual.anchorEl === anchorEl) {
		fecharMenuRapido();
		return;
	}
	fecharMenuRapido();

	const config = lerConfig(alvo);
	if (!config.presets.length) {
		if (podeConfigurar(alvo)) abrirGerenciador(alvo, { tokenDoc });
		else ui.notifications?.info("Este personagem ainda não possui tokens predefinidos.");
		return;
	}

	const pop = document.createElement("div");
	pop.className = "tdt20-popover";
	pop.setAttribute("role", "dialog");
	pop.setAttribute("aria-label", `Tokens de ${alvo.name}`);

	const cardsHtml = config.presets.map((p) => {
		const ativo = config.activePresetId === p.id;
		const porTrigger = config.activeTriggerId === p.id;
		const temTrigger = (p.triggers ?? []).some(triggerEhValido);
		const badges = [];
		if (porTrigger) badges.push(`<span class="tdt20-badge trigger" title="Ativo automaticamente por trigger"><i class="fa-solid fa-bolt"></i></span>`);
		else if (temTrigger) badges.push(`<span class="tdt20-badge has-trigger" title="Possui trigger automático"><i class="fa-solid fa-bolt"></i></span>`);
		if (p.padrao) badges.push(`<span class="tdt20-badge padrao" title="Preset padrão"><i class="fa-solid fa-star"></i></span>`);

		const resumoTrigger = (p.triggers ?? [])
			.filter(triggerEhValido)
			.map(formatarResumoTrigger)
			.join(p.modoTrigger === "any" ? " OU " : " E ");
		const dica = [
			p.nome,
			p.aplicarAvatar && p.avatarSrc ? "• Troca retrato" : "",
			p.aplicarEscala ? `• Dimensões ${p.largura ?? p.escala ?? 1}×${p.altura ?? p.escala ?? 1}q${p.escala ? ` (escala ${p.escala}x)` : ""}` : "",
			resumoTrigger ? `• Trigger: ${resumoTrigger}` : ""
		].filter(Boolean).join("\n");

		return `
			<button type="button" class="tdt20-card ${ativo ? "ativo" : ""} ${porTrigger ? "por-trigger" : ""}"
				data-preset-id="${esc(p.id)}" title="${esc(dica)}">
				<div class="tdt20-thumb-wrap">
					<img src="${esc(p.tokenSrc || "icons/svg/mystery-man.svg")}" alt="${esc(p.nome)}" />
					<div class="tdt20-badges">${badges.join("")}</div>
				</div>
				<span class="tdt20-card-nome">${esc(p.nome)}</span>
			</button>`;
	}).join("");

	const btnOriginal = config.originalBackup
		? `<button type="button" class="tdt20-pop-btn" data-acao="original" title="Restaurar aparência original antes das trocas">
				<i class="fa-solid fa-rotate-left"></i> ${esc(game.i18n.localize("TDT20.Original"))}
		   </button>`
		: "";
	const btnConfig = podeConfigurar(alvo)
		? `<button type="button" class="tdt20-pop-btn primario" data-acao="configurar">
				<i class="fa-solid fa-gear"></i> Configurar
		   </button>`
		: "";

	pop.innerHTML = `
		<div class="tdt20-pop-header">
			<span><i class="fa-solid fa-masks-theater"></i> ${esc(alvo.name)}</span>
			<button type="button" class="tdt20-pop-close" data-acao="fechar" title="Fechar">&times;</button>
		</div>
		<div class="tdt20-pop-grid">${cardsHtml}</div>
		<div class="tdt20-pop-footer">
			${btnOriginal}
			${btnConfig}
		</div>`;

	document.body.appendChild(pop);

	// Posiciona ancorado abaixo do botão, sem vazar da janela do navegador
	const rect = anchorEl?.getBoundingClientRect?.() ?? { left: window.innerWidth / 2 - 140, bottom: 120, top: 90, right: window.innerWidth / 2 };
	const popRect = pop.getBoundingClientRect();
	let left = Math.min(rect.left, window.innerWidth - popRect.width - 12);
	left = Math.max(12, left);
	let top = rect.bottom + 6;
	if (top + popRect.height > window.innerHeight - 12) {
		top = Math.max(12, rect.top - popRect.height - 6);
	}
	pop.style.left = `${Math.round(left)}px`;
	pop.style.top = `${Math.round(top)}px`;

	// Eventos internos do popover
	pop.addEventListener("click", async (ev) => {
		const btnPreset = ev.target.closest("[data-preset-id]");
		if (btnPreset) {
			const id = btnPreset.dataset.presetId;
			const preset = config.presets.find((p) => p.id === id);
			fecharMenuRapido();
			if (preset) {
				await aplicarPresetNoAtor(alvo, preset, { porTrigger: false, atualizarBase: true, tokenDoc });
			}
			return;
		}
		const acao = ev.target.closest("[data-acao]")?.dataset.acao;
		if (acao === "fechar") {
			fecharMenuRapido();
		} else if (acao === "original") {
			fecharMenuRapido();
			await restaurarOriginalNoAtor(alvo, { tokenDoc });
		} else if (acao === "configurar") {
			fecharMenuRapido();
			abrirGerenciador(alvo, { tokenDoc });
		}
	});

	const onDocClick = (ev) => {
		if (pop.contains(ev.target) || anchorEl?.contains?.(ev.target)) return;
		fecharMenuRapido();
	};
	const onKeyDown = (ev) => {
		if (ev.key === "Escape") fecharMenuRapido();
	};

	setTimeout(() => {
		document.addEventListener("pointerdown", onDocClick, true);
		document.addEventListener("keydown", onKeyDown, true);
	}, 0);

	popoverAtual = {
		el: pop,
		anchorEl,
		cleanup: () => {
			document.removeEventListener("pointerdown", onDocClick, true);
			document.removeEventListener("keydown", onKeyDown, true);
		}
	};
}

/* -------------------------------------------------------------------------- */
/*  Janela de Configuração (ApplicationV2 — compatível com Foundry v12/13/14) */
/* -------------------------------------------------------------------------- */

function criarClasseGerenciador() {
	const BaseApp = globalThis.foundry?.applications?.api?.ApplicationV2;
	if (!BaseApp) return null;

	return class GerenciadorTokensDinamicos extends BaseApp {
		static DEFAULT_OPTIONS = {
			id: "tdt20-gerenciador",
			classes: ["tdt20-app"],
			tag: "div",
			position: { width: 640, height: 640 },
			window: {
				title: "Tokens Dinâmicos (T20)",
				icon: "fa-solid fa-masks-theater",
				resizable: true
			}
		};

		constructor(actor, { tokenDoc = null } = {}) {
			super({ id: `tdt20-gerenciador-${actor.id}` });
			this.actor = actor;
			this.tokenDoc = tokenDoc;
			this.draft = lerConfig(actor);
			if (!this.draft.originalBackup) {
				this.draft.originalBackup = capturarSnapshotAtor(actor);
			}
		}

		get title() {
			return `Tokens Dinâmicos — ${this.actor.name}`;
		}

		async _renderHTML() {
			const tk = detectarTokenizers();
			const estado = coletarEstadoAtor(this.actor);
			const simulacao = avaliarTriggers(this.draft, estado);

			const statusTk = [];
			if (tk.temT2) statusTk.push(`<span class="tdt20-chip ok"><i class="fa-solid fa-check"></i> Tokenizer 2</span>`);
			if (tk.temT1) statusTk.push(`<span class="tdt20-chip ok"><i class="fa-solid fa-check"></i> Tokenizer</span>`);
			if (!tk.disponivel) statusTk.push(`<span class="tdt20-chip"><i class="fa-solid fa-folder-open"></i> FilePicker nativo</span>`);

			const infoVida = estado.vida
				? ` · PV atual: <b>${estado.vida.atual}/${estado.vida.max}</b> (${Math.round(estado.vida.pct)}%)`
				: "";
			let textoPreview = `Nenhum trigger ativo agora — mantém o preset manual/padrão.${infoVida}`;
			if (simulacao?.acao === "trigger") {
				textoPreview = `Trigger ativo agora: <strong>${esc(simulacao.preset.nome)}</strong>${infoVida}`;
			}

			const presetsHtml = this.draft.presets.length
				? this.draft.presets.map((p, idx) => this._renderPresetCard(p, idx, estado, tk)).join("")
				: `<div class="tdt20-vazio">
						<i class="fa-solid fa-masks-theater"></i>
						<p>Nenhum token predefinido ainda.</p>
						<p class="tdt20-hint">Clique em <b>Capturar Token Atual</b> para salvar a aparência padrão e depois em <b>Novo Preset</b> para criar suas formas alternativas e triggers.</p>
				   </div>`;

			const wrapper = document.createElement("div");
			wrapper.className = "tdt20-manager";
			wrapper.innerHTML = `
				<div class="tdt20-toolbar">
					<div class="tdt20-toolbar-acoes">
						<button type="button" class="tdt20-btn primario" data-acao="novo-preset">
							<i class="fa-solid fa-plus"></i> Novo Preset
						</button>
						<button type="button" class="tdt20-btn" data-acao="capturar-atual">
							<i class="fa-solid fa-camera"></i> Capturar Token Atual
						</button>
					</div>
					<div class="tdt20-toolbar-chips">${statusTk.join("")}</div>
				</div>

				<div class="tdt20-lista">${presetsHtml}</div>

				<div class="tdt20-preview-bar">
					<i class="fa-solid fa-bolt"></i>
					<span>${textoPreview}</span>
				</div>

				<div class="tdt20-footer">
					<button type="button" class="tdt20-btn" data-acao="cancelar">Cancelar</button>
					<div class="tdt20-footer-dir">
						<button type="button" class="tdt20-btn" data-acao="salvar">
							<i class="fa-solid fa-floppy-disk"></i> Salvar
						</button>
						<button type="button" class="tdt20-btn primario" data-acao="salvar-aplicar">
							<i class="fa-solid fa-check"></i> Salvar e Reavaliar
						</button>
					</div>
				</div>`;

			return wrapper;
		}

		_renderPresetCard(p, idx, estado, tk) {
			const total = this.draft.presets.length;
			const btnT2 = tk.temT2
				? `<button type="button" class="tdt20-btn-mini" data-acao="abrir-t2" title="Editar/criar este preset no Tokenizer 2 (preserva camadas e anel dinâmico)"><i class="fa-solid fa-wand-magic-sparkles"></i> T2</button>`
				: "";
			const btnT1 = tk.temT1
				? `<button type="button" class="tdt20-btn-mini" data-acao="abrir-t1" title="Editar/criar este preset no Tokenizer"><i class="fa-solid fa-user-circle"></i> Tk</button>`
				: "";

			const chipT2 = (p.ring?.enabled || p.tokenizer2Stack)
				? `<span class="tdt20-chip ok tdt20-chip-t2">
						<i class="fa-solid fa-ring"></i> ${p.ring?.enabled ? "Anel Dinâmico" : "Camadas T2"}
						<button type="button" class="tdt20-chip-x" data-acao="limpar-t2" title="Limpar dados do Tokenizer 2">&times;</button>
				   </span>`
				: "";

			const triggersHtml = (p.triggers ?? []).map((t) => {
				const valido = triggerEhValido(t);
				const ativoAgora = valido ? condicaoSatisfeita(t, estado) : false;

				if (t.tipo === "vida") {
					const pvTxt = estado.vida
						? `PV atual: ${estado.vida.atual}/${estado.vida.max} (${Math.round(estado.vida.pct)}%)`
						: "Ator sem PV";
					const dicaDot = `${pvTxt} — ${ativoAgora ? "Condição satisfeita agora!" : "Condição NÃO satisfeita agora"}`;
					return `
						<div class="tdt20-trigger-row tdt20-trigger-vida" data-trigger-id="${esc(t.id)}">
							<select data-tfield="tipo" title="Tipo de gatilho">
								<option value="efeito">Efeito Ativo</option>
								<option value="item">Item Equipado</option>
								<option value="vida" selected>Vida (PV)</option>
							</select>
							<select data-tfield="operador" title="Comparação de vida">
								<option value="lte" ${t.operador === "lte" ? "selected" : ""}>≤ menor ou igual</option>
								<option value="lt" ${t.operador === "lt" ? "selected" : ""}>&lt; menor que</option>
								<option value="gte" ${t.operador === "gte" ? "selected" : ""}>≥ maior ou igual</option>
								<option value="gt" ${t.operador === "gt" ? "selected" : ""}>&gt; maior que</option>
								<option value="eq" ${t.operador === "eq" ? "selected" : ""}>= igual a</option>
							</select>
							<input type="number" class="tdt20-vida-val" data-tfield="valor" value="${Number.isFinite(Number(t.valor)) ? t.valor : 50}" step="1" title="Valor limite de vida (ex: 50 para 50% ou 50 PV)" />
							<select data-tfield="unidade" title="Unidade">
								<option value="pct" ${t.unidade !== "abs" ? "selected" : ""}>% da vida</option>
								<option value="abs" ${t.unidade === "abs" ? "selected" : ""}>PV fixos</option>
							</select>
							<span class="tdt20-status-dot ${ativoAgora ? "on" : "off"}" title="${esc(dicaDot)}"></span>
							<button type="button" class="tdt20-icon-btn danger" data-acao="remover-trigger" title="Remover trigger"><i class="fa-solid fa-xmark"></i></button>
						</div>`;
				}

				const placeholder = t.tipo === "item"
					? "Clique em Escolher ou digite o item..."
					: "Clique em Escolher ou digite o efeito...";
				return `
					<div class="tdt20-trigger-row" data-trigger-id="${esc(t.id)}">
						<select data-tfield="tipo" title="Tipo de gatilho">
							<option value="efeito" ${t.tipo === "efeito" ? "selected" : ""}>Efeito Ativo</option>
							<option value="item" ${t.tipo === "item" ? "selected" : ""}>Item Equipado</option>
							<option value="vida">Vida (PV)</option>
						</select>
						<select data-tfield="negar" title="Condição">
							<option value="0" ${!t.negar ? "selected" : ""}>${t.tipo === "item" ? "Equipado" : "Ativo"}</option>
							<option value="1" ${t.negar ? "selected" : ""}>${t.tipo === "item" ? "Desequipado" : "Inativo"}</option>
						</select>
						<input type="text" data-tfield="alvo" value="${esc(t.alvo)}" placeholder="${esc(placeholder)}" />
						<button type="button" class="tdt20-btn-mini" data-acao="escolher-trigger" title="Abrir lista visual pesquisável de ${t.tipo === "item" ? "itens" : "efeitos, poderes e condições"}">
							<i class="fa-solid fa-magnifying-glass"></i> Escolher
						</button>
						<span class="tdt20-status-dot ${ativoAgora ? "on" : "off"}" title="${ativoAgora ? "Condição satisfeita agora no ator" : "Condição NÃO satisfeita agora"}"></span>
						<button type="button" class="tdt20-icon-btn danger" data-acao="remover-trigger" title="Remover trigger"><i class="fa-solid fa-xmark"></i></button>
					</div>`;
			}).join("");

			return `
				<section class="tdt20-preset-card" data-preset-id="${esc(p.id)}">
					<div class="tdt20-preset-head">
						<img class="tdt20-preset-thumb" src="${esc(p.tokenSrc || "icons/svg/mystery-man.svg")}" alt="${esc(p.nome)}" />
						<input type="text" class="tdt20-nome-input" data-field="nome" value="${esc(p.nome)}" placeholder="Nome da forma (ex: Com Máscara)" />
						<label class="tdt20-prio-box" title="Prioridade quando mais de um trigger está ativo ao mesmo tempo (maior número vence)">
							Prio
							<input type="number" data-field="prioridade" value="${Number(p.prioridade) || 0}" step="1" />
						</label>
						<div class="tdt20-head-btns">
							<button type="button" class="tdt20-icon-btn ${p.padrao ? "star-on" : ""}" data-acao="marcar-padrao" title="Marcar como preset padrão (usado quando triggers desativam)">
								<i class="fa-solid fa-star"></i>
							</button>
							<button type="button" class="tdt20-icon-btn" data-acao="aplicar-agora" title="Aplicar este preset agora no ator">
								<i class="fa-solid fa-play"></i>
							</button>
							<button type="button" class="tdt20-icon-btn" data-acao="subir" ${idx === 0 ? "disabled" : ""} title="Mover para cima">
								<i class="fa-solid fa-chevron-up"></i>
							</button>
							<button type="button" class="tdt20-icon-btn" data-acao="descer" ${idx === total - 1 ? "disabled" : ""} title="Mover para baixo">
								<i class="fa-solid fa-chevron-down"></i>
							</button>
							<button type="button" class="tdt20-icon-btn" data-acao="duplicar" title="Duplicar preset">
								<i class="fa-solid fa-copy"></i>
							</button>
							<button type="button" class="tdt20-icon-btn danger" data-acao="excluir" title="Excluir preset">
								<i class="fa-solid fa-trash"></i>
							</button>
						</div>
					</div>

					<div class="tdt20-row">
						<label class="tdt20-lbl">Token</label>
						<input type="text" data-field="tokenSrc" value="${esc(p.tokenSrc)}" placeholder="Caminho da imagem do token (.webp / .png / .webm)" />
						<button type="button" class="tdt20-btn-mini" data-acao="picker-token" title="Escolher arquivo do token"><i class="fa-solid fa-folder-open"></i></button>
						${btnT2}
						${btnT1}
					</div>

					<div class="tdt20-extras-toggles">
						<label class="tdt20-check">
							<input type="checkbox" data-field="aplicarAvatar" ${p.aplicarAvatar ? "checked" : ""} />
							Trocar retrato (avatar)
						</label>
						<label class="tdt20-check">
							<input type="checkbox" data-field="aplicarEscala" ${p.aplicarEscala ? "checked" : ""} />
							Trocar escala / tamanho
						</label>
						${chipT2}
					</div>

					${p.aplicarAvatar ? `
						<div class="tdt20-row">
							<label class="tdt20-lbl">Retrato</label>
							<input type="text" data-field="avatarSrc" value="${esc(p.avatarSrc)}" placeholder="Caminho da imagem de retrato (actor.img)" />
							<button type="button" class="tdt20-btn-mini" data-acao="picker-avatar" title="Escolher imagem de retrato"><i class="fa-solid fa-folder-open"></i></button>
						</div>` : ""}

					${p.aplicarEscala ? `
						<div class="tdt20-row tdt20-escala-row">
							<label class="tdt20-lbl" title="Dimensões (Espaços da Grade) no Foundry">Grade</label>
							<label class="tdt20-sublbl">Largura</label>
							<input type="number" data-field="largura" value="${p.largura ?? p.escala ?? 1}" min="0.5" max="10" step="0.5" title="Dimensões (Espaços da Grade) — Largura em quadrados" />
							<label class="tdt20-sublbl">Altura</label>
							<input type="number" data-field="altura" value="${p.altura ?? p.escala ?? 1}" min="0.5" max="10" step="0.5" title="Dimensões (Espaços da Grade) — Altura em quadrados" />
							<label class="tdt20-sublbl">Escala</label>
							<input type="number" data-field="escala" value="${p.escala ?? ""}" min="0.2" max="5" step="0.1" placeholder="atual" title="Escala visual da imagem (opcional; vazio = mantém a escala atual do token)" />
						</div>` : ""}

					<div class="tdt20-triggers-box">
						<div class="tdt20-triggers-head">
							<span><i class="fa-solid fa-bolt"></i> Triggers Automáticos</span>
							<div class="tdt20-triggers-ctrl">
								${(p.triggers?.length ?? 0) > 1 ? `
									<select data-field="modoTrigger" title="Como combinar múltiplos triggers neste preset">
										<option value="all" ${p.modoTrigger !== "any" ? "selected" : ""}>Todas (E)</option>
										<option value="any" ${p.modoTrigger === "any" ? "selected" : ""}>Qualquer uma (OU)</option>
									</select>` : ""}
								<button type="button" class="tdt20-btn-mini" data-acao="add-trigger">
									<i class="fa-solid fa-plus"></i> Trigger
								</button>
							</div>
						</div>
						<div class="tdt20-triggers-list">
							${triggersHtml || `<div class="tdt20-triggers-vazio">Sem triggers — troca somente manual pelo botão.</div>`}
						</div>
					</div>
				</section>`;
		}

		_replaceHTML(result, content) {
			const scrollTop = content.querySelector(".tdt20-lista")?.scrollTop ?? 0;
			content.replaceChildren(result);
			const novaLista = result.querySelector(".tdt20-lista");
			if (novaLista) novaLista.scrollTop = scrollTop;
			this._ligarEventos(result);
		}

		_encontrarPreset(el) {
			const card = el.closest("[data-preset-id]");
			const id = card?.dataset.presetId;
			const idx = this.draft.presets.findIndex((p) => p.id === id);
			return idx >= 0 ? { preset: this.draft.presets[idx], idx, card } : null;
		}

		_ligarEventos(root) {
			const lerNumeroPositivo = (val) => {
				if (String(val ?? "").trim() === "") return null;
				const n = Number(val);
				return Number.isFinite(n) && n > 0 ? n : null;
			};

			// Inputs dos campos do preset e triggers
			root.addEventListener("change", (ev) => {
				const target = ev.target;
				const encontrado = this._encontrarPreset(target);
				if (!encontrado) return;
				const { preset } = encontrado;

				if (target.dataset.field) {
					const f = target.dataset.field;
					if (target.type === "checkbox") {
						preset[f] = target.checked;
						if (f === "aplicarEscala" && target.checked) {
							if (!preset.largura) preset.largura = Number(this.actor.prototypeToken?.width) || 1;
							if (!preset.altura) preset.altura = Number(this.actor.prototypeToken?.height) || 1;
						}
						this.render({ force: true });
					} else if (f === "prioridade") {
						preset.prioridade = Number(target.value) || 0;
						this.render({ force: true });
					} else if (f === "escala" || f === "largura" || f === "altura") {
						preset[f] = lerNumeroPositivo(target.value);
					} else {
						preset[f] = target.value;
						if (f === "tokenSrc" || f === "modoTrigger") this.render({ force: true });
					}
					return;
				}

				if (target.dataset.tfield) {
					const row = target.closest("[data-trigger-id]");
					const trg = preset.triggers?.find((t) => t.id === row?.dataset.triggerId);
					if (!trg) return;
					const tf = target.dataset.tfield;
					if (tf === "negar") trg.negar = target.value === "1";
					else if (tf === "valor") {
						const n = Number(target.value);
						trg.valor = Number.isFinite(n) ? n : 0;
					} else {
						trg[tf] = target.value;
					}
					this.render({ force: true });
				}
			});

			// Atualiza campos em memória imediatamente sem depender de perder foco antes de clicar Salvar
			root.addEventListener("input", (ev) => {
				const target = ev.target;
				const encontrado = this._encontrarPreset(target);
				if (!encontrado) return;
				const { preset } = encontrado;
				const f = target.dataset.field;
				if (f === "nome" || f === "tokenSrc" || f === "avatarSrc") {
					preset[f] = target.value;
				} else if (f === "largura" || f === "altura" || f === "escala") {
					preset[f] = lerNumeroPositivo(target.value);
				} else if (target.dataset.tfield === "alvo") {
					const row = target.closest("[data-trigger-id]");
					const trg = preset.triggers?.find((t) => t.id === row?.dataset.triggerId);
					if (trg) trg.alvo = target.value;
				} else if (target.dataset.tfield === "valor") {
					const row = target.closest("[data-trigger-id]");
					const trg = preset.triggers?.find((t) => t.id === row?.dataset.triggerId);
					const n = Number(target.value);
					if (trg && Number.isFinite(n)) trg.valor = n;
				}
			});

			// Botões de ação
			root.addEventListener("click", async (ev) => {
				// Clicar num campo de alvo ainda vazio abre automaticamente o seletor visual pesquisável
				const inpAlvo = ev.target.closest?.('input[data-tfield="alvo"]');
				if (inpAlvo && !inpAlvo.value.trim()) {
					const enc = this._encontrarPreset(inpAlvo);
					const row = inpAlvo.closest("[data-trigger-id]");
					const trg = enc?.preset?.triggers?.find((t) => t.id === row?.dataset.triggerId);
					if (trg && trg.tipo !== "vida") {
						abrirSeletorTrigger(this.actor, trg.tipo, trg.alvo, inpAlvo, (val) => {
							trg.alvo = val;
							this.render({ force: true });
						});
						return;
					}
				}

				const btn = ev.target.closest("[data-acao]");
				if (!btn) return;
				const acao = btn.dataset.acao;

				if (acao === "novo-preset") {
					const n = this.draft.presets.length + 1;
					this.draft.presets.push(criarPresetVazio({
						nome: `Forma ${n}`,
						tokenSrc: this.actor.prototypeToken?.texture?.src || "",
						padrao: this.draft.presets.length === 0
					}));
					this.render({ force: true });
					return;
				}

				if (acao === "capturar-atual") {
					const snap = capturarSnapshotAtor(this.actor);
					const camadas = lerCamadasTokenizer2DoAtor(this.actor);
					const ehPrimeiro = this.draft.presets.length === 0;
					this.draft.presets.push(criarPresetVazio({
						nome: ehPrimeiro ? "Padrão" : `Forma ${this.draft.presets.length + 1}`,
						tokenSrc: snap.tokenSrc,
						avatarSrc: snap.avatarSrc,
						aplicarAvatar: false,
						aplicarEscala: false,
						escala: null,
						largura: snap.largura,
						altura: snap.altura,
						ring: snap.ring,
						tokenizer2Stack: camadas.layerStack,
						tokenizer2AvatarStack: camadas.avatarLayerStack,
						padrao: ehPrimeiro
					}));
					this.render({ force: true });
					return;
				}

				if (acao === "cancelar") {
					this.close();
					return;
				}

				if (acao === "salvar" || acao === "salvar-aplicar") {
					await salvarConfig(this.actor, this.draft);
					if (acao === "salvar-aplicar") {
						await reavaliarTriggersAtor(this.actor, { forcar: true });
					}
					ui.notifications?.info(`Tokens Dinâmicos salvos para ${this.actor.name}.`);
					this.close();
					return;
				}

				const encontrado = this._encontrarPreset(btn);
				if (!encontrado) return;
				const { preset, idx } = encontrado;

				if (acao === "marcar-padrao") {
					const novoEstado = !preset.padrao;
					for (const p of this.draft.presets) p.padrao = false;
					preset.padrao = novoEstado;
					if (novoEstado) this.draft.basePresetId = preset.id;
					this.render({ force: true });
				} else if (acao === "subir" && idx > 0) {
					[this.draft.presets[idx - 1], this.draft.presets[idx]] = [this.draft.presets[idx], this.draft.presets[idx - 1]];
					this.render({ force: true });
				} else if (acao === "descer" && idx < this.draft.presets.length - 1) {
					[this.draft.presets[idx + 1], this.draft.presets[idx]] = [this.draft.presets[idx], this.draft.presets[idx + 1]];
					this.render({ force: true });
				} else if (acao === "duplicar") {
					const copia = criarPresetVazio({
						...structuredClone(preset),
						id: undefined,
						nome: `${preset.nome} (cópia)`,
						padrao: false,
						triggers: (preset.triggers ?? []).map((t) => criarTriggerVazio({ ...t, id: undefined }))
					});
					this.draft.presets.splice(idx + 1, 0, copia);
					this.render({ force: true });
				} else if (acao === "excluir") {
					this.draft.presets.splice(idx, 1);
					if (this.draft.basePresetId === preset.id) this.draft.basePresetId = null;
					if (this.draft.activePresetId === preset.id) this.draft.activePresetId = null;
					if (this.draft.activeTriggerId === preset.id) this.draft.activeTriggerId = null;
					this.render({ force: true });
				} else if (acao === "aplicar-agora") {
					await salvarConfig(this.actor, this.draft);
					await aplicarPresetNoAtor(this.actor, preset, { porTrigger: false, atualizarBase: true, tokenDoc: this.tokenDoc });
					this.draft = lerConfig(this.actor);
					this.render({ force: true });
				} else if (acao === "picker-token") {
					abrirFilePicker(preset.tokenSrc, (path) => {
						preset.tokenSrc = path;
						this.render({ force: true });
					});
				} else if (acao === "picker-avatar") {
					abrirFilePicker(preset.avatarSrc, (path) => {
						preset.avatarSrc = path;
						this.render({ force: true });
					});
				} else if (acao === "abrir-t2") {
					const res = await editarComTokenizer2(this.actor, preset);
					if (res) {
						Object.assign(preset, res);
						this.render({ force: true });
					}
				} else if (acao === "abrir-t1") {
					const res = await editarComTokenizer1(this.actor, preset);
					if (res) {
						Object.assign(preset, res);
						this.render({ force: true });
					}
				} else if (acao === "limpar-t2") {
					preset.ring = null;
					preset.tokenizer2Stack = null;
					preset.tokenizer2AvatarStack = null;
					this.render({ force: true });
				} else if (acao === "add-trigger") {
					preset.triggers ??= [];
					preset.triggers.push(criarTriggerVazio({ tipo: "efeito", alvo: "", negar: false }));
					this.render({ force: true });
				} else if (acao === "escolher-trigger") {
					const row = btn.closest("[data-trigger-id]");
					const trg = preset.triggers?.find((t) => t.id === row?.dataset.triggerId);
					if (trg && trg.tipo !== "vida") {
						abrirSeletorTrigger(this.actor, trg.tipo, trg.alvo, btn, (val) => {
							trg.alvo = val;
							this.render({ force: true });
						});
					}
				} else if (acao === "remover-trigger") {
					const row = btn.closest("[data-trigger-id]");
					preset.triggers = (preset.triggers ?? []).filter((t) => t.id !== row?.dataset.triggerId);
					this.render({ force: true });
				}
			});
		}

		async close(options) {
			fecharSeletorTrigger();
			janelasAbertas.delete(this.actor.id);
			return super.close(options);
		}
	};
}

let ClasseGerenciador = null;

/** Abre (ou foca) a janela de configuração de presets e triggers para o ator. */
export function abrirGerenciador(actor, { tokenDoc = null } = {}) {
	const alvo = resolverAtorAlvo(actor);
	if (!alvo) return null;
	if (!podeConfigurar(alvo)) {
		ui.notifications?.warn("Você não tem permissão para configurar os tokens deste personagem.");
		return null;
	}
	if (!ClasseGerenciador) ClasseGerenciador = criarClasseGerenciador();
	if (!ClasseGerenciador) {
		ui.notifications?.error("ApplicationV2 indisponível nesta versão do Foundry.");
		return null;
	}

	const existente = janelasAbertas.get(alvo.id);
	if (existente) {
		existente.bringToFront?.();
		return existente;
	}
	const app = new ClasseGerenciador(alvo, { tokenDoc });
	janelasAbertas.set(alvo.id, app);
	app.render({ force: true });
	return app;
}

/* -------------------------------------------------------------------------- */
/*  Hooks de Cabeçalho da Ficha (AppV1 + AppV2) e Token HUD                   */
/* -------------------------------------------------------------------------- */

/** Registra o botão no cabeçalho das fichas (AppV1 e AppV2) e no Token HUD. */
export function registrarUI() {
	// Foundry v12/v13 AppV1 (Ficha padrão T20 + Ficha Hayd)
	Hooks.on("getActorSheetHeaderButtons", (app, buttons) => {
		if (!cfg("mostrarNoCabecalho", true)) return;
		const actor = app.actor ?? app.document;
		if (!actor || !podeTrocar(actor)) return;
		if (buttons.some((b) => b.class === "tdt20-header-btn")) return;

		buttons.unshift({
			label: game.i18n.localize("TDT20.Titulo"),
			class: "tdt20-header-btn",
			icon: "fa-solid fa-masks-theater",
			onclick: (ev) => {
				ev?.preventDefault?.();
				const anchor = ev?.currentTarget ?? app.element?.[0]?.querySelector?.(".tdt20-header-btn");
				const tokenDoc = app.token ?? null;
				if (ev?.shiftKey && podeConfigurar(actor)) {
					abrirGerenciador(actor, { tokenDoc });
				} else {
					abrirMenuRapido(actor, anchor, { tokenDoc });
				}
			}
		});
	});

	// Foundry v13/v14 AppV2 (fichas modernas)
	Hooks.on("getHeaderControlsApplicationV2", (app, controls) => {
		if (!cfg("mostrarNoCabecalho", true)) return;
		const actor = app?.document;
		if (!actor || actor.documentName !== "Actor" || !podeTrocar(actor)) return;
		if (controls.some((c) => c.action === "tdt20Tokens")) return;

		app.options.actions ??= {};
		app.options.actions.tdt20Tokens = (ev, target) => {
			const tokenDoc = app.token ?? null;
			if (ev?.shiftKey && podeConfigurar(actor)) {
				abrirGerenciador(actor, { tokenDoc });
			} else {
				abrirMenuRapido(actor, target ?? ev?.currentTarget, { tokenDoc });
			}
		};

		controls.unshift({
			label: game.i18n.localize("TDT20.Titulo"),
			icon: "fa-solid fa-masks-theater",
			action: "tdt20Tokens"
		});
	});

	// Atalho opcional no Token HUD (botão direito no token na cena)
	Hooks.on("renderTokenHUD", (hud, html) => {
		if (!cfg("mostrarNoTokenHud", true)) return;
		const tokenDoc = hud?.object?.document;
		const actor = resolverAtorAlvo(tokenDoc?.actor);
		if (!actor || !podeTrocar(actor)) return;

		const config = lerConfig(actor);
		if (!config.presets.length && !podeConfigurar(actor)) return;

		const raiz = html instanceof HTMLElement ? html : html?.[0];
		const col = raiz?.querySelector(".col.left");
		if (!col || col.querySelector(".tdt20-hud-btn")) return;

		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = `control-icon tdt20-hud-btn ${config.activeTriggerId ? "active" : ""}`;
		btn.dataset.tooltip = config.presets.length
			? `Tokens Dinâmicos (${config.presets.length})`
			: "Configurar Tokens Dinâmicos";
		btn.innerHTML = `<i class="fa-solid fa-masks-theater"></i>`;
		btn.addEventListener("click", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			if (ev.shiftKey && podeConfigurar(actor)) {
				abrirGerenciador(actor, { tokenDoc });
			} else {
				abrirMenuRapido(actor, btn, { tokenDoc });
			}
		});
		col.appendChild(btn);
	});

	// Compatibilidade com T20 - HUD de Ações e Painel de Efeitos (t20-acoes-hud)
	registrarIntegracaoT20AcoesHud();
}

/* -------------------------------------------------------------------------- */
/*  Integração com T20 - HUD de Ações e Painel de Efeitos (t20-acoes-hud)     */
/* -------------------------------------------------------------------------- */

const T20_ACOES_HUD = "t20-acoes-hud";

/** Resolve o ator/token atualmente exibido na HUD #t20ah (espelha AcoesHUD.alvo()). */
function resolverAlvoT20AcoesHud() {
	if (!canvas?.ready) return { actor: null, tokenDoc: null };

	// 1. Token selecionado no mapa
	const selecionado = canvas.tokens?.controlled?.find((t) => t.actor)?.document ?? null;
	if (selecionado?.actor) {
		return { actor: resolverAtorAlvo(selecionado.actor), tokenDoc: selecionado };
	}

	// 2. Combatente atual em combate ativo
	const combat = game.combat;
	const combToken = combat?.started ? combat.combatant?.token ?? null : null;
	if (combToken?.actor) {
		return { actor: resolverAtorAlvo(combToken.actor), tokenDoc: combToken };
	}

	// 3. Fallback sem token (personagem do jogador ou ator configurado para o Mestre na HUD)
	let ator = null;
	if (game.user?.isGM) {
		try {
			const idMestre = game.settings.get(T20_ACOES_HUD, "atorMestre");
			if (idMestre) ator = game.actors?.get(idMestre) ?? null;
		} catch { /* setting pode não existir em versões diferentes */ }
	} else {
		ator = game.user?.character
			?? game.actors?.find((a) => a.isOwner && a.type === "character")
			?? null;
	}
	return { actor: resolverAtorAlvo(ator), tokenDoc: null };
}

/** Injeta ou atualiza o botão de ação rápida de Tokens no cabeçalho da HUD #t20ah (compacto e largo). */
function injetarBotaoT20AcoesHud(hudEl) {
	if (!hudEl || !cfg("mostrarNoT20AcoesHud", true)) {
		hudEl?.querySelector(".tdt20-t20ah-btn")?.remove();
		return;
	}
	const cabeca = hudEl.querySelector("header.t20ah-cabeca");
	if (!cabeca) return;

	const { actor } = resolverAlvoT20AcoesHud();
	if (!actor || !podeTrocar(actor)) {
		cabeca.querySelector(".tdt20-t20ah-btn")?.remove();
		return;
	}

	const config = lerConfig(actor);
	let btn = cabeca.querySelector(".tdt20-t20ah-btn");
	if (!btn) {
		btn = document.createElement("button");
		btn.type = "button";
		btn.className = "t20ah-mini tdt20-t20ah-btn";
		btn.innerHTML = `<i class="fa-solid fa-masks-theater"></i>`;
		// Impede que clicar no botão inicie o arraste da barra da HUD
		btn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
		btn.addEventListener("dblclick", (ev) => ev.stopPropagation());
		btn.addEventListener("click", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			const atual = resolverAlvoT20AcoesHud();
			if (!atual.actor || !podeTrocar(atual.actor)) return;
			if (ev.shiftKey && podeConfigurar(atual.actor)) {
				abrirGerenciador(atual.actor, { tokenDoc: atual.tokenDoc });
			} else {
				abrirMenuRapido(atual.actor, btn, { tokenDoc: atual.tokenDoc });
			}
		});

		// Insere logo antes do botão de engrenagem/sliders da HUD (funciona igual nos estilos compacto e largo)
		const ancora = cabeca.querySelector('button[data-acao="visual"]')
			?? cabeca.querySelector("button.t20ah-mini");
		if (ancora) ancora.before(btn);
		else cabeca.appendChild(btn);
	}

	btn.classList.toggle("tdt20-trigger-ativo", Boolean(config.activeTriggerId));
	btn.title = config.presets.length
		? `Tokens Dinâmicos (${config.presets.length}) • Clique: trocar | Shift+clique: configurar`
		: "Tokens Dinâmicos • Clique para configurar presets e triggers";
}

/** Observa a HUD #t20ah quando o módulo t20-acoes-hud está ativo. */
function registrarIntegracaoT20AcoesHud() {
	if (!game.modules?.get(T20_ACOES_HUD)?.active) return;

	const conectar = (hudEl) => {
		if (!hudEl || hudEl.dataset.tdt20Observado) return;
		hudEl.dataset.tdt20Observado = "1";
		// Observa apenas filhos diretos: reage quando #t20ah reescreve innerHTML sem loop ao injetar o botão no header
		const obs = new MutationObserver(() => injetarBotaoT20AcoesHud(hudEl));
		obs.observe(hudEl, { childList: true });
		injetarBotaoT20AcoesHud(hudEl);
	};

	const existente = document.getElementById("t20ah");
	if (existente) {
		conectar(existente);
	} else {
		const bodyObs = new MutationObserver(() => {
			const el = document.getElementById("t20ah");
			if (el) {
				bodyObs.disconnect();
				conectar(el);
			}
		});
		bodyObs.observe(document.body, { childList: true });
	}

	// Atualiza estado visual do botão quando presets/triggers do ator mudarem
	Hooks.on("updateActor", (actor, changes) => {
		if (!changes?.flags?.[MOD]) return;
		const hudEl = document.getElementById("t20ah");
		if (hudEl) injetarBotaoT20AcoesHud(hudEl);
	});
}

