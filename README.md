# Tokens Dinâmicos (T20)

Módulo leve para **Foundry VTT (v12–v14)** e sistema **Tormenta20** que adiciona troca rápida de tokens predefinidos e triggers automáticos por **Efeito Ativo** e **Item Equipado**, com suporte direto ao **Tokenizer** e ao **Tokenizer 2**.

## Funcionalidades

- **Botão "Tokens" no cabeçalho da ficha, no Token HUD e no `T20 - HUD de Ações` (`t20-acoes-hud`):**
  - Compatível com a ficha padrão do T20, **Ficha Hayd** (`t20-hayd-ui`), fichas AppV2 na v14, Token HUD padrão e ambos os estilos (**compacto** e **largo**) do módulo `T20 - HUD de Ações e Painel de Efeitos`.
  - **Clique esquerdo:** abre o popover de troca rápida em 1 clique com miniaturas circulares.
  - **Shift + clique** (ou botão *Configurar*): abre o gerenciador completo de presets e triggers.
- **Presets completos por personagem:**
  - Troca o **token em cena** e o **Protótipo de Token**.
  - Opcionalmente altera também o **retrato (avatar)** da ficha, a **escala / tamanho (largura × altura)** (ideal para *Forma Selvagem*, *Alterar Tamanho*, etc.) e o **Anel Dinâmico** do Foundry.
  - Guarda um backup automático da aparência original para restaurar quando quiser.
- **Triggers automáticos (Efeito Ativo, Item Equipado e Vida/PV):**
  - **Efeito Ativo / Condição:** dispara quando um efeito com o nome ou status configurado é ativado/criado no ator e **reverte automaticamente** quando é desativado ou removido.
  - **Item Equipado / Desequipado:** dispara ao equipar ou desequipar armas, armaduras, escudos ou acessórios (compatível com `system.equipado` booleano/numérico e `system.equipado2` do T20).
  - **Vida (PV):** dispara por **porcentagem** (ex.: `≤ 50%` para segunda fase de boss) ou **PV fixos** (ex.: `≤ 50 PV`, `≤ 0 PV`), com operadores `≤`, `<`, `≥`, `>`, `=` — funciona tanto em PJs quanto em **tokens de Boss não-vinculados** independentemente no mapa!
  - **Seletor visual pesquisável:** botão **Escolher** com ícones, busca instantânea, agrupamento (Efeitos no Ator, Poderes/Magias, Condições do T20, Armas/Equipamentos) e selo verde indicando o que está ativo/equipado no momento.
  - **Combinação de condições (`Todas (E)` / `Qualquer uma (OU)`), negação (`Inativo / Desequipado`) e prioridade:** permite combinações como *Máscara equipada + Olhos de Energia ativo → Token 1*, *só Máscara → Token 2*, *só Energia → Token 3*, *padrão → Token 4*.
- **Integração com Tokenizer 2 e Tokenizer:**
  - **Tokenizer 2 (`tokenizer-2`):** botão **T2** abre o `Tokenizer2.openEditorStandalone(...)` preservando camadas (`layerStack`), anel dinâmico (`ring`) e escala oversized por preset, além de capturar camadas salvas do ator.
  - **Tokenizer (`vtta-tokenizer`):** botão **Tk** abre o `Tokenizer.launch(...)` gravando o token gerado diretamente no preset sem sobrescrever o token padrão do ator.
  - **Sem nenhum Tokenizer:** funciona 100% nativo com o `FilePicker` do Foundry.

## Instalação (Manifesto)

```
https://raw.githubusercontent.com/rpgascencion/tokens-dinamicos-t20/main/module.json
```

## API Pública (Macros)

Disponível em `game.modules.get("tokens-dinamicos-t20").api` e `globalThis.TokensDinamicosT20`:

```js
// Trocar o token de um ator pelo nome do preset
await TokensDinamicosT20.aplicarPreset(actor, "Com Máscara + Energia");

// Abrir o gerenciador de presets e triggers
TokensDinamicosT20.abrirGerenciador(actor);

// Reavaliar triggers manualmente
await TokensDinamicosT20.reavaliarTriggers(actor);
```
