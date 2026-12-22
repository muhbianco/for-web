/**
 * Todas as constantes do rebalanceamento do Idle Hunt, num lugar só (spec de 25/11/2026, §0.2; docs
 * do muchat em espaco/jogo/ot/balance). As fórmulas (formulas.ts) recebem este objeto em
 * createBalance(): um simulador afina uma cópia (structuredClone) em vez de mexer em estado global.
 *
 * Os números vêm do spec e do gabarito em Python que o calibrou (idlehunt_sim_referencia.py).
 * Mudar um deles exige rodar os invariantes da §14 de novo (balance/*.test.ts).
 */
export const BALANCE = {
  levels: {
    /** Nível do herói (DGs). */
    maxLevel: 500,
    /**
     * Nível dos monstros e das DGs (27/11/2026, o dono: "criar DGs seguindo a mesma progressão de
     * dificuldade até a 600; não vamos recalibrar nada, a ideia é trazer mais dificuldade sem alterar
     * o herói; o grupo deve ficar travado antes de zerar o jogo, mesmo acima do limite com perks").
     * Do 501 ao 600 a tabela de monstros continua no ritmo do 400 ao 500 (monsters/generate.ts) e o
     * herói continua com teto no 500: as regiões 11 e 12 são o fim de jogo. D69: até o 1000 (regiões
     * 13 a 20), no mesmo ritmo, para medir até onde os heróis vão.
     */
    maxDungeonLevel: 1000,
    /** Nível de job (30% da experiência do nível). */
    maxJob: 150,
    /** Proficiência, o nível base do Dojô. */
    maxProficiency: 5000,
  },

  /** §3: todos começam em 1; 5 pontos por nível acima do 1; a escada sobe a cada 10 a partir do 51. */
  attributes: {
    start: 1,
    pointsPerLevel: 5,
    /** O primeiro valor que custa 2 pontos. */
    ladderFrom: 51,
    ladderStep: 10,
  },

  /** §2 e §4.1: Proficiência. */
  proficiency: {
    /** A recomendada é 10 × nível; a efetiva trava em 10 × nível + 250 (o excedente fica guardado). */
    perLevel: 10,
    effectiveSlack: 250,
    xpPerSecond: 10,
    /** +5% por outro herói treinando na mesma sala, até +25% (incentivo social). */
    socialPerHero: 0.05,
    socialMax: 0.25,
    /** XP para o próximo: 170 + 0,55 · b^1,2. */
    xpBase: 170,
    xpCoef: 0.55,
    xpExp: 1.2,
  },

  /** §4.1: N(x) = 12·√x − 0,05·x, o atributo principal esperado no nível x. */
  normalizer: { sqrtCoef: 12, linearCoef: 0.05 },

  /** §4.2: quanto cada ponto de atributo vale nos derivados. */
  derived: {
    /** Fatores do status de ATQ/MATQ: principal 2, secundário 0,4 (0,3 na magia), SOR 0,3, nível 0,5. */
    statusPrimary: 2,
    statusSecondary: 0.4,
    statusMagicSecondary: 0.3,
    statusLuck: 0.3,
    statusLevel: 0.5,
    /** +1% do ATQ/MATQ da arma por ponto do atributo de escala. */
    weaponScalePerPoint: 0.01,
    /** +1% de HP por VIT e de MP por INT. */
    hpPerVit: 0.01,
    mpPerInt: 0.01,
    defPerVit: 0.5,
    mdefPerInt: 0.5,
    /** Precisão = DES + 0,3·SOR + 0,2·nível. */
    hitPerDes: 1,
    hitPerLuck: 0.3,
    hitPerLevel: 0.2,
    /** Fuga = AGI + 0,2·SOR. */
    fleePerAgi: 1,
    fleePerLuck: 0.2,
    /** Rating de crítico = SOR + 0,2·DES. */
    critPerLuck: 1,
    critPerDes: 0.2,
  },

  /** §4.3: redução = DEF / (DEF + K(nível do atacante)), K(x) = 50 + 6·x. */
  defense: {
    kBase: 50,
    kPerLevel: 6,
    heroPhysicalCap: 0.75,
    monsterPhysicalCap: 0.6,
    magicCap: 0.6,
    /** §4.4: DEF × buffs × debuffs no inimigo, somados, nunca passam disso. */
    finalCap: 0.85,
  },

  crit: { base: 0.01, curveCap: 0.5, hardCap: 0.7, multiplier: 1.5 },

  avoid: {
    dodgeCurveCap: 0.6,
    perfectCurveCap: 0.15,
    hardCap: 0.6,
    /** Cercado por mais de 2, a Fuga cai 10% por atacante, até a metade. */
    crowdFrom: 2,
    crowdStep: 0.1,
    crowdFloor: 0.5,
  },

  heroMiss: { curveCap: 0.4 },

  /** Golpe mínimo = 55% + 40% × DES / (DES + 150) do máximo. */
  minRoll: { base: 0.55, span: 0.4, k: 150 },

  /** Velocidade = ataques/s da arma × (1 + min(150%, hyper(AGI, 120, 120%) + afixos)). */
  haste: { k: 120, curveCap: 1.2, hardCap: 1.5 },

  /** Recarga global = min(40%, hyper(DES, 150, 30%) + arma + afixos); a final nunca abaixo de 50% da base. */
  cooldown: { k: 150, curveCap: 0.3, hardCap: 0.4, floorOfBase: 0.5 },

  /** §5: Δ = herói − monstro; dano causado × (1 + 1,2%·Δ), recebido × (1 − 1,2%·Δ), até ±36%. */
  levelDiff: { step: 0.012, cap: 0.36 },

  /** §5: bloqueio de escudo. */
  block: { chance: 0.1, reduce: 0.6 },

  /**
   * Postura do chefe (Fase 4 do rework; o núcleo entra na Fase 3). A barra cheia deixa o inimigo
   * Vulnerável por `vulnerableSeconds` (não age e sofre +`vulnerableBonus`) e volta `growth` maior.
   *
   * Fase 4 (D96): todo chefe de Masmorra e de Região tem a barra. `bossMax` é o tamanho dela em pontos
   * de impacto, igual em todo nível e em todo tamanho de grupo (o impacto das skills é em pontos
   * fixos). `hpPerBar`: todo dano dos heróis enche a barra — dano igual a esta fração da vida máxima
   * do chefe vale uma barra do tamanho inicial; com 0,5 o grupo que só bate quebra uma vez, na metade
   * da vida, e a segunda barra (30% maior) já não fecha só com dano. Quem leva impacto nas skills
   * quebra antes e mais vezes.
   */
  posture: {
    growth: 0.3,
    vulnerableSeconds: 6,
    vulnerableBonus: 0.25,
    bossMax: { masmorra: 600, regional: 600 },
    hpPerBar: 0.5,
  },

  /** §5: regeneração. HP em combate só pela VIT (`vit`) e pelos buffs. */
  regen: {
    mpPctPerSecond: 0.004,
    mpPerIntPerSecond: 0.05,
  },

  /**
   * A VIT além da vida e da defesa (27/11/2026, o dono: "VIT aumenta cura de pot e regen/s"; "ameaça
   * da VIT"). Como no RO, ela cura mais com poção e regenera; aqui também segura o monstro. É o que
   * sustenta a build que quer ficar viva, inclusive a de dano (o assassino "tanque"). Só vida: "a VIT é
   * pra vida, como a INT é pra mana; VIT não pode mexer na mana" (o dono, 27/11/2026; a mana pela VIT
   * ficou no ar das 19:28 às correções seguintes).
   * - poção de vida: +0,2% de cura por ponto;
   * - em combate, por segundo: +0,001% da vida máxima por ponto. Com +0,002% o guerreiro sem suporte
   *   vencia a Masmorra do 400 (§14.1): a composição tem de continuar valendo;
   * - ameaça: o multiplicador da classe vale `threatFixed` + (1 − `threatFixed`) × VIT ÷ a VIT da
   *   build de referência da classe no nível, entre `threatMin` e `threatMax`: a referência fica
   *   em 1; o tanque sem VIT (o de besta e destreza) segura menos, e o de dano com VIT puxa mais.
   */
  vit: {
    potionPerPoint: 0.002,
    hpRegenPctPerPoint: 0.00001,
    threatFixed: 0.4,
    threatMin: 0.4,
    threatMax: 1.6,
  },

  /**
   * D72 (29/11/2026, o dono: "quero que a int dê pot de mana assim como a vit dá pot de vida; sem
   * tirar nada, apenas implementar isso"): × (1 + isto × INT) no que cada poção de mana devolve,
   * igual ao `vit.potionPerPoint` na de vida. O resto da INT (mana, regeneração, custo) fica.
   */
  int: { manaPotionPerPoint: 0.002 },

  /**
   * O peso da mana (D44, 26/11/2026; estudo em scripts/mana-sweep.ts). Custo da skill = conteúdo ×
   * escala × classe × (1 + por rank × (Potência − 1)) × (1 + por up × ups de adereço) × (1 −
   * Eficiência) ÷ (1 + corte por INT × INT): a skill melhorada gasta mais e a INT barateia (além de
   * dar mana e regeneração). Quem não é de INT paga em poção ou anda com o druida. Medido nos grupos
   * de calibração (Masmorras 90–490): poções de mana por corrida ~ guerreiro 9, paladino 3, caçador
   * 17 (9 com druida), assassino 20 (16 com druida), mago 2, padre 19; nenhuma skill barrada com
   * poção; o teto é a recarga de 1 s que a poção de mana divide com a de vida (~45 por corrida).
   */
  mana: {
    /**
     * 27/11/2026: subiu para 1,45 quando a VIT dava mana e voltou a 1,3 quando ela deixou de dar (o dono:
     * "a VIT é pra vida, como a INT é pra mana"). Com 1,3 as poções de mana por corrida do farm ficam as
     * de antes (scripts/mana-pressure.ts: guerreiro 18, padre 69, mago 51, druida 109, caçador 39,
     * assassino 38).
     */
    costScale: 1.3,
    costPerPotencyRank: 0.01,
    costPerMechanicUp: 0.02,
    costCutPerInt: 0.003,
    /**
     * Ajuste por classe (× no custo de todas as skills dela; sem a classe, 1). D45: o druida dá
     * mana ao grupo às custas da própria (a Canção não vale para ele) e gasta ×1,4 — ~14 poções
     * de mana por corrida, contra ~2 do mago. Acima de ×1,4 o druida como cura única perde no
     * limite as Masmorras do 110 ao 140 (a poção de mana toma a recarga da de vida).
     *
     * D143: o caçador desceu de ×0,89 para ×0,65. A mana dele não decide a luta: com poção no cinto
     * nenhuma skill fica barrada, e as corridas saem iguais com qualquer custo (4 grupos, as 37
     * Masmorras, 12 corridas sorteadas em cada: as mesmas vitórias, o mesmo tempo e o mesmo dano de
     * cada herói com ×0,89, ×0,65, ×0,55, ×0,45 e de graça). Ela só custava ouro, e quase o dobro da
     * do outro físico de dano: no grupo de 5 no limite (a medida do §13: guerreiro, padre, mago, caçador
     * e assassino, modo esperado) o caçador deixava em poção de 10,5% a 20,2% do ouro da corrida e o
     * assassino de 5,6% a 11,8%. Com ×0,65 o caçador deixa de 5,5% a 12,1%: a conta do assassino. No
     * mesmo grupo abaixo do limite, com rolagem, ele vai de 17%–41% para 10%–26% (o assassino deixa
     * de 11% a 21%). Abaixo de ×0,65 as poções do grupo saem da meta do §13 em mais Masmorras
     * (`sim/report.ts`): 8 das 37 ficam abaixo de 5% com ×0,65, e 14 com ×0,55.
     */
    classCost: { assassino: 0.86, cacador: 0.65, druida: 1.4 } as Partial<
      Record<string, number>
    >,
  },

  /** §5: ameaça. */
  threat: {
    /** O monstro troca de alvo quando alguém passa de 110% da ameaça do alvo atual. */
    switchAt: 1.1,
    /** Provocar põe a ameaça do tanque em 150% da maior da lista. */
    tauntTop: 1.5,
    /** A cura gera 0,5 × cura ÷ aliados vivos de ameaça, em todos os monstros engajados. */
    healShare: 0.5,
    /** "Segurar explosão": skill com multiplicador ≥ 300% espera se a ameaça passar de 80% da do tanque. */
    burstGuard: 0.8,
    /** A provocação que também protege o tanque sai como defesa abaixo desta vida, com 2+ monstros nele. */
    tauntDefendBelow: 0.7,
    burstMultiplierFrom: 3,
    /** D91: a provocação do tanque entra pronta em cada sala (a recarga dela não passa de sala). */
    tauntReadyOnRoom: true,
  },

  /** §5: poções. 1 por segundo, compartilhado entre vida e mana. */
  potions: {
    /**
     * Recarga de 1 s (o gabarito; D27). Até a D73 era uma só para vida e mana; desde 29/11/2026 cada
     * poção conta a sua (`cooldownRule`), e o tamanho no cinto manda (1/2/3 s).
     */
    cooldownMs: 1000,
    /**
     * D46: mana crítica primeiro. Abaixo desta mana a poção de mana passa na frente da de vida, se a
     * vida estiver acima de `hpAbove` (a vida segue antes na regra normal). Sem isso o herói que
     * apanha muito vive da poção de vida e a de mana nunca tem a vez (o caçador do Pandemonio, que
     * passou 30 s com a mana abaixo de 40% e a vida abaixo de 50%).
     */
    manaCritical: { mpBelow: 0.15, hpAbove: 0.35 },
    /**
     * A recarga da poção (29/11/2026, o dono: "a mana continua não sendo usada, mesmo abaixo do nível
     * configurado"). `compartilhada`: uma recarga para as duas (D27) e a vida primeiro, fora a mana
     * crítica (D46). `separada`: cada poção do cinto com a sua recarga. `alterna`: uma recarga só,
     * mas com vida e mana abaixo do limite elas se revezam (a vida crítica, abaixo de
     * `manaCritical.hpAbove`, bebe sempre).
     */
    // D73 (29/11/2026): o dono escolheu `separada` ("pode deixar os heróis mais fortes").
    cooldownRule: "separada" as "compartilhada" | "separada" | "alterna",
    /**
     * D35: 3 tamanhos no cinto, com a mesma cura por segundo: pequena 1× (recarga 1 s), média 2× (2 s) e
     * grande 3× (3 s); o preço segue o mesmo fator. O herói equipa um tamanho de vida e um de mana.
     */
    sizes: {
      pequena: { mult: 1, cooldownMs: 1000 },
      media: { mult: 2, cooldownMs: 2000 },
      grande: { mult: 3, cooldownMs: 3000 },
    },
    /**
     * Níveis das faixas: de 10 em 10 até o 100, depois a cada 50. O spec tinha 1, 20, 50, 100 e daí
     * a cada 50; o 10, o 35 e o 75 entraram na P29 (25/11/2026) porque no fim das faixas largas o
     * mago perdia o solo contra o chefe menor. Sem o descanso entre as salas (D40), o fim da faixa
     * 20–34 voltou a matar o mago solo na Caçada 30 (P86: recebe ~23/s, a poção cura ~13/s; no L35
     * a poção pula de 18 para 28 e ele vence). O dono escolheu as faixas de 10 em 10 (26/11/2026).
     * O preço da poção, o da munição e o iL do Comum do Mercador seguem as mesmas faixas.
     */
    tiers: [
      1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 150, 200, 250, 300, 350, 400,
      450, 500,
    ],
    /** Vida = 6% do HP do caçador de referência no nível do tier. */
    hpPctOfReference: 0.06,
    /** Mana = 4% da mana-base do mago no nível do tier. */
    mpPctOfMageBase: 0.04,
    /**
     * §10: preço = ⌈fração × ouroLacaio(tier)⌉, em todo tier. Do D30 ao D115 os tiers do 300 para
     * cima tinham um multiplicador (de 1,35 a 3,7), posto quando as poções de uma Masmorra do topo
     * custavam 1,9–3,9% do ouro da corrida. Depois da corrida sem descanso (D40), do grupo no limite
     * (D41) e das mecânicas de chefe da Fase 4, a mesma conta sem o multiplicador dá 7,0–8,4%, e com
     * ele dava 9–30%. D115 (08/12/2026): o multiplicador saiu.
     */
    hpPriceOfGold: 0.25,
    mpPriceOfGold: 0.3,
  },

  /** §7: habilidades. */
  skills: {
    gcdMs: 1000,
    potencyMax: 20,
    /** Teto de Potência por tier do herói (T1..T4). */
    potencyCapByTier: [5, 10, 15, 20],
    /** +5% no número principal por rank acima do 1. */
    potencyPerRank: 0.05,
    /** Em skill de apoio puro, cada rank dá −1% de recarga (o valor do buff não escala). */
    supportCooldownPerRank: 0.01,
    efficiencyMax: 5,
    efficiencyManaPerUp: 0.04,
    efficiencyCooldownPerUp: 0.03,
    mechanicMax: 5,
    /** Rank de Potência esperado no perfil de teste: 1 + 0,6·(J−1)/4. */
    referencePotencyPerJob: 0.15,
    /**
     * Cura inteligente (decisão do dono de 25/11/2026, D25): a skill de cura sai quando pelo menos esta
     * fração dela vai entrar (o resto seria cura desperdiçada no HP cheio). Na cura de grupo, a conta é
     * sobre a soma do grupo. Medido (P62): 0,3–0,35 é o platô; 0,5 já deixa morrer o dobro, 0,7 perde o trio.
     */
    healMinUseful: 0.3,
    /** A cura de alvo único vai no tanque primeiro quando ele precisa (D25). */
    healTankFirst: true,
    /**
     * Exceção à prioridade do tanque: um aliado abaixo desta fração do HP vem antes (0 = sem exceção).
     * Sem ela, na luta de chefe o tanque sempre precisa e a cura de alvo único nunca chega num DPS
     * (medido, P62: 48 corridas com morte em 148, contra 9 com 0,6; platô de 0,6 a 0,7).
     */
    healEmergencyBelow: 0.6,
    /**
     * A exceção só vale para quem está sem poção (decisões do dono de 25/11/2026, D26 e D27): sem nenhuma na
     * bolsa ou com a poção de vida em recarga (a de mana tem a recarga dela e não conta). Com uma poção pronta, o
     * tanque continua primeiro. Quem chega sem poção atrapalha a PT, e isso é de propósito.
     * "estoque" = só sem nenhuma na bolsa (a D26); "agora" = sem nenhuma ou em recarga (a D27);
     * "nenhum" = vale para todos (a P62 antes da D26).
     */
    healEmergencyPotionGate: "agora" as "estoque" | "agora" | "nenhum",
    /** Linha da exceção para quem ainda tem poção (0 = o tanque continua primeiro; D26). */
    healEmergencyWithPotionBelow: 0,
    /**
     * D135: a cura se prepara para o Golpe Pesado do chefe, que tem hora certa. Nestes segundos antes
     * dele, o tanque que o golpe deixaria com `healBusterGuardBelow` da vida ou menos passa à frente
     * do aliado em emergência (`healEmergencyBelow`; 0 segundos = não). Com os dois em emergência
     * grave, vai primeiro quem ficaria pior. Só vale com a vez do tanque (`healTankFirst`).
     * Medido em 100 corridas com guerreiro, padre, mago, caçador e assassino nas Masmorras 40, 60 e
     * 80: 95, 94 e 93 vitórias sem a regra; 100, 99 e 100 com 6 s e 0,2. Com 0 de margem (só o golpe
     * que mataria) nada muda; com 0,4 ou sem margem o mago do trio passa a cair no fim do jogo
     * (Masmorra 410: 87 → 84 e 83). Com 7 s ou mais a cura sai do mago do trio cedo demais (Masmorra
     * 110, 300 corridas: 288 → 275 vitórias).
     */
    healBusterGuardSeconds: 6,
    healBusterGuardBelow: 0.2,
    /**
     * D135, pronta e DESLIGADA: a cura contínua num aliado conta com o Golpe Pesado que cai nele
     * enquanto ela dura (o que ele tirar, ela repõe), e com isso fica no tanque mesmo com a vida dele
     * quase cheia. Ligada, fecha o bolso da D134 (Masmorra 80 com paladino, druida e caçador 4 níveis
     * abaixo, 100 corridas com 3, 4 e 5 heróis: 70, 42 e 33 vitórias → 98, 90 e 97). Fica desligada
     * porque muda o aperto: com ela esse trio vence o Chefe das Regiões 1 e 2 três níveis acima dele,
     * o que o D127 proíbe, e três compras do druida e do alquimista deixam de mudar a bateria do
     * `inert.test.ts`. Ligar pede regerar o aperto da Região, que é decisão do dono.
     */
    healHotBracesBuster: false,
    /**
     * D136: a cura não espera render (`healMinUseful`) no aliado que o golpe já anunciado pelo chefe
     * (Investida, Marca de Execução, Conjuração) deixaria com `healDoomedBelow` da vida ou menos, desde
     * que ela ainda cure alguma coisa. `false` = como era até o motor 50. A cura grande do padre só
     * "rende" no mago com menos de metade da vida, e ele entrava no golpe anunciado com 75% a 88% dela
     * (era ele a primeira queda de guerreiro, padre e mago nas Masmorras do fim). Medido nas 37
     * Masmorras no nível, 100 corridas cada: esse trio vence 94,9% sem a regra e 96,5%, 97,2% e 97,5%
     * com margem de 0, 0,05 e 0,1. Com 0,1 o grupo de cinco 4 níveis abaixo perde um pouco (82,3% →
     * 81,4%; com 0,05, 82,1%), e de 0,15 para cima a cura completa arranhões de quem aguentaria o
     * golpe e falta ao tanque (Masmorra 110, 200 corridas: 192 → 183 com 0,15 e 167 com 0,2).
     */
    healDoomedNoWait: true,
    healDoomedBelow: 0.05,
  },

  /**
   * §6: marcos de tier, todos pelo job (D51, 26/11/2026, pedido do dono: "habilidade é sempre job que
   * predomina"). T2 no job 20 (3ª skill), T3 no 40 (4ª e 5ª), T4 no 70 (6ª). Antes, T3 e T4 olhavam o
   * nível do herói (40 e 70).
   */
  /**
   * A build nova (Fase 3 do rework, GDD §8): 1 ponto por nível de job, gasto em rank de skill,
   * bifurcações e nós de trilha. Vale para as classes que já têm kit em `skills/v2`; as outras
   * seguem no bloco `skills` até a virada.
   */
  build: {
    /** Rank da skill: 1 a 10, 1 ponto por rank. */
    rankMax: 10,
    /** +6% no número principal por rank acima do 1 (dano, cura, escudo, contra-golpe). */
    rankPerPoint: 0.06,
    /**
     * Skill de apoio puro (só buff, debuff, provocação): +3% por rank no valor dos buffs e debuffs
     * dela. Metade do número de dano de propósito: o buff vale para o grupo inteiro. A duração e a
     * recarga não mudam com o rank (são as bifurcações e os nós que mexem nelas).
     */
    supportPerPoint: 0.03,
    /** A skill custa +2% de mana por rank acima do 1. */
    manaPerRank: 0.02,
    /** Bifurcações I e II: o rank que abre cada uma e o custo (A ou B, exclusivas). */
    forkRanks: [4, 8],
    forkCost: 3,
    /** Nó fundamental: 5 ranks de 1 ponto. */
    fundamentalRanks: 5,
    /** Nó notável: custo e os pontos na trilha que abrem cada um dos quatro. */
    notableCost: 5,
    notableGates: [0, 10, 20, 30],
    /** Nó especial: custo e porta. */
    specialCost: 10,
    specialGate: 25,
    /** Especialização final: custo, porta e job. O herói só tem uma. */
    finalCost: 10,
    finalGate: 40,
    finalJob: 70,
    /**
     * A terceira vaga de build (GDD §8, D149): o ouro que o Mestre cobra para abrir, uma vez por
     * classe. Preço fixo de propósito: é variedade de fim de jogo, não poder, e o ouro por hora do
     * herói sozinho vai de uns 140 mil no nível 100 a uns 700 mil no 500 (`ouro-hora.mts`).
     */
    extraSlotGold: 1_000_000,
  },

  tiers: { t2Job: 20, t3Job: 40, t4Job: 70 },

  /**
   * Redistribuir atributos ou skills no Mestre: a 1ª de cada é grátis e as próximas custam um valor fixo
   * (decisão do dono de 25/11/2026, D25; o spec cobrava 100 × nível ou × job).
   */
  respec: { fixedGold: 5000 },

  /** §2 e §13: experiência. */
  xp: {
    /** xpLacaio(m) = 6 + 2,5·m^1,3. */
    lacaioBase: 6,
    lacaioCoef: 2.5,
    lacaioExp: 1.3,
    /** Corrida padrão: 12 lacaios, 1 elite (×4), 1 chefe menor (×12). */
    runUnits: 28,
    /** Bônus de fim só com sucesso. */
    endBonus: 0.2,
    /** corridas(L) = 1,2 + 0,11·L. */
    runsBase: 1.2,
    runsPerLevel: 0.11,
    /** 30% do XP de nível também vai para o job. */
    jobShare: 0.3,
    /** Job: 0,42·J^3,5 + 50. */
    jobCoef: 0.42,
    jobExp: 3.5,
    jobBase: 50,
    /** Bônus de grupo (1 + 0,1·(n−1)), dividido igual. */
    groupBonusPerExtra: 0.1,
    /** Diferença de nível no XP. */
    diffFree: 5,
    diffPenaltyPerLevel: 0.06,
    diffFloor: 0.1,
    diffBonusPerLevel: 0.02,
    diffBonusMax: 0.2,
  },

  /** §13: multiplicador por tipo de DG (XP e ouro). */
  dungeonType: { cacada: 1, masmorra: 1.5, regional: 2 },

  /** §13: ouroLacaio(m) = 3 + 0,8·m^1,15. */
  gold: { base: 3, coef: 0.8, exp: 1.15 },

  /** Recompensas da corrida (§13, Fase 7). */
  rewards: {
    /** PT com mais que isto de diferença de nível: cada um pelo próprio Δ; senão, todos pela média (P66). */
    sharedDeltaSpread: 20,
    /**
     * O ouro de cada criatura leva a escala(n) do grupo, como o HP dela (P67). O spec só fala em
     * "arquétipo e tipo"; sem a escala, cada um de uma PT de 4 levaria 1/4 do ouro de quem caça sozinho.
     */
    goldPartyScale: true,
    /**
     * D130: na derrota fica esta parte do XP e do ouro dos abates (os itens e o minério ficam
     * inteiros). Até a D130 ficava tudo, menos o bônus de fim (D4), e a derrota só custava as
     * poções: o herói sozinho, que não vence a Masmorra recomendada em nenhum nível da janela dela,
     * tirava morrendo nela de 1,3 a 2,2 vezes o XP por hora da Caçada recomendada (173 de 189 casos de
     * classe e nível, do 40 ao 115) e mais ouro em 165. Com a metade, morrer rende menos que a Caçada
     * em 179 dos 189 e no máximo 11% a mais nos outros, clicando a cada corrida (a derrota desliga o
     * laço). Com 1 volta a regra de antes.
     */
    defeatShare: 0.5,
    /**
     * D131: o selo da Masmorra (D126) só segura o XP para o grupo que ela pede, este tanto de heróis
     * ou mais; com menos gente vale a regra da diferença de nível. A Masmorra conta como grupo de três
     * no XP (`partyScale.masmorraMin`) e quem a vence com menos gente só a vence bem acima do nível
     * dela. Com o selo, o guerreiro sozinho tirava de 1,5 a 2,8 vezes o XP por hora da Caçada
     * recomendada de 16 a 19 níveis acima das Masmorras 40, 140, 190 e 340, mais por cabeça do que
     * um trio na mesma Masmorra, e a dupla com tanque, de 1,3 a 2,2 vezes na Masmorra 40. Sem o selo,
     * de 0,3 a 0,9 vez. Com 2 o selo volta a valer para a dupla; com 1, a regra de antes. O dono
     * confirmou a linha em três em 18/12/2026 ("Dupla perde também").
     */
    sealMinParty: 3,
    /**
     * D142: o rateio das poções. Em grupo, quem bebeu menos que a parte dele paga a diferença a quem
     * bebeu mais (`potionShares`), e isto é o teto do que cada um põe: a fração do ouro que a corrida
     * pagou a ele. Com 0 não há rateio.
     *
     * Sem o rateio, a poção era a conta de quem cura sozinho: no trio de guerreiro, padre e mago
     * abaixo do limite (37 Masmorras, 20 corridas sorteadas em cada, só as vitórias), o padre deixava
     * em poção de 37% a 61% do ouro da corrida até a Masmorra 290, o guerreiro de 10% a 23% e o mago,
     * de 2% a 13% da 110 em diante. Com o rateio os três deixam o mesmo: de 15% a 29% da 110 em diante
     * e de 25% a 40% nas Masmorras 40 a 90. O grupo não gasta menos: a conta só deixa de cair num herói.
     * O teto segura o grupo de níveis desiguais e a corrida de conta muito alta: bateu para o mago em
     * 24 das 712 vitórias desse trio, em 34 das 740 do grupo de 4 (com o caçador) e em 20 das 740 do
     * grupo de 5 (com o assassino), e em nenhuma das 740 do grupo de 5 com padre e druida.
     */
    potionShareCap: 0.25,
  },

  /** §13: drops. Chance de item por criatura e a raridade que sai (as chances somam 1). */
  loot: {
    sources: {
      lacaio: {
        chance: 0.06,
        perPlayer: false,
        rarity: { comum: 0.7, incomum: 0.25, raro: 0.05 },
      },
      elite: {
        chance: 0.3,
        perPlayer: false,
        rarity: { comum: 0.4, incomum: 0.4, raro: 0.18, epico: 0.02 },
      },
      chefeMenor: {
        chance: 1,
        perPlayer: false,
        rarity: { incomum: 0.5, raro: 0.42, epico: 0.08 },
      },
      chefe: {
        chance: 1,
        perPlayer: true,
        rarity: { raro: 0.7, epico: 0.27, lendario: 0.03 },
      },
      regional: {
        chance: 1,
        perPlayer: true,
        rarity: { epico: 0.85, lendario: 0.15 },
      },
    },
    /** Minério da região por sala vencida, para cada herói vivo no fim da sala (P69: o spec não dá a quantidade). */
    oresPerRoom: 1,
    /** A Pedra de Proteção cai do chefe de masmorra: 5% para cada herói vivo no abate. */
    protectionStoneChance: 0.05,
    /**
     * Caçada com 4 e 5 (27/11/2026, pedido do dono: "a caçada deve crescer a partir do 4º player"): a
     * partir de `huntGroupFrom` heróis, o drop de lacaio, elite e chefe menor cresce na proporção do
     * grupo sobre o trio (n ÷ `huntDropBase`) e cada item tem `huntLegendary[n]` de chance de sair
     * Lendário (o resto da tabela encolhe junto). O XP e o ouro já crescem com a escala(n) do grupo; a
     * vida e o golpe, pela escala(n) e pelo aperto de cada tamanho (`DungeonEdge.party`).
     */
    huntGroupFrom: 4,
    huntDropBase: 3,
    huntLegendary: { 4: 0.01, 5: 0.02 } as Record<number, number>,
    /**
     * Masmorra com 4 e 5 (27/11/2026, pedido do dono: "quanto mais player, maior chance; vamos fazer
     * isso pras masmorras também"): o item do chefe da Masmorra sai Lendário com esta chance (o resto da
     * tabela encolhe na proporção); até o trio, os 3% da fonte `chefe`. A Caçada e o chefe de Região
     * seguem como estão.
     */
    masmorraLegendary: { 4: 0.04, 5: 0.05 } as Record<number, number>,
    /**
     * O Lendário que cai (run/loot.ts `rollLegendary`). Em `sharedLegendaryShare`, a Coroa do Mentor,
     * de qualquer classe ("1 em cada 5", 27/11/2026). No resto (D70, 28/11/2026, pedido do dono: "vamos
     * igualar e dar prioridade de drop pra item que o herói pode usar"), uma das 30 bases do jogo, todas
     * com peso 1 e as que a classe de quem dropou usa sem penalidade com `legendaryUsableWeight`. Até o
     * D70, a fatia dos lendários com nome caía por cima da base deles, e as 6 armas sem nome saíam 5,5×
     * menos (1 em 160 contra 1 em 29). Numa base que tem lendário com nome, ele vem com o nome em
     * `namedInBase` das vezes (perto dos 82% de antes no cajado). O perk vem sempre para a classe de
     * quem dropou ("se o amigo quiser, trocam pelo Banqueiro").
     */
    sharedLegendaryShare: 0.2,
    namedInBase: 0.8,
    // 60% a mais no que a classe usa (o dono achou 2 muito: "os amigos podem trocar itens").
    legendaryUsableWeight: 1.6,
  },

  /**
   * O perk dos lendários no Ferreiro (27/11/2026, pedido do dono; items/perks.ts): rolar o perk custa
   * `rerollEssence`; desmontar um lendário dá `dismantleEssence` (o §10 dava 1). A Essência é o que
   * sai de desmontar lendário. Desde a D68 o lendário tem 1 perk: o 2º só na Arma Suprema.
   */
  legendaryPerks: {
    rerollEssence: 1,
    maxPerks: 1,
    dismantleEssence: 2,
  },

  /**
   * D68 Arma Suprema (27/11/2026; items/supreme.ts): `inputs` armas Lendárias da mesma família e do
   * mesmo iL viram uma; `power` é o a mais no dano base da arma (sorteado de `min` a `max`, em
   * passos de `step`: média 15%); `maxPerks` perks. Desmontar e vender valem as lendárias que a
   * forja daquela arma consumiu (`supremeWorth`).
   *
   * D111 (04/12/2026): a receita desceu de 5 para 3. Juntar 5 iguais pedia de 138 a 169 lendários
   * (29 a 35 h de chefe de Região em grupo de 5) e prendia o herói a uma família de arma; com 3 são
   * de 83 a 101 (17 a 21 h). A arma forjada guarda quantas entraram (`supreme.inputs` no item); a
   * que não tem o campo é de antes e vale `legacyInputs`.
   */
  supreme: {
    inputs: 3,
    legacyInputs: 5,
    power: { min: 0.1, max: 0.2, step: 0.01 },
    maxPerks: 2,
    /**
     * O refino da Suprema (27/11/2026, o dono: "o refino maior entre as armas consumidas deve ser
     * levado para a suprema, mas com uma punição de 30%: +10 volta pra +7"): o maior das armas da
     * forja × isto, para baixo. Na escada de 20 (D158), +20 → +14.
     */
    refineKeep: 0.7,
  },
  /**
   * D112 "Escolher o melhor sozinho" pelo objetivo da build (items/autoequip.ts). Cada candidato
   * passa por uma luta de prova de `seconds` no modo esperado, contra um chefe do nível do herói
   * que bate, com barra de Postura e um lacaio parado ao lado; a nota é a soma dos pesos do objetivo
   * sobre o que a luta mediu, cada medida dividida pela do equipamento de agora.
   * - `fire`: o fogo do chefe, em fração das linhas do monstro do nível (`monsters.row`): golpe
   *   físico por segundo (× `menorHit`), pulso mágico a cada 5 s (× `pulse`) e uma maldição
   *   mágica de 6 s a cada 10 s (× `pulse` por segundo). O herói luta sem poção de vida (a de mana
   *   ele tem). Medido em 04/12/2026 em nove níveis do 5 ao 500: com este fogo nenhuma build de
   *   referência cai nos 30 s e só o Arcanista termina abaixo de 40% da vida (20% a 37%). Com
   *   0,25 / 0,1 / 0,02 ele caía aos 20 s, e a taxa de dano de quem morre mais cedo ou mais tarde
   *   não se compara. Quem cai mesmo assim perde o dano do resto da janela: a conta divide pelos
   *   `seconds`, não pelo tempo de luta.
   * - `sideTarget`: quanto vale o dano no lacaio ao lado. É nele que a área e o alcance da arma
   *   aparecem; contado inteiro, a lança do tanque valia +39% de dano. Metade: sala cheia e chefe
   *   sozinho dividem o jogo.
   * - `ward`: a medida de cura. Quem cura entra com `patients` guerreiros de referência sem
   *   skill, em `startHp` da vida, e o chefe não bate. A janela é curta de propósito: em 15 s os
   *   feridos enchiam nos níveis altos e a cura melhor não aparecia (a arma 20 níveis acima rendia
   *   +0,4% a +2,4% no nível 500; em `seconds` rende os +3,6% que ela tem). O escudo posto no
   *   aliado não entra: sem golpe não há o que ele segure.
   * - `maxPerSlot`: quantos candidatos por espaço entram na conta, os de maior nível de item. É o
   *   teto do custo: a mochila não tem limite e cada candidato custa uma luta (3 a 7 ms).
   * - `pair` (D119): a arma que deixaria a mão secundária vazia é medida também com a mão
   *   secundária da mochila que combina com ela. Sem isso o tanque de arma de duas mãos nunca era
   *   avisado da espada com escudo da mochila: a espada sozinha perde da arma dele (nota 0,95 a
   *   1,00) e o par ganha (1,10 a 1,39). Entram as `weapons` armas de melhor nota sozinhas, entre
   *   as que têm par na mochila, cada uma com até `offhands` mãos secundárias (a de maior nível de
   *   item de cada tipo primeiro): no máximo `weapons × offhands` lutas a mais.
   * - `goals`: os pesos de cada objetivo; somam 1.
   */
  autoEquip: {
    seconds: 30,
    fire: { hit: 0.12, pulse: 0.05, curse: 0.01 },
    sideTarget: 0.5,
    ward: { patients: 4, startHp: 0.05, seconds: 10 },
    maxPerSlot: 12,
    pair: { weapons: 3, offhands: 3 },
    goals: {
      dano: { dano: 0.85, aguentar: 0.15, ameaca: 0, cura: 0, impacto: 0 },
      aguentar: { dano: 0, aguentar: 0.7, ameaca: 0.3, cura: 0, impacto: 0 },
      curar: { dano: 0, aguentar: 0.3, ameaca: 0, cura: 0.7, impacto: 0 },
      quebrar: { dano: 0.35, aguentar: 0.15, ameaca: 0, cura: 0, impacto: 0.5 },
    },
  },

  /**
   * Reforjar com travas (D159, 22/12/2026, o dono: "se o player quiser rolar só 1 status, ele locka os
   * outros dois; quanto mais atributos lockados no reroll, mais caro é a tentativa"): sorteia de novo
   * os afixos soltos da peça e mantém os travados. O ouro é `gold` × o ouro de um lacaio do nível do
   * item × `lockGrowth` por trava. Tomou o lugar do Reencantar (D104), que dobrava o preço a cada
   * troca na mesma peça e parava na 12ª: aqui o preço é só o das travas, sem contagem e sem teto.
   *
   * Por que 3: acertar os três afixos que se quer numa arma de 18 possíveis, travando cada um que
   * sai, custa em média 4.800 lacaios (umas 7 horas de caçada sozinho no nível 500), na ordem do
   * que custa o +20 da mesma peça.
   */
  reforge: { gold: 30, ore: 5, lockGrowth: 3 },

  /**
   * O afixo Roubo de vida (Fase 6, D104): `ofDamage` do dano que o herói causa vira vida, mas no
   * máximo a taxa do afixo (fração da vida máxima por segundo). A taxa enche um balde que guarda
   * `bucketSeconds` dela, para a arma lenta (um golpe grande a cada 2 s) não perder o que a rápida
   * aproveita. O traço do Guerreiro e o roubo de vida das skills não passam por aqui.
   */
  gearLeech: { ofDamage: 0.02, bucketSeconds: 3 },

  /** §10: Mercador. */
  merchant: {
    /** Equipamento Comum do tier: 20 × ouroLacaio(iL). */
    commonItemOfGold: 20,
    /** Compra itens por 10% do preço base; o preço base sobe com a raridade como o desmontar (P53). */
    buyBackPct: 0.1,
    rarityPrice: { comum: 1, incomum: 2, raro: 4, epico: 8, lendario: 16 },
    /** Munição em pacotes de 100: a comum custa ⌈0,5 × ouroLacaio(tier)⌉ o pacote; afiada ×2, rúnica ×4 (P15). */
    ammoPack: 100,
    ammoPackOfGold: 0.5,
    ammoGradeMult: { comum: 1, afiada: 2, runica: 4 },
  },

  /** §10: Banqueiro. */
  bank: {
    // O cofre de itens não tem limite desde 27/11/2026 (sem espaços nem expansão).
    /** Transferência: 2% no ouro (mínimo 1); por item, 5 × ouroLacaio(iL). */
    goldFeePct: 0.02,
    goldFeeMin: 1,
    itemFeeOfGold: 5,
    /** Item com refino a partir deste pede confirmação dupla. */
    confirmRefineFrom: 14,
  },

  /**
   * §11.2: escala(n) = 1 + 0,75·(n−1); a Masmorra usa n mínimo de 3. `maxParty` é o teto do grupo em
   * toda DG (o catálogo lê daqui; os grupos do servidor seguem o catálogo).
   */
  partyScale: { perExtra: 0.75, masmorraMin: 3, maxParty: 5 },

  /** §11.1: arquétipos (multiplicadores sobre N(m) e K(m)). */
  archetypes: {
    lacaio: {
      hit: 0.8,
      flee: 0.4,
      critRes: 0.6,
      def: 0.25,
      mdef: 0.2,
      aps: 0.5,
      xp: 1,
    },
    elite: {
      hit: 1.0,
      flee: 0.5,
      critRes: 0.8,
      def: 0.4,
      mdef: 0.3,
      aps: 0.55,
      xp: 4,
    },
    chefeMenor: {
      hit: 1.3,
      flee: 0.3,
      critRes: 1.0,
      def: 0.5,
      mdef: 0.4,
      aps: 0.5,
      xp: 12,
    },
    chefe: {
      hit: 1.3,
      flee: 0.3,
      critRes: 1.0,
      def: 0.5,
      mdef: 0.4,
      aps: 0.5,
      xp: 25,
    },
    regional: {
      hit: 1.3,
      flee: 0.3,
      critRes: 1.0,
      def: 0.5,
      mdef: 0.4,
      aps: 0.5,
      xp: 60,
    },
  },

  /** §11.2: HP e golpes gerados dos perfis de referência. */
  monsters: {
    /**
     * Os números do spec (decisão do dono de 25/11/2026, D22): a D18 (9 s e 1,6×, para as salas durarem
     * 25–40 s) saiu, porque o jogo não se balanceia por tempo (D21).
     */
    lacaioHpSeconds: 3,
    eliteHpMult: 4,
    /** D17: na Caçada, o golpe de lacaio e elite × isto (solo / dupla); os lacaios batem igual para 1 ou 4. */
    huntHitMult: { solo: 0.5, duo: 0.75 },
    /**
     * Nas salas de Masmorra e Região, o golpe do lacaio e o da elite × isto (o da Invocação não muda).
     * Fica no do spec (×1): subir o golpe não faz a sala sem tanque matar sem matar também a PT
     * completa, porque nas salas os DPS tiram os lacaios do tanque (P72, medido em 25/11/2026).
     */
    groupHitMult: { lacaio: 1, elite: 1 },
    menorHpSeconds: 25,
    masmorraHpSeconds: 80,
    masmorraHpDivisor: 3.25,
    /** Golpe bruto do lacaio = 6% × HP_caç / (1 − RF_caç). */
    lacaioHitPct: 0.06,
    eliteHitMult: 1.8,
    menorHitPct: 0.1,
    /** Chefe de masmorra: 12% × HP_tanque / (1 − RF_tanque), 0,5 ataque/s. */
    bossHitPct: 0.12,
    /** Golpe Pesado = 3 × golpe, certeiro, a cada 15 s, aviso de 1,5 s. */
    busterEverySeconds: 15,
    busterMult: 3,
    warningSeconds: 1.5,
    /** Pulso Sombrio = 22% × HP_caç / (1 − RM_caç), mágico, em todos, a cada 12 s. */
    pulsePct: 0.22,
    pulseEverySeconds: 12,
    /**
     * D63 (27/11/2026, o dono: o tanque e o suporte de outra build "não servem pra grupo, na masmorra
     * em que ele será necessário"): o chefe de Região cobra o tanque. O Golpe Pesado vale 5× o golpe
     * (o da Masmorra, 3×): ~60% da vida efetiva do tanque de referência, e o tanque com bem menos que
     * isso cai nele de vida cheia, sem cura que salve; o Pulso cai 20%. O aperto (gen-edge) põe os 4 do
     * limite de volta na beira. Na Masmorra o farm abaixo do limite já cobra o papel; com 5 no limite
     * a composição pesa menos (D53).
     */
    regionalBusterMult: 5,
    regionalPulseMult: 0.8,
    /**
     * D67 (27/11/2026, o dono: "fechar o 600 nenhuma comp, nem com os melhores conjuntos de build, deve
     * conseguir"): acima do teto do herói (501–600) os monstros crescem no ritmo do 400→500 elevado a
     * este expoente. 1 = o mesmo ritmo; acima de 1, o fim de jogo fica mais íngreme a cada nível. Não
     * mexe em nada do 500 para baixo. Medido em 27/11/2026 (scripts/endgame-search.ts): com 1, 161
     * composições fechavam o 600 com 2 perks em todo item; com 2, nenhuma das 200 mais fortes vencia em
     * 20 mil corridas com rolagem. Fica em 1 (o ritmo de sempre) enquanto o fim de jogo vai até o 1000
     * e as medições mostram até onde os heróis chegam.
     */
    endgameGrowth: 1,
    /**
     * Cataclismo: dano verdadeiro em cada herói a cada 2 s, em fração do HP máx. O primeiro pulso tira
     * 40% e cada pulso seguinte `cataclysmGrowthPct` a mais (D89, 03/12/2026, o dono: "corrida de uma
     * hora? o boss não tem mais cataclisma?"): com 0,1 o sétimo pulso tira 100%, 12 s depois do
     * primeiro, e ninguém cura por cima. Fixo em 40%, quem curava 20% da própria vida por segundo no
     * equipamento do topo vivia dentro dele: o Padre vencia a Caçada 930 em 87 minutos, com 970 pulsos.
     */
    cataclysmAtSeconds: 150,
    menorCataclysmAtSeconds: 120,
    cataclysmPct: 0.4,
    cataclysmGrowthPct: 0.1,
    cataclysmEverySeconds: 2,
    /**
     * D41: o aperto do limite, por tipo de DG, sobre a vida e o golpe (lacaio, elite, chefe e pulso)
     * de todo monstro. 1 = os números do spec contra o perfil do limite.
     */
    limitHp: { cacada: 1, masmorra: 1, regional: 1 },
    limitHit: { cacada: 1, masmorra: 1, regional: 1 },
  },

  /** §12.3: mecânicas de chefe por faixa de nível (entram junto com as respostas dos tiers). */
  bossMechanics: {
    /**
     * Maldição até a D71: a cada 20 s, um não tanque perde 3% do HP máx./s até ser purificado (máx.
     * 15 s), dano verdadeiro. Com `variants: false` é a de todo chefe (a comparação de
     * scripts/boss-pressure.ts).
     */
    curseFrom: 40,
    curse: { everySeconds: 20, pctPerSecond: 0.03, maxSeconds: 15 },
    /**
     * D71 (28/11/2026, o dono: "o único golpe que tá importando é o golpe pesado… buff no dano mágico
     * em área e do dano por segundo… isso deve pesar em heróis abaixo da referência do nível… variações
     * de Bosses… assim desafiamos todos os tipos de defesas"). Cada chefe de Masmorra e de Região tem
     * uma variação (dungeons/catalog.ts): arcano (Pulso e Maldição mágicos, MDEF), sanguinário (Talho
     * físico em todos e Sangramento em 2 não tanques, DEF) e peçonhento (Talho e Veneno no grupo todo,
     * DEF). O DoT deixa de ser fração da vida: é golpe bruto por segundo, `pct` × a vida efetiva do
     * caçador de referência do nível (contra MDEF no mágico, DEF no físico), × o aperto da DG — quem
     * tem menos defesa ou nível que a referência perde mais. false = todo chefe arcano, com a Maldição
     * e o Pulso de antes.
     */
    variants: true,
    /** D71: o Pulso (e o Talho) × isto. */
    pulseMult: 1.25,
    dots: {
      arcano: { kind: "maldicao", magic: true, pct: 0.04, everySeconds: 16, maxSeconds: 12, targets: 1 },
      sanguinario: { kind: "sangramento", magic: false, pct: 0.03, everySeconds: 16, maxSeconds: 12, targets: 2 },
      peconhento: { kind: "veneno", magic: false, pct: 0.015, everySeconds: 18, maxSeconds: 14, targets: "grupo" },
    },
    /**
     * Invocação: a cada N s, `count` lacaios do nível do chefe (por tamanho do grupo). D71: `hunt` —
     * nascem mirando os não tanques; `priority` — os heróis de dano atacam os invocados primeiro (era
     * 2 a cada 30 s, no tanque, e ninguém batia neles: só a área matava).
     */
    summonFrom: 70,
    summon: {
      everySeconds: 30,
      count: 2,
      countBySize: { 4: 3, 5: 3 } as Record<number, number>,
      /**
       * A vida do invocado em fração da do lacaio da sala (que é feita para o grupo inteiro bater): com
       * os heróis de dano trocando de alvo, 0,25 já levava o trio de farm a 69% e o nível −5 da Região
       * a 9% (scripts/boss-pressure.ts, 28/11/2026); 0,15 a cada 30 s deixa o farm em ~9 em 10.
       */
      hpMult: 0.15,
      hunt: true,
      priority: true,
    },
    /** Drenar Mana: a cada 25 s, conjuradores perdem 3% da MP máx./s por 6 s. */
    drainFrom: 100,
    manaDrain: { everySeconds: 25, pctPerSecond: 0.03, durationSeconds: 6 },
    /** Investida: a cada 20 s, 1,5× o golpe num não tanque sorteado. */
    chargeFrom: 100,
    /** D16: 1,5× o golpe do CHEFE MENOR (calibrado no caçador); o do chefe, calibrado no tanque, matava num golpe. */
    charge: { everySeconds: 20, mult: 1.5 },
    /** Fases: a 50%, +20% de dano e intervalos −15%. */
    phaseFrom: 150,
    phase: { at: 0.5, damageMult: 1.2, intervalMult: 0.85 },
    /** Chefe de Região, fase 3 a 25%: 10% do HP máx. a cada 5 s até o fim. */
    regionalFinal: { at: 0.25, pct: 0.1, everySeconds: 5 },
    /**
     * Fase 4 do rework (D97): quatro mecânicas novas nos chefes de Masmorra e de Região, cada uma com
     * mais de uma saída (GDD §9). Todas avisam antes, e a Postura quebrada cancela a Marca e a
     * Conjuração.
     *
     * Marca de Execução: a cada 26 s o chefe marca um não tanque; 3 s depois, 3,5× o golpe do CHEFE
     * MENOR nele (como a Investida, D16: o golpe do chefe é calibrado no tanque). Medido no limite
     * (04/12/2026): com 2,5× tirava de 14% a 41% da vida do marcado, menos que um Pulso no mago; com
     * 4× tirava perto de dois terços da vida do mago e, nas 40 corridas com rolagem do trio de farm
     * da Masmorra 290 com o golpe em ×1,0, estava em 16 das 20 primeiras quedas (o trio vencia 20
     * de 40); com 3× sumia das quedas (0 em 8); com 3,5× fica em 6 de 12 e o trio vence 28. Saídas:
     * interceptar (Devoção), escudo ou cura no marcado (a cura se adianta ao aviso), a defesa de
     * quem foi marcado.
     */
    executionFrom: 70,
    execution: { everySeconds: 26, delaySeconds: 3, mult: 3.5 },
    /**
     * Conjuração: a cada 38 s o chefe prepara por 4 s; se terminar, 1,25× o Pulso (ou o Talho, no
     * chefe físico) em todo o grupo. 38 e não 40: com 40 toda Conjuração caía no mesmo segundo de
     * uma Investida (a cada 20 s). 1,25 e não 1,8 nem 1,5: com 1,8 ela tirava de 66% a 81% da vida
     * do mago no limite; com 1,5, nas 40 corridas com rolagem do trio de farm da Masmorra 490 com o
     * golpe em ×1,0, a primeira queda era do mago em 30 e a Conjuração estava em 26 delas (o trio
     * vencia 17 de 40; com 1,25 vence 28, e as quedas se dividem entre Marca, Talho, Investida e
     * Conjuração). Saídas: quebrar a Postura na janela, proteger o grupo (a Barreira Divina sobe no
     * aviso dela), curar.
     */
    conjureFrom: 100,
    conjure: { everySeconds: 38, castSeconds: 4, mult: 1.25 },
    /**
     * Um golpe grande de cada vez: no chefe que tem Marca ou Conjuração, o Pulso (ou Talho), a
     * Investida, a Marca e a Conjuração caem com pelo menos estes segundos entre um e outro, e nada
     * disso cai enquanto ele conjura. Quem ainda não avisou espera; quem já avisou cai como avisou. Sem a folga os
     * golpes se somavam no mesmo segundo: Talho + Marca tiravam 96% da vida do mago do trio de farm
     * na Masmorra 290, e Conjuração, Marca e Talho em três segundos seguidos, 112% da do mago na
     * Região 100 (04/12/2026). Com ela a cura e a poção têm onde entrar.
     */
    lullSeconds: 3,
    /**
     * A IA só trata a Conjuração como "chefe preparando golpe" no herói de quem ela tiraria esta
     * fração da vida máxima: com ela valendo para todos, o tanque gastava a Muralha no preparo e
     * ficava sem ela no Golpe Pesado (o mago do trio de farm caía aos 221 s na Masmorra 490 com
     * qualquer tamanho de Conjuração, e não caía sem ela; 04/12/2026).
     */
    conjureReactPct: 0.15,
    /**
     * Carapaça: o chefe sofre 25% a menos até a Postura quebrar pela primeira vez. Com os 40% do
     * desenho, quem não investe na quebra passava 67% mais tempo na primeira metade da vida do chefe
     * (a barra enche com o dano que entra) e o trio de farm ia de 167 s para 222 s na Masmorra 190 e
     * a 418 s na 490 (04/12/2026): a luta só ficava mais longa. Com 25% são ~17% a mais para quem só
     * bate, e quem quebra cedo recupera quase tudo.
     */
    armorFrom: 150,
    armor: { reduction: 0.25 },
    /**
     * Peste: a cada 18 s, uma camada num herói (quem já a carrega recebe mais uma, até 5); cada
     * camada tira `pct` × a vida efetiva do caçador de referência por segundo (como os DoTs da D71)
     * por 14 s e, se acabar sem ser purificada, pula para o próximo herói vivo com as camadas.
     * Saídas: purificar (ela some), sustentar a cura.
     */
    plagueFrom: 200,
    plague: {
      everySeconds: 18,
      seconds: 14,
      pct: 0.015,
      maxStacks: 5,
      magic: true,
    },
  },

  /**
   * A corrida não tem teto de tempo (decisão do dono de 25/11/2026, D21): dura até todos os heróis
   * caírem ou todos os monstros morrerem. Sem descanso entre as salas (D40, 25/11/2026, no lugar da
   * pausa até 90% da P57): a próxima sala começa na hora, com o que sobrou de vida e mana.
   */
  runs: {
    /**
     * Trava técnica do simulador contra laço infinito (24 h de luta simulada). Não é regra de jogo:
     * nenhuma luta real chega perto; se chegar, é defeito e a corrida volta como "travada".
     */
    engineGuardSeconds: 86_400,
  },

  /** §9: equipamento. */
  items: {
    /** Arma: 12 + 2,4·iL, × família × raridade × refino. */
    weaponBase: 12,
    weaponPerIlvl: 2.4,
    /** Armadura por peça: (4 + iL) × slot × peso; MDEF (2 + 0,6·iL) × slot × pesoM. */
    armorDefBase: 4,
    armorDefPerIlvl: 1,
    armorMdefBase: 2,
    armorMdefPerIlvl: 0.6,
    /** Escudo: DEF 6 + 1,6·iL, bloqueio de 10%. */
    shieldDefBase: 6,
    shieldDefPerIlvl: 1.6,
    /**
     * Focus: +30% da base da arma como MATQ (só com arma mágica de 1 mão). Era 45% até o motor 32:
     * cetro + focus igualava o cajado no número (1,60) e ainda levava a recarga do cetro e uma peça a
     * mais de afixos; medido no herói do limite, dava de 10% a 14% a mais de dano que o cajado em toda
     * classe de magia (D79). Com 30% os dois empatam no dano e cada um fica com o que é seu: o cajado
     * com a Canalização, o cetro com a recarga, os afixos da segunda peça e a opção do escudo.
     */
    focusMatkOfBase: 0.3,
    /**
     * Aljava: +15% nos tiros. Vale no golpe básico de arco e besta de qualquer classe e nas skills de
     * quem atira (`ClassDef.shots`: o Caçador); nas skills das outras classes, que não são tiros, não
     * vale (D79; até o motor 32 valia em tudo, e o Assassino de arco passava o de katar em 15% a 18%).
     * O "+100 de capacidade de munição" do §9.2 não existe: munição é contador da conta, sem limite,
     * como a poção (D36), e o número saiu daqui (D75).
     */
    quiverAtk: 0.15,
    /**
     * Fase 2 do rework (D79): o que a skill física lê da arma. Até o motor 32 a skill lia o `atk` da
     * família, o mesmo número do golpe básico; como a tabela de famílias empata o golpe básico por
     * segundo (`atk × aps`), a arma lenta empatava no básico e ganhava até 81% na skill, e a adaga era
     * a pior arma de toda classe que a usa (medido: scripts/weapon-table.ts). É a normalização que o
     * World of Warcraft fez nos ataques instantâneos no patch 1.8. Agora a skill usa um fator por
     * empunhadura, igual para todas as famílias da mesma empunhadura, e o `atk` da família vira o
     * Golpe: vale só no golpe básico. Arma mágica (cajado, cetro) segue com o `atk` dela na skill
     * física: o que ela dá é MATQ.
     */
    wield: {
      /** Corpo a corpo de duas mãos (katar, lança, machado, martelo, bastão). */
      twoHanded: 1.3,
      /**
       * Arco e besta na mão de quem atira nas skills (`ClassDef.shots`: o Caçador); com aljava,
       * × (1 + `quiverAtk`). Na mão das outras classes a skill não é tiro e lê `oneHanded`.
       */
      ranged: 1.2,
      /** Corpo a corpo de uma mão, sozinha ou com escudo; com punhal, × (1 + `offDaggerAtk`). */
      oneHanded: 1,
    },
    /**
     * Arco ou besta sem munição nenhuma (D75): o tiro improvisado perde esta fração do ATQ da arma.
     * No Tibia quem fica sem flecha bate de punho; aqui o herói continua atirando, bem mais fraco,
     * para a corrida esquecida não virar derrota certa.
     */
    noAmmoPenalty: 0.5,
    /**
     * Flechas comuns do caçador recém-criado (D75). Eram 100 quando a luta não conferia o estoque; a
     * primeira Caçada gasta ~61 (medido, 20 sementes), então 100 acabavam no meio da segunda corrida.
     * 500 dão ~8 corridas, o tempo de o jogador conhecer o Mercador (no L1 o pacote de 100 custa 2 de
     * ouro e a corrida rende ~110).
     */
    starterAmmo: 500,
    /**
     * Afixo "Resistência a efeitos" (§9.5; 02/12/2026): a Maldição, o Sangramento, o Veneno e o Drenar
     * Mana do chefe duram esta fração a menos no herói que veste o afixo; a soma das peças para aqui.
     * Colar e anel juntos chegam a ~24% (Lendário, rolagem no topo): o teto é só trava.
     */
    effectResCap: 0.5,
    /**
     * Punhal (mão esquerda do Assassino, 27/11/2026): +15% no fator de skill da arma corpo a corpo de
     * 1 mão. Até o motor 32 eram +15% no ATQ da arma, golpe básico e skill; desde a D79 o punhal
     * também bate: a cada `offDaggerEvery` golpes básicos que acertam, a segunda lâmina dá um golpe
     * de `offDaggerHit` do básico (em média +20% no golpe básico, e mais golpes para o que conta
     * golpe).
     */
    offDaggerAtk: 0.15,
    offDaggerEvery: 2,
    offDaggerHit: 0.4,
    /**
     * Armadura um peso acima do da classe (27/11/2026): cada peça tira 4% da velocidade de ataque e
     * 4% do corte de recarga das habilidades (a armadura pesada atrapalha o golpe e a magia).
     */
    overweightHaste: 0.04,
    overweightCooldown: 0.04,
    /**
     * E tira 7,5% do MATQ por peça (a magia e a cura sofrem com a armadura pesada). Ligado em
     * 27/11/2026: o druida de cetro e escudo em armadura pesada (um peso acima) caçava sozinho mais
     * longe e curava o grupo igual (scripts/group-builds.ts). Medido: com 5% por peça o grupo quase não
     * sente; com 7,5% (−30% com as 4 peças) ele cura menos — farm do paladino com ele 31/37, Região
     * como cura única 4/10 (natural: 37/37 e 10/10); com 10%, castigo. As referências vestem o peso
     * natural: a calibração não muda.
     */
    overweightMatk: 0.075,
    /** Requisito: nível ≥ iL − 5. */
    requirementSlack: 5,
    /** Afixo de atributo: 1 + iL/40; Precisão, Fuga e crítico: 2 × isso. */
    attrAffixBase: 1,
    attrAffixIlvlDiv: 40,
    ratingAffixMult: 2,
    /** Rolagem dos afixos: ±20% do valor indicado. */
    affixRoll: 0.2,
    /**
     * D64 (27/11/2026, o dono: "por que um épico é mais fraco que um raro? o valor de VIT veio muito
     * pior"): a raridade sobe a faixa do sorteio do afixo. Atributo e rating: raro 80–120% do
     * indicado, épico 90–130%, lendário 100–140%; afixo de %: a faixa da tabela × (1 + desvio). O nível
     * do item continua mandando (o raro 30 níveis acima tende a ganhar do épico velho); no mesmo nível
     * o épico nunca sai no chão do raro.
     */
    affixRarityShift: {
      comum: 0,
      incomum: 0,
      raro: 0,
      epico: 0.1,
      lendario: 0.2,
    } as Record<string, number>,
  },

  /**
   * §9.6: refino (Ferreiro), na escada de 20 (D158, 22/12/2026, o dono: "refino vai até +20, sem
   * adicionar força aos bonecos, somente distribuir o que já dá pra 20 refinos"; "quero que seja mais
   * caro do que difícil em probabilidade"). Cada nível vale metade de um de antes: o +20 é o +10 da
   * escada velha, o +14 é o +7. O item gravado antes dobra o número na leitura (`ITEM_RULES` 2).
   *
   * O preço faz o papel que era da sorte. O ouro médio até cada degrau de força é o de antes sem Pedra
   * (em unidades de `costBase` × (1 + iL/20): +16 430, +18 1.290, +20 5.160; antes +8 430, +9 1.260,
   * +10 5.110), mas o azarado de 1 em 20 paga 2 vezes a média, não 2,8, e são 31 tentativas, não 84.
   */
  refine: {
    max: 20,
    /** Chance de subir de r para r + 1 (índice r). */
    chance: [
      1, 1, 1, 1, 1, 1, 1, 1, 0.95, 0.95, 0.9, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65,
      0.6, 0.55, 0.5,
    ],
    /**
     * Cada falha num nível soma isto à chance daquele nível, naquele item, para sempre (o item que cai
     * e volta a passar por ali encontra a chance que deixou). Vai até 100%: do +19 ao +20 são no
     * máximo 11 tentativas.
     */
    failBonus: 0.05,
    /** A partir de qual alvo a falha derruba 1 nível (+16 a +20); abaixo, perde só ouro e minério. */
    dropFromTarget: 16,
    /** Bônus por nível: até +10 e acima do +10. Arma +2,5%/+4% (+20 = +65%); armadura e escudo +2%/+3% (+20 = +50%). */
    lowUpTo: 10,
    weaponLow: 0.025,
    weaponHigh: 0.04,
    armorLow: 0.02,
    armorHigh: 0.03,
    /** O ouro da tentativa de r para r + 1: `costBase` × (1 + iL/`costIlvlDiv`) × `costWeight[r]`. */
    costBase: 50,
    costIlvlDiv: 20,
    costWeight: [
      0.2, 0.6, 1.4, 2.4, 3.6, 5.2, 7.2, 9.4, 12, 14, 20, 24, 32, 40, 60, 90,
      150, 250, 480, 950,
    ],
    /**
     * Minérios da região por tentativa: 1 até o +10, 2 daí em diante. Eram `r` por tentativa (640 até
     * o +10, em média); o freio passou a ser só o ouro.
     */
    ore: { low: 1, high: 2, highFrom: 11 },
  },

  /**
   * O perfil do limite (D41, 25/11/2026, pedido do dono: "a pt só chega até o 500 se estiver no level
   * máximo e totalmente equipada com os melhores itens da classe, com o kit de skill do meta e os
   * atributos da classe"). Os monstros saem dele (monsters/generate.ts): a DG do nível L pede o
   * item da faixa de L, com os afixos que a classe escolheria. O perfil de referência (abaixo) segue
   * dando o kit inicial do herói, o tamanho das poções e a conta do "escolher o melhor sozinho".
   */
  limit: {
    /**
     * O item de cada faixa, até o nível `upTo` (curva escolhida pelo dono). Até o 39 fica o kit
     * inicial (Raro +8, hero.ts): a Épica quase só cai das Masmorras, que abrem no 40 (D19).
     */
    /**
     * D53 (26/11/2026, o dono: "em farm de Masmorra do mesmo nível, comp abaixo do limite e com equips
     * mínimos do level +3 (o +6 de hoje, D158), é necessário tanque, dano e cura"): o herói abaixo do limite usa os itens
     * do nível na raridade de referência com este refino, os afixos e o kit de referência e nenhum
     * up de mecânica. É ele quem calibra as Masmorras (o trio tanque + cura + dano vence ~9 em 10).
     */
    farmRefine: 6,
    /**
     * D95: quem acaba de chegar à Caçada. Sozinho se farma a Caçada 10 níveis abaixo (D53), e o que
     * cai dela é do nível dela: o herói chega à Caçada seguinte vestindo os itens da de baixo, `itemsBelow`
     * níveis abaixo da Caçada (20 abaixo dele), na raridade de referência e com o refino que a jornada
     * alcança. O golpe e o Cataclismo do chefe da Caçada têm de deixar esse herói vencer ~9 em 10, nas
     * sete classes, com a build de caça: sem esse piso o gerador media só o herói no limite, o
     * Cataclismo vinha antes de o herói de equipamento atrasado matar o chefe e a jornada solo empacava
     * (medido em 04/12/2026: cinco das sete classes paravam entre o 50 e o 90).
     */
    arriving: { itemsBelow: 10, refine: 8 },
    /**
     * D53: a Região é o desafio do limite — a margem do golpe e a do tempo são menores que as das outras
     * DGs (os 4 no limite vencem; um degrau abaixo, bem menos).
     */
    regionEdgeMargin: 0.03,
    regionTimeMargin: 0.05,
    /**
     * D53: o farm de Masmorra tem folga no tempo — o Cataclismo vem 25% depois do grupo do farm mais
     * lento (com 10%, o grupo com um herói de equipamento atrasado não derrubava o chefe a tempo).
     */
    farmTimeMargin: 0.25,
    bands: [
      // A faixa de entrada é o perfil de referência inteiro, com os afixos dele: com os afixos da
      // classe, os monstros do começo ficavam fortes demais para o equipamento de quem está subindo (o
      // mago solo empacava no L11 na jornada; antes do D41, no L30). Medido em 26/11/2026.
      { upTo: 39, rarity: "raro", refine: 8, referenceAffixes: true },
      { upTo: 150, rarity: "epico", refine: 10 },
      { upTo: 300, rarity: "epico", refine: 14 },
      { upTo: 450, rarity: "lendario", refine: 16 },
      { upTo: 500, rarity: "lendario", refine: 20 },
    ],
    /**
     * Os afixos de cada peça, na ordem de escolha (a peça leva os primeiros que a raridade dá; colar e
     * anel, um a mais). Medido com scripts/limit-affixes.ts: cada espaço com o afixo que mais sobe a
     * nota da função da classe. Valor nominal, sem a rolagem.
     */
    affixPlan: {
      guerreiro: {
        arma: ["VIT", "FOR", "atkPct"],
        secundaria: ["VIT", "defPct", "FOR"],
        elmo: ["hpPct", "VIT", "defPct"],
        armadura: ["hpPct", "VIT", "defPct"],
        calcas: ["hpPct", "VIT", "defPct"],
        botas: ["VIT", "hpPct", "defPct"],
        colar: ["VIT", "hpPct", "FOR", "atkPct"],
        anel: ["VIT", "hpPct", "FOR", "atkPct"],
      },
      paladino: {
        arma: ["VIT", "AGI", "FOR"],
        secundaria: ["VIT", "defPct", "FOR"],
        elmo: ["hpPct", "VIT", "defPct"],
        armadura: ["hpPct", "VIT", "defPct"],
        calcas: ["hpPct", "VIT", "defPct"],
        botas: ["VIT", "hpPct", "defPct"],
        colar: ["VIT", "hpPct", "FOR", "atkPct"],
        anel: ["VIT", "hpPct", "FOR", "atkPct"],
      },
      padre: {
        arma: ["healPct", "INT", "matkPct"],
        elmo: ["INT", "VIT", "hpPct"],
        armadura: ["INT", "VIT", "hpPct"],
        calcas: ["INT", "VIT", "hpPct"],
        botas: ["INT", "VIT", "hpPct"],
        colar: ["healPct", "matkPct", "INT", "VIT"],
        anel: ["matkPct", "INT", "VIT", "hpPct"],
      },
      druida: {
        arma: ["healPct", "INT", "matkPct"],
        elmo: ["INT", "VIT", "hpPct"],
        armadura: ["INT", "VIT", "hpPct"],
        calcas: ["INT", "VIT", "hpPct"],
        botas: ["INT", "VIT", "hpPct"],
        colar: ["healPct", "matkPct", "INT", "VIT"],
        anel: ["matkPct", "INT", "VIT", "hpPct"],
      },
      mago: {
        arma: ["matkPct", "INT", "AGI"],
        elmo: ["INT", "AGI", "DES"],
        armadura: ["INT", "AGI", "DES"],
        calcas: ["INT", "AGI", "DES"],
        botas: ["INT", "AGI", "DES"],
        colar: ["matkPct", "INT", "DES", "SOR"],
        anel: ["matkPct", "INT", "DES", "SOR"],
      },
      cacador: {
        arma: ["DES", "atkPct", "hastePct"],
        secundaria: ["DES", "SOR", "FOR"],
        elmo: ["DES", "critRating", "SOR"],
        armadura: ["DES", "SOR", "FOR"],
        calcas: ["DES", "SOR", "FOR"],
        botas: ["DES", "critRating", "SOR"],
        colar: ["DES", "atkPct", "SOR", "cooldownPct"],
        anel: ["atkPct", "DES", "critMultPct", "critRating"],
      },
      assassino: {
        arma: ["FOR", "atkPct", "DES"],
        elmo: ["FOR", "DES", "hit"],
        armadura: ["FOR", "DES", "SOR"],
        calcas: ["FOR", "DES", "SOR"],
        botas: ["FOR", "DES", "hastePct"],
        colar: ["atkPct", "FOR", "DES", "SOR"],
        anel: ["atkPct", "FOR", "critMultPct", "DES"],
      },
      // Fase 5 do rework: medido com o mesmo script (04/12/2026). A nota de tanque dá ao Monge o
      // plano do Guerreiro sem a mão secundária: vida primeiro, que é o que paga a dívida.
      monge: {
        arma: ["VIT", "FOR", "atkPct"],
        elmo: ["hpPct", "VIT", "defPct"],
        armadura: ["hpPct", "VIT", "defPct"],
        calcas: ["hpPct", "VIT", "defPct"],
        botas: ["VIT", "hpPct", "defPct"],
        colar: ["VIT", "hpPct", "FOR", "atkPct"],
        anel: ["VIT", "hpPct", "FOR", "atkPct"],
      },
      // Fase 5 do rework (04/12/2026): a cura dele é a poção, que cresce com a VIT de quem bebe e
      // não com atributo dele; o que o afixo dele compra é dano (DES) e ficar de pé (VIT). Conferido
      // com o script depois que a nota de suporte dele passou a medir dano (`autoequip.ts`): ele
      // também põe a DES primeiro em todo slot, e o resto varia com o nível entre VIT, vida, ATQ e
      // Aceleração. O plano ficou como estava.
      alquimista: {
        arma: ["DES", "atkPct", "hastePct"],
        secundaria: ["VIT", "DES", "defPct"],
        elmo: ["DES", "VIT", "hpPct"],
        armadura: ["DES", "VIT", "hpPct"],
        calcas: ["DES", "VIT", "hpPct"],
        botas: ["DES", "VIT", "hastePct"],
        colar: ["DES", "atkPct", "VIT", "cooldownPct"],
        anel: ["atkPct", "DES", "VIT", "hpPct"],
      },
    } as Partial<Record<string, Partial<Record<string, readonly string[]>>>>,
    /**
     * Margem abaixo do ponto em que o grupo de calibração no limite deixa de vencer (scripts/gen-edge.ts):
     * o golpe de cada DG fica isto abaixo do máximo que ele aguenta no modo esperado.
     */
    edgeMargin: 0.08,
    /** O Cataclismo do chefe de Masmorra e Região vem isto depois do grupo de calibração mais lento. */
    timeMargin: 0.1,
    /** "Vence 9 em 10" (decisão do dono): cada grupo de calibração no limite, em `mcRuns` corridas no aleatório. */
    winTarget: 0.9,
    mcRuns: 40,
    /** O gerador pede isto acima de `winTarget` nas suas corridas: com 40 o sorteio erra uns 3 p.p. */
    mcSafety: 0.03,
    /**
     * A zona de entrada fica fora do aperto: as Caçadas até este nível usam os números do spec contra o
     * perfil de referência, como antes do D41. Medido em 26/11/2026, logo depois do deploy: com o
     * aperto, o mago recém-criado perdia 59% da 1ª Caçada (D37 pede que o kit inicial vença ela) e,
     * na jornada solo, empacava no L11 (antes do D41, no L30); as Masmorras só abrem no 40 (D19).
     * D133: por isso a Caçada do 40 ao 49 ainda é a 30, fácil e paga inteira pelo selo (D125), e rende
     * ao grupo o mesmo XP por hora que a primeira Masmorra (de 0,97 a 1,21 vez; as outras Masmorras
     * rendem de 1,5 a 2,0 vez a Caçada). Ficou assim: a Masmorra 40 paga na curva das outras e dá o
     * equipamento do nível. Subir este número leva o aperto e a distância para dentro dessa faixa.
     */
    entryHuntsUpTo: 39,
  },

  /** O perfil de referência que calibra o conteúdo (§9.4, §11.2). */
  reference: {
    rarity: "raro",
    refine: 8,
    /** Afixos de atributo: 5 no principal e 3 no secundário da build. */
    mainAttrAffixes: 5,
    secondaryAttrAffixes: 3,
  },
};

export type BalanceConfig = typeof BALANCE;
