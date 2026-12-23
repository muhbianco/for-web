import type { AmmoStock } from "../ammo.ts";
import type { AmmoGrade, ClassId } from "../content.ts";
import type { HeroStats } from "../formulas.ts";

/**
 * Tipos do combate da engine nova (spec §5): elementos de dano, efeitos de skill como dado (§0.3) e o
 * que entra e sai de uma luta. A engine interpreta efeitos por tipo; as skills são conteúdo
 * (skills/*.ts) e chegam aqui já "compiladas" com as escolhas do jogador (skills/compile.ts).
 */

/**
 * Físico: ATQ contra DEF, pode errar e criticar. Mágico: MATQ contra MDEF, nunca erra (e no gabarito
 * não critica). Sagrado (paladino): ATQ contra MDEF, não erra nem critica. Verdadeiro: só mecânica de
 * chefe, ignora tudo.
 */
export type Element = "fisico" | "magico" | "sagrado";

/**
 * A escola de uma skill (o elemento da magia do Mago): o que a sequência do recurso (`streak`) e os
 * nós por escola leem. Não muda a conta do dano: fogo, gelo e arcano são todos dano mágico.
 */
export type School = "fogo" | "gelo" | "arcano";

/** Famílias de monstro (§11.2), para bônus de skill. */
export type Family =
  | "fera"
  | "humanoide"
  | "morto-vivo"
  | "sombrio"
  | "elemental"
  | "dragao"
  | "aberracao";

export interface DamagePart {
  element: Element;
  /** Multiplicador sobre ATQ (físico e sagrado) ou MATQ (mágico). */
  coef: number;
}

/**
 * Em quem o dano cai: o alvo da vez; todos; o alvo e mais `hops` saltos perdendo `falloff` por salto
 * (Raio em Cadeia); até `max` em linha (Tiro Perfurante); inimigos sorteados a cada golpe (Dança das
 * Lâminas); o primeiro da fila (Armadilha de Gelo).
 */
export type Targeting =
  | "alvo"
  | "area"
  /** Todos os vivos menos o alvo da vez (Tremor do Golpe Esmagador). */
  | "outros"
  | "primeiro"
  | "aleatorios"
  | { kind: "cadeia"; hops: number; falloff: number }
  | { kind: "linha"; max: number };

/** Atributos que um buff mexe no herói ou no grupo. */
export type BuffStat =
  /** Dano recebido −x (todo tipo; só físico; só mágico; só golpe certeiro). */
  | "reducao"
  | "reducaoFisica"
  | "reducaoMagica"
  | "reducaoCerteiro"
  /** Dano causado +x. */
  | "dano"
  /** ATQ e MATQ +x (Estandarte de Guerra). */
  | "poder"
  /** Crítico plano +x e multiplicador de crítico +x. */
  | "critico"
  | "multCritico"
  /** Fuga × (1 + x) e esquiva plana +x (Esquiva Sombria). */
  | "fuga"
  | "esquiva"
  /** Precisão × (1 + x) (Bênção). */
  | "precisao"
  /** HP máximo +x (Última Resistência): sobe o máximo e o atual. */
  | "hpMaxPct"
  /** Cura recebida +x. */
  | "curaRecebida"
  /** Regeneração de x da MP/HP máxima por segundo. */
  | "regenManaPct"
  | "regenVidaPct"
  /**
   * A ameaça que o herói gera no alvo vale x também em cada outro monstro vivo da luta (a Desafio do
   * Golpe Provocador; D49): os monstros que o tanque não acerta deixam de fugir para a área e a cura.
   */
  | "ameacaArea"
  /** Roubo de vida +x: a fração do dano causado que volta como vida (Bandeira de Sangue). */
  | "rouboVida"
  /** Bloqueio +x, com ou sem escudo (o Aparar do Contra-Golpe). */
  | "bloqueio"
  /** Os golpes do herói ignoram +x da defesa do alvo (Quebra-Guarda): soma com a da arma. */
  | "penetracao"
  /**
   * Enquanto vale (qualquer valor acima de 0), o dano físico do herói sai como sagrado: ATQ contra
   * MDEF, sem erro e sem crítico (Ira Sagrada).
   */
  | "golpeSagrado"
  /** Cada golpe básico que acerta tem x de chance de dar 1 do recurso de classe (Cruzada). */
  | "recursoGolpe"
  /** Dano recebido −x só para quem está abaixo de 30% da vida (Bênção do Mártir). */
  | "reducaoFerido"
  /** O golpe básico sai x mais rápido (Canto da Fera). */
  | "velocidadeAtaque"
  /** A Investida do chefe entra com −x, até 90% (Raízes Profundas). */
  | "reducaoInvestida"
  /**
   * Enquanto vale (qualquer valor acima de 0), toda skill com escola continua a sequência do
   * recurso do herói, seja qual for a escola (Ressonância).
   */
  | "escolaLivre"
  /** As skills de quem tem o buff custam −x de mana (Mente Clara). */
  | "custoMana"
  /** Dano Adiado +x enquanto vale: mais do golpe vira dívida (Raiz Firme). */
  | "adiamento"
  /**
   * Enquanto vale, a esquiva dá o recurso sem o limite por segundo e +x a mais (Fluir: com 1, o
   * dobro).
   */
  | "recursoEsquiva"
  /** O golpe em todos (Pulso, Talho, Conjuração) erra o herói com esta chance (Sombra que Dança). */
  | "esquivaArea"
  /** Os efeitos negativos que o chefe põe duram −x; soma com a do afixo, até 100% (Antídoto). */
  | "resistenciaEfeitos"
  /** As poções que o herói bebe valem +x (Grande Obra). */
  | "pocaoValor"
  /**
   * Enquanto vale (qualquer valor acima de 0), a poção de vida não entra em recarga; com 2 ou
   * mais, a de mana também (Grande Obra e o Banquete).
   */
  | "pocaoSemRecarga"
  /** Enquanto vale, a poção bebida não sai do estoque (Ouro Potável). */
  | "pocaoGratis"
  /** O herói perde x da vida máxima por segundo; não mata (o Efeito Colateral do Elixir). */
  | "sangria"
  /** A ameaça que o herói gera × (1 + x) (Elixir do Gigante). */
  | "ameaca";

/**
 * Estado: um efeito com nome que outra skill pode ler (GDD §6). Julgado (Paladino): quem pôs cura
 * um pouco ao bater no alvo; as skills e os nós cobram por ele. Marcado (Caçador): só o nome, sem
 * cura; o Tiro Carregado, o Foco Mortal e o tiro básico do caçador cobram por ele. Gelado (Mago): vem
 * sempre com um debuff de lentidão do grupo "gelado"; as skills e os nós de gelo cobram por ele.
 * Corroído (Alquimista): só o nome, vem com a Exposição do Frasco de Ácido; os nós do Corrosivo
 * cobram por ele.
 */
export type EnemyState = "julgado" | "marcado" | "gelado" | "corroido";

/** Atributos que um debuff mexe no inimigo. */
export type DebuffStat =
  /** O inimigo causa −x de dano. */
  | "danoCausado"
  /** O inimigo recebe +x de dano de todas as fontes (Marca do Caçador). */
  | "danoRecebido"
  /** O inimigo sofre +x de chance de crítico de todo herói, no golpe básico e na skill (Ponto Fraco). */
  | "criticoRecebido"
  /** O inimigo ataca x mais devagar. */
  | "velocidade"
  /** Precisão do inimigo −x (Fumaça, Clarão). */
  | "precisao"
  /** DEF do inimigo −x (Quebra-Guarda). */
  | "defesa"
  /** Os críticos de todo herói no inimigo causam +x: soma no multiplicador de crítico (Nervo Exposto). */
  | "criticoDano"
  /** MDEF do inimigo −x (Corrosão). */
  | "defesaMagica";

/** Escopo de efeitos no inimigo. */
export type EnemyScope = "alvo" | "area";

export type Effect =
  | {
      type: "dano";
      parts: DamagePart[];
      /** Golpes iguais em sequência (cada um rola erro e crítico). */
      hits?: number;
      critFlat?: number;
      /** Crítico plano a mais só no último golpe (Golpe Final). */
      lastHitCritFlat?: number;
      critMult?: number;
      /** Ignora esta fração da defesa do alvo (soma com a da arma). */
      penetration?: number;
      /** Crítico garantido se o alvo não estiver atacando o herói (no gabarito, limitado ao teto de 70%). */
      ambush?: boolean;
      targets?: Targeting;
      /** × mult contra estas famílias (Luz Sagrada contra mortos-vivos e sombrios). */
      vsFamilies?: { families: Family[]; mult: number };
      /** No golpe de alvo único: salta para mais N inimigos, com o dano inteiro (Corrente). */
      jumps?: number;
      /** Soma x da DEF do escudo equipado ao ataque do golpe (Golpe de Escudo). Sem escudo, nada. */
      shieldAtk?: number;
      /**
       * Na cadeia: sem inimigo vivo para um salto, esta fração do que o salto causaria volta ao
       * alvo principal (Sobretensão).
       */
      back?: number;
    }
  | {
      type: "dot";
      element: Element;
      coefPerSec: number;
      durationMs: number;
      targets?: EnemyScope;
      /** O tipo do DoT para a cor do número (o veneno sai do `poison`). */
      kind?: "queimadura" | "sangramento";
      /** Veneno: o traço do assassino soma +20%. */
      poison?: boolean;
      /** Quantas aplicações acumulam no mesmo alvo (padrão: renova). */
      stacks?: number;
      /** A cada pulso (1 s), chance de atordoar lacaio/elite (Congelar). */
      tickStun?: { chance: number; durationMs: number };
      /**
       * Enquanto o DoT queima, cada inimigo atingido cura quem conjurou em x do HP máximo por segundo
       * (Consagração, P63).
       */
      selfHealPctMaxHpPerSec?: number;
      /**
       * Esta fração de cada tique vira cura no aliado com menos vida (Seiva Roubada, Raízes
       * Sugadoras). É cura que vem do dano: não leva a "Cura causada".
       */
      leech?: number;
      /** No DoT de um alvo só: pega também em mais N inimigos vivos (Espinheiro). */
      spread?: number;
      /**
       * Na skill de gasto variável (`resourceSpend`): o DoT vale por ponto gasto, como o golpe
       * (Estripar). Sem o campo, o DoT não lê os pontos (o Fogo Sagrado do Julgamento).
       */
      perSpend?: boolean;
      /**
       * Ao pôr o DoT, cada alvo sofre na hora esta fração do total dele (por segundo × duração),
       * como dano contínuo; depois o DoT corre inteiro (Ignição).
       */
      upfront?: number;
      /**
       * Quando o DoT acaba num inimigo vivo, ele sofre `coef` × MATQ de quem pôs; com `state`, só
       * o inimigo que está com o estado (Zero Absoluto). O DoT renovado antes do fim não dispara.
       */
      end?: { coef: number; state?: EnemyState };
    }
  | {
      type: "cura";
      target: "aliado" | "grupo" | "proprio";
      coefMatk?: number;
      pctMaxHp?: number;
      /** Fração da vida máxima de quem conjura, e não de quem recebe (Absolvição). */
      pctCasterMaxHp?: number;
      /** Na cura de um aliado: salta para mais N aliados, os de menos vida (Corrente). */
      jumps?: number;
      /**
       * A fração da cura que chega em quem recebe o salto (Onda de Luz, D148). Sem o campo, inteira.
       * Com o campo, o salto é só cura: não dá o recurso de classe (a Graça vem de quem a skill mirou).
       */
      jumpScale?: number;
      /**
       * O salto só cai em aliado abaixo desta fração da vida (Onda de Luz, D155: 0,5). Sem ninguém
       * assim, a cura não salta. Sem o campo, salta para o de menos vida, esteja como estiver.
       */
      jumpBelow?: number;
      /**
       * Cura que não leva a "Cura causada" de quem conjura. Nenhuma skill usa desde a D75 (a Imposição
       * de Mãos e a Última Resistência passaram a levar); fica para uma cura que precise ficar de fora.
       */
      noBonus?: boolean;
    }
  | {
      type: "hot";
      target: "aliado" | "grupo";
      coefMatkPerSec?: number;
      /** HoT em fração do HP máximo do alvo por segundo (Terra Santa). */
      pctMaxHpPerSec?: number;
      durationMs: number;
      /**
       * Quantas vezes o HoT de quem conjura acumula no mesmo alvo. O conteúdo não escreve o número: a
       * compilação põe o do traço da classe (druida: 2) e os lendários somam. Sem número, 1: o HoT novo
       * renova o anterior.
       */
      stacks?: number;
      /** Só começa a curar depois deste tempo (Renovo: quando a Pele de Carvalho acaba). */
      delayMs?: number;
      /**
       * Ao acabar, ou ao ser colhida, pula para o herói vivo com menos vida com esta fração da
       * duração; a que pulou não pula de novo (Semear).
       */
      reseed?: number;
    }
  | {
      type: "escudo";
      target: "proprio" | "alvo-do-chefe" | "grupo" | "aliado";
      pctMaxHp?: number;
      coefMatk?: number;
      durationMs: number;
      /**
       * Contra o golpe certeiro (o Golpe Pesado anunciado), cada ponto do escudo segura este tanto
       * (Escudo Antecipado: 2).
       */
      heavyMult?: number;
      /**
       * Só no `alvo-do-chefe`: sem chefe na sala, o escudo vai no aliado que a condição da IA
       * escolheu, quando ela escolhe um (Palavra de Proteção). Com chefe, fica em quem ele mira.
       */
      follow?: boolean;
      /**
       * Desde a D154 nenhum escudo de skill entra no lugar de um maior que ainda vale: o alvo fica
       * com o que tem; igual ou maior troca e renova o tempo. Com o campo (o escudo pequeno dos
       * perks de Elo, D147) o igual também não entra.
       */
      keep?: boolean;
    }
  | {
      type: "escudoDeMana";
      pct: number;
      durationMs: number;
      /**
       * Enquanto o escudo dura, esta fração de cada golpe no aliado vivo com menos vida também sai
       * da mana de quem conjurou (Escudo Prismático).
       */
      ally?: number;
      /** Ao acabar, a mana que o escudo gastou × isto vira dano em todos os inimigos (Implosão). */
      burst?: number;
    }
  | {
      type: "buff";
      /**
       * `aliado`: um herói só, o que a condição da IA escolheu ou, sem escolha, o que mais inimigos
       * miram (Carvalho Solitário).
       */
      target: "proprio" | "grupo" | "aliado";
      stat: BuffStat;
      value: number;
      durationMs: number;
      /** Buffs do mesmo grupo se sobrescrevem; sem grupo, cada skill tem o seu e eles multiplicam. */
      group?: string;
      /** Buff de grupo que não vale para quem soltou (o druida dá a mana às custas da própria). */
      excludeCaster?: boolean;
      /**
       * Sem prazo: vale enquanto quem soltou estiver vivo (o Hasteado do Estandarte). A IA não
       * relança a skill cujos buffs são todos auras que já valem.
       */
      aura?: boolean;
      /** Só entra se quem soltou empunha arma de duas mãos (o Aparar do Contra-Golpe). */
      requires?: "duasMaos";
      /**
       * O buff só conta contra alvo com este estado (Olho do Predador: contra o Marcado). A luta lê
       * o campo no crítico e no multiplicador de crítico, do golpe básico e da skill.
       */
      vsState?: EnemyState;
      /**
       * Com `target: "aliado"`: em quem o buff vai quando a IA não escolheu ninguém. `maiorDano`: o
       * herói vivo que mais causou dano na luta (o Elixir de Batalha); `tanque`: o tanque vivo (o
       * Elixir do Gigante). Sem ninguém, em quem lançou.
       */
      pick?: "maiorDano" | "tanque";
    }
  | {
      type: "debuff";
      stat: DebuffStat;
      value: number;
      /** Valor contra chefe (Raízes: −25% nos lacaios, −12% no chefe). */
      bossValue?: number;
      durationMs: number;
      targets?: EnemyScope;
      /** Com `targets: "area"`: no máximo N inimigos, o alvo primeiro (Lança Tripla). */
      max?: number;
      group?: string;
    }
  | {
      type: "atordoar";
      durationMs: number;
      targets?: EnemyScope;
      /** Quantos inimigos no máximo (Armadilha: 1 + Estilhaços). */
      max?: number;
      /** Chance (1 = sempre). Chefe nunca é atordoado. */
      chance?: number;
    }
  | {
      type: "provocar";
      durationMs: number;
      scope: "alvo" | "sala";
      /** Os inimigos viram para o tanque vivo e não para quem conjurou; sem tanque, para ele (Cipó). */
      to?: "tanque";
      /** Só os que não são chefe. */
      minions?: boolean;
    }
  /**
   * D66 Devoção (27/11/2026, o paladino tanca por outros meios): por `durationMs`, `pct` do dano que
   * os monstros causam em cada aliado vai para quem conjurou, com as defesas, o bloqueio e o escudo
   * dele; vale enquanto ele estiver com `minHpPct` ou mais da vida. Não pega em outro tanque. O
   * Cataclismo não passa por ela.
   */
  | {
      type: "devocao";
      pct: number;
      durationMs: number;
      minHpPct: number;
      /** Só o aliado (não tanque) com menos vida na hora (Devoção Total). */
      single?: boolean;
      /** Cada golpe desviado tem esta chance de dar 1 do recurso de classe a quem protege (Mártir). */
      resourceChance?: number;
      /**
       * O protegido cura esta fração do que o bloqueio de quem protege tirou de cada golpe, já
       * depois da defesa (Laço de Luz).
       */
      blockHeal?: number;
    }
  /**
   * Põe um estado nos inimigos (o alvo ou a sala) por `durationMs`. `healPct`: quem pôs cura esta
   * fração da própria vida máxima ao bater no alvo, no máximo uma vez por segundo.
   */
  | {
      type: "estado";
      state: EnemyState;
      durationMs: number;
      targets?: EnemyScope;
      /** Com `targets: "area"`: no máximo N inimigos, o alvo primeiro (Lança Tripla). */
      max?: number;
      healPct?: number;
    }
  /** Quem conjura perde esta fração da própria vida máxima; não mata (Sacrifício). */
  | { type: "sacrificio"; pctMaxHp: number }
  | { type: "cortaAmeaca"; pct: number }
  | {
      type: "reviver";
      hpPct: number;
      /** Quem volta ganha um escudo desta fração da própria vida por `shieldMs` (Volta Limpa). */
      shieldPct?: number;
      shieldMs?: number;
      /** Quem volta tem as recargas zeradas (Segunda Chance). */
      resetCooldowns?: boolean;
    }
  /**
   * Anjo da Guarda: marca um aliado (o da condição da IA, ou o de menos vida) por `durationMs`; o
   * golpe que o mataria nesse tempo o deixa com `hpPct` da vida e gasta a marca. O escudo e as
   * recargas zeradas são os do reviver.
   */
  | {
      type: "anjo";
      hpPct: number;
      durationMs: number;
      shieldPct?: number;
      shieldMs?: number;
      resetCooldowns?: boolean;
      /** A marca é do grupo: salva o primeiro herói que levaria o golpe fatal (Elixir da Vida). */
      group?: boolean;
    }
  | {
      type: "purificar";
      target: "aliado" | "grupo";
      count: number;
      /** Repete a cada N ms durante a duração (Santuário: 1 a cada 2 s por 8 s). */
      everyMs?: number;
      durationMs?: number;
      chance?: number;
      /**
       * Com a condição "aliado amaldiçoado", a skill inteira vai no aliado que tem o efeito (entre
       * eles, o de menos vida) e não no de menos vida do grupo (Purificar).
       */
      seek?: boolean;
      /** Cada efeito tirado dá isto do recurso de classe a quem purificou (Luz que Limpa). */
      resource?: number;
      /** O purificado fica imune ao efeito que saiu por este tempo (Imunizar). */
      immuneMs?: number;
      /** Cada efeito tirado cura o purificado nesta fração da vida máxima dele (Contraveneno). */
      healPct?: number;
      /**
       * Cada efeito tirado volta como dano sagrado por segundo no inimigo que o pôs (ou no alvo da
       * vez, se ele já caiu), por `durationMs` (Devolver o Mal).
       */
      returns?: { coefPerSec: number; durationMs: number };
    }
  /**
   * Recurso de classe: soma `value` (o que passa do máximo se perde) e, com `durationMs`, segura
   * o recurso por esse tempo: nada o gasta (Fúria Final). Sem recurso no herói, nada.
   */
  | { type: "recurso"; value: number; durationMs?: number }
  /**
   * Casca de Espinhos: por `durationMs`, quem bate no protegido leva `coefMatk` × MATQ de quem
   * pôs a casca, em dano mágico, no máximo uma vez por segundo. O protegido é o aliado que a IA
   * escolheu ou, sem escolha, o que mais inimigos miram. A ameaça do retorno é do protegido.
   */
  | {
      type: "espinhos";
      target: "aliado" | "grupo";
      coefMatk: number;
      durationMs: number;
      /** Sem prazo: vale enquanto quem pôs e o protegido estiverem vivos (Ancião). */
      aura?: boolean;
      /** O golpe sofrido cura o protegido neste tanto do MATQ, uma vez por segundo (Casca Viva). */
      healCoef?: number;
      /** O retorno pega todos os inimigos que miram o protegido (Espinhos Longos). */
      all?: boolean;
      /** O protegido sofre −x de dano e gera +x de ameaça (Raiz de Ferro). */
      guard?: number;
      threat?: number;
    }
  /**
   * Colheita: as curas contínuas e os DoTs de quem conjura entregam de uma vez o que ainda faltava,
   * × `mult`, e acabam. A cura contínua só é colhida em quem aproveita (a regra da cura
   * inteligente, D25); a que fica segue curando.
   */
  | {
      type: "colheita";
      mult: number;
      /** Colhe só os DoTs (Podar). */
      onlyDots?: boolean;
      /** Cada efeito colhido tem `chance` de voltar com `pct` da duração (Replantar). */
      replant?: { chance: number; pct: number };
    }
  /**
   * Sementes: os próximos `count` golpes que tirarem mais de `above` da vida máxima de um herói
   * curam esse herói em `coefMatk` × MATQ de quem plantou. Valem por `durationMs`; uma leva por
   * vez (a nova substitui a anterior).
   */
  | {
      type: "sementes";
      count: number;
      above: number;
      coefMatk: number;
      durationMs: number;
    }
  /**
   * Estica em `ms` o tempo que falta dos DoTs do herói no alvo (só os do tipo `kind`, quando vem).
   * Na skill de gasto variável vale por ponto gasto (Envenenar a Ferida).
   */
  | { type: "estendeDots"; ms: number; kind?: DotKind }
  /**
   * Copia nos outros inimigos vivos os DoTs do herói que estão no alvo (só os do tipo `kind`, quando
   * vem), com o tempo que falta e dentro do teto de camadas de cada um (Contágio).
   */
  | { type: "copiaDots"; kind?: DotKind }
  /**
   * Purga (Monge): apaga `pct` da dívida do Dano Adiado de quem lança. `healPct` do apagado vira
   * cura nele (Transmutar a Dor) e `burstPct` vira dano físico em todos os inimigos (Eco da Dor).
   * `focusPct` vira dano físico só no alvo do monge (Dívida Alheia, D148).
   */
  | {
      type: "purga";
      pct: number;
      healPct?: number;
      burstPct?: number;
      focusPct?: number;
    }
  /**
   * Interpor (Monge): por `durationMs`, os próximos `hits` golpes mirados num aliado que não é
   * tanque (o golpe básico, o Golpe Pesado, a Investida e a Marca; não o golpe em todos nem o dano
   * contínuo) vêm para quem lançou, com −`cut` e as defesas dele. Sem `dodge`, o golpe desviado
   * não é esquivado. `allyDamage`: o protegido causa mais dano por `allyMs`. `counter`: quem
   * lançou devolve `counter` × ATQ de skill em quem bateu.
   */
  | {
      type: "interpor";
      durationMs: number;
      cut: number;
      hits: number;
      dodge?: boolean;
      allyDamage?: number;
      allyMs?: number;
      counter?: number;
    }
  /**
   * Serenidade (Monge): por `durationMs` nada gasta o recurso e o golpe sofrido vira dívida do
   * Dano Adiado inteiro. `purge`: ao acabar, apaga esta fração da dívida (Vazio). `paySeconds`:
   * a dívida posta enquanto dura é paga neste tempo (Corpo de Diamante).
   */
  | {
      type: "serenidade";
      durationMs: number;
      purge?: number;
      paySeconds?: number;
    }
  /**
   * Poção arremessada (Alquimista): gasta 1 poção de vida do estoque de quem lança e cura o aliado
   * (o que a IA escolheu, ou o de menos vida) no valor dela × `mult`, com o que o alvo ganha de
   * poção (a VIT dele) e os nós de quem arremessa. Não mexe na recarga de poção do alvo. Com
   * `target: "grupo"`, uma poção só vale para todos. `manaPct`: o alvo recupera esta fração da
   * mana máxima; `resetPotion`: a recarga de poção do alvo zera (Estimulante). `hot`: quem
   * recebe ganha também uma cura contínua em fração da vida máxima dele (Tônico Duradouro). Sem
   * poção de vida no estoque a skill não sai.
   */
  | {
      type: "pocao";
      target: "aliado" | "grupo";
      mult: number;
      manaPct?: number;
      resetPotion?: boolean;
      hot?: { pctMaxHpPerSec: number; durationMs: number };
    }
  /**
   * Catalisar (Alquimista): os DoTs que estão no alvo, de qualquer herói, causam na hora `pct` do
   * que faltava e continuam; com `consume`, acabam (Detonar). O dano é de quem catalisa.
   * `accel`: em vez do dano na hora, todo DoT no alvo vale × `mult` por `ms` (Acelerar).
   * `perState`: +x por estado diferente no alvo (Reação Instável). `hots`: vale também nas curas
   * contínuas dos aliados (Catálise Benigna). `refund`: devolve isto do recurso por estado
   * diferente no alvo (Reagente Volátil).
   */
  | {
      type: "catalisar";
      pct: number;
      consume?: boolean;
      /** `allies`: a fração do bônus que vale nos DoTs dos outros heróis (sem o campo, inteiro). */
      accel?: { mult: number; ms: number; allies?: number };
      perState?: number;
      hots?: boolean;
      /** Reagentes devolvidos por estado diferente no alvo, até `refundMax`. */
      refund?: number;
      refundMax?: number;
    }
  /**
   * Transmutação (Alquimista): `pct` da mana máxima de quem lança (o que ele tiver, até isso) vai,
   * × `mult`, ao aliado com menos mana; com `target: "grupo"`, dividida entre os aliados vivos.
   * `fromHp`: o que faltar de mana ele paga com a mesma fração da vida, sem morrer (Sangue em
   * Ouro). `resource`: o alvo ganha recurso de classe, 20% do teto dele e pelo menos 1 (Pedra
   * Bruta). `recycleMs`: por este tempo, cada poção bebida pelo grupo devolve 1 do recurso a quem
   * lançou (Reciclar).
   */
  | {
      type: "transmutar";
      pct: number;
      mult: number;
      target: "menorMp" | "grupo";
      fromHp?: boolean;
      resource?: boolean;
      recycleMs?: number;
    }
  /**
   * Vacina (Alquimista): por `durationMs`, o próximo efeito negativo que um chefe poria no herói
   * não pega; gasta-se no primeiro.
   */
  | { type: "vacina"; target: "aliado" | "grupo"; durationMs: number }
  /**
   * Os efeitos de dentro saem depois de `durationMs`, se quem lançou ainda estiver de pé
   * (Obra-Prima: quando a Grande Obra acaba).
   */
  | { type: "depois"; durationMs: number; effects: Effect[] };

/** As condições da IA (spec §5): o herói só usa a skill quando a condição vale. */
export type Condition =
  | { kind: "sempre" }
  | { kind: "soEmChefe" }
  | { kind: "inimigos"; min: number }
  | { kind: "aliadoAbaixo"; pct: number }
  /** Pelo menos `min` aliados abaixo de `pct` (Intervenção Divina, Florescer). */
  | { kind: "aliadosAbaixo"; pct: number; min: number }
  | { kind: "aliadoComMpAbaixo"; pct: number }
  /**
   * Cura inteligente (D25): a cura desta skill rende em alguém. Compara a cura estimada com o HP que
   * falta em cada aliado (descontado o HoT que já vai entrar); o tanque vem primeiro quando precisa.
   * Com `anyone` (D94, a regra de papel à mostra), o tanque não tem vez: vai em quem a cura mais rende.
   */
  | { kind: "precisaCura"; anyone?: boolean }
  | { kind: "aliadoAmaldicoado" }
  | { kind: "aliadoCaido" }
  | { kind: "meuHpAbaixo"; pct: number }
  /** O Golpe Pesado anunciado; com `charge`, também a Investida anunciada (Raízes Profundas). */
  | { kind: "chefePreparando"; charge?: boolean }
  | { kind: "perdiAggro" }
  | { kind: "sendoAlvo" }
  /** Tenho `min` ou mais do recurso de classe (Fase 3 do rework). Sem recurso, nunca vale. */
  | { kind: "recurso"; min: number }
  /** O alvo do herói está abaixo de `pct` da vida (o golpe que executa). */
  | { kind: "alvoAbaixo"; pct: number }
  /**
   * A Colheita desta skill tem `min` ou mais efeitos para colher: os DoTs do herói e as curas
   * contínuas dele em quem aproveita a cura, com pelo menos metade do tempo pela frente (ela não
   * gasta a recarga num efeito que já está acabando).
   */
  | { kind: "colher"; min: number }
  /**
   * Fase 4 do rework, a regra "guardar para a quebra": o alvo do herói está Vulnerável (a Postura
   * dele quebrou). Sem inimigo vivo com barra de Postura não há o que esperar, e vale sempre.
   */
  | { kind: "chefeVulneravel"; strict?: boolean }
  /** Um aliado (não o próprio herói) é o alvo de um golpe anunciado; a skill vai nele. */
  | { kind: "aliadoAlvoAnunciado" }
  /** Há `min` ou mais invocados vivos (sem o campo, 1). */
  | { kind: "invocados"; min?: number }
  /**
   * A dívida do Dano Adiado do herói passa de `pct` da vida máxima dele (Purgar Tormento). Com
   * `full`, vale também com o recurso de classe cheio e a dívida acima de `full`: guarda o recurso
   * para a dívida grande sem deixar de ganhar o que não cabe mais. Com um chefe preparando um golpe
   * anunciado essa segunda regra não vale: o recurso fica para o golpe que vem.
   */
  | { kind: "divida"; pct: number; full?: number }
  /**
   * O alvo do herói tem `min` ou mais DoTs vivos, de qualquer herói, com pelo menos metade do
   * tempo pela frente (Catalisar não gasta a recarga num efeito que já está acabando).
   */
  | { kind: "alvoComDots"; min: number };

/**
 * Efeitos de adereço que agem durante a luta (os que só mudam números entram já somados no efeito).
 * `chance` e os valores já vêm multiplicados pelos ups do jogador.
 */
export type SkillHook =
  /**
   * Ao acertar (cada golpe), chance de disparar os efeitos (Seta Dupla, Julgamento, Clarão). Com
   * `spread`, os efeitos caem em outro inimigo vivo (Espinheiro, Flecha Perfurante).
   */
  | {
      on: "acerto";
      chance: number;
      effects: Effect[];
      spread?: boolean;
      /**
       * Na skill de vários golpes o gancho vale por golpe também no modo esperado, em que uma volta
       * do laço vale todos (Fio Envenenado). Sem o campo, uma vez por volta, como sempre foi.
       */
      perHit?: boolean;
    }
  /** Ao bloquear, chance de zerar a recarga desta skill (Revide). */
  | { on: "bloqueio"; chance: number; resetCooldown: true }
  /**
   * Ao esquivar, chance de contra-atacar (Contra-Ataque). Com `all`, o contra-ataque acerta todos
   * os inimigos vivos (Redemoinho de Golpes).
   */
  | { on: "esquiva"; chance: number; effects: Effect[]; all?: boolean }
  /** +x de dano/cura quando a condição vale (Lâminas Giratórias, Combustão, Prece, Sobrecarga, Expurgo). */
  | {
      on: "bonus";
      when:
        | "3+inimigos"
        | "alvoAbaixo35"
        | "alvoAcima70"
        | "aposBloqueio"
        | "familia"
        /** O alvo (ou o aliado curado) abaixo de `pct` da vida (Executar: 30%). */
        | "alvoAbaixo"
        /** O alvo está com o estado `state` (Sentença Final: Julgado). */
        | "estado"
        /** O alvo está Vulnerável, na janela da quebra de Postura (Ponto Vital). */
        | "vulneravel"
        /** +`value` por uso anterior desta skill na luta, até `max` usos (Estática). */
        | "repetido";
      families?: Family[];
      pct?: number;
      state?: EnemyState;
      /**
       * Com `when: "estado"`: vale também se o alvo tem um DoT de um destes tipos, de qualquer herói
       * (Tiro na Ferida: Sangrando ou Marcado). O bônus entra uma vez, não uma por condição.
       */
      dots?: DotKind[];
      max?: number;
      value: number;
    }
  /** Cada acerto tira x s da recarga das outras skills (Fluxo). */
  | { on: "fluxo"; seconds: number }
  /**
   * x do dano causado cura quem bateu (Luz Purificadora), o aliado com menos HP (Penitência) ou o
   * grupo vivo, em partes iguais (Luz que Cura).
   */
  | { on: "danoCura"; pct: number; target: "proprio" | "menorHp" | "grupo" }
  /** Cada inimigo atingido cura x do HP máximo (Fôlego) e dá `resource` do recurso de classe. */
  | {
      on: "porInimigo";
      healPctMaxHp: number;
      resource?: number;
      /** Cada inimigo atingido conta como estes golpes básicos para o recurso (Giro Contínuo). */
      resourceHits?: number;
    }
  /** x da cura que sobra vira escudo no alvo (Luz Remanescente). */
  | { on: "sobracura"; shieldPct: number }
  /**
   * O escudo, ao quebrar, causa x do absorvido como dano sagrado, em área ou em quem bateu, e dá
   * `resource` do recurso de classe a quem o pôs (Escudo Renovado).
   */
  | {
      on: "escudoQuebra";
      pct: number;
      targets: "area" | "atacante";
      resource?: number;
    }
  /** x do escudo vai também ao aliado com menos HP (Égide Compartilhada). */
  | { on: "escudoDivide"; pct: number }
  /** Reflete x do dano recebido enquanto o buff dura (Espinhos de Aço). */
  | { on: "reflete"; pct: number }
  /**
   * Enquanto o buff da skill dura, cada bloqueio devolve um golpe de `coef` × ATQ de skill em quem
   * bateu (Contra-Golpe). `stunMs` atordoa lacaio e elite; `resource` enche o recurso de classe;
   * `all` acerta todos os inimigos que têm o herói como alvo; `impact` bate na Postura. `area`
   * acerta a sala inteira e `element` troca o elemento do golpe (Vingador: sagrado em área).
   */
  | {
      on: "contraGolpe";
      coef: number;
      stunMs?: number;
      resource?: number;
      all?: boolean;
      impact?: number;
      area?: boolean;
      element?: Element;
    }
  /**
   * A skill de gasto variável (`resourceSpend`) que gastou `min` ou mais do recurso aplica estes
   * efeitos e bate `impact` na Postura (Veredito).
   */
  | { on: "gasto"; min: number; effects: Effect[]; impact?: number }
  /**
   * Enquanto o buff da skill dura, o inimigo com o estado `state` que morre explode: `coef` × o
   * ataque de skill de quem conjurou, em todos os outros (Chama do Juízo).
   */
  | { on: "explode"; state: EnemyState; coef: number; element: Element }
  /** x da mana gasta pelo escudo de mana volta no fim (Retorno Arcano). */
  | { on: "manaVolta"; pct: number }
  /** Uma vez por luta, um golpe fatal com a skill pronta deixa o herói com 1 HP e a dispara (5/5). */
  | { on: "recusaMorte" }
  /** Sempre crítico em alvos abaixo de x do HP (Disparo Fatal 5/5). */
  | { on: "criticoAbaixo"; pct: number }
  /** Uma 2ª conjuração com x do dano, logo depois (Chuva de Meteoros 5/5; Katar Bicéfalo). */
  | { on: "repete"; pct: number }
  /** Chance de a skill não gastar mana (Cajado da Aurora). */
  | { on: "semCusto"; chance: number }
  /** Cada crítico da skill dá `resource` do recurso; no modo esperado, pela chance (Tempestade de Aço). */
  | { on: "critico"; resource: number }
  /**
   * Se a skill mata o alvo dela: `reset` zera a recarga da skill e `refund` devolve o recurso que
   * ela gastou (Assassinato).
   */
  | { on: "abate"; reset?: boolean; refund?: boolean }
  /** A skill que sai em alvo Vulnerável devolve `resource` do recurso de classe (Golpe Vital). */
  | { on: "alvoVulneravel"; resource: number }
  /** Se o impacto da skill quebra a Postura, a recarga dela zera (Golpe de Uma Polegada). */
  | { on: "quebra"; reset: true }
  /**
   * Com um chefe preparando um golpe anunciado, o impacto da skill na Postura vale
   * × (1 + `more`) (Quebra-Montanhas).
   */
  | { on: "preparo"; more: number }
  /**
   * Com a skill num slot, o inimigo que morre com um DoT deste tipo, posto pelo herói, explode:
   * `coef` × o ataque de skill dele em todos os outros (Reação em Cadeia).
   */
  | { on: "morteDot"; kind: DotKind; coef: number; element: Element }
  /**
   * O estado `state` que o herói pôs no alvo passa, com o tempo que falta, para os outros
   * inimigos que a skill atinge (Mistura). Com `src`, os debuffs que a skill `src` dele deixou no
   * alvo vão junto (a Exposição do Frasco de Ácido).
   */
  | { on: "espalha"; state: EnemyState; src?: string }
  /** No chefe com Carapaça, o golpe conta como a quebra que a derruba (Derreter). */
  | { on: "derrete" };

export interface SkillDef {
  id: string;
  name: string;
  /** Recarga já com os cortes fixos (adereços de −x s). */
  cooldownMs: number;
  /**
   * Cortes percentuais da própria skill (Eficiência, Potência de apoio) e a recarga original, para o
   * piso de 50% da base (§7). Sem eles, vale só a recarga global.
   */
  ownCooldownCut?: number;
  baseCooldownMs?: number;
  /** Custo em fração da mana-base da classe. */
  manaPct: number;
  /** Multiplicador extra de ameaça sobre o dano desta skill (Golpe Provocador ×2). */
  threatMult?: number;
  /** Basta uma valer (OU). */
  condition: Condition | Condition[];
  /** Conjuração: os efeitos caem depois deste tempo (Meteoro: 2 s). */
  castMs?: number;
  /**
   * Recurso de classe (Fase 3 do rework): o que a skill gasta para sair (sem o bastante, a IA pula
   * a skill) e o que ela dá ao sair. Só valem em quem tem `FighterInput.resource`.
   */
  resourceCost?: number;
  resourceGain?: number;
  /**
   * A skill conta como estes golpes básicos para o recurso de classe: ao sair, dá o que eles
   * dariam, com os nós que mexem no ganho por golpe (Palma de Ferro: 2 golpes para o Chi).
   */
  resourceHits?: number;
  /**
   * Gasta todo o recurso ao sair (o `resourceCost` segue sendo o mínimo para sair) e o golpe ganha
   * `perPoint` de dano por ponto que o herói tinha acima de `above` (Golpe Contínuo).
   */
  resourceDump?: { above: number; perPoint: number };
  /**
   * Gasto variável: a skill gasta os pontos inteiros que o herói tem, até `max` (o `resourceCost`
   * segue sendo o mínimo para sair), e o dano e a cura dela valem por ponto gasto (Julgamento:
   * 80% por Fé, até 3).
   */
  resourceSpend?: { max: number };
  /**
   * Com este tanto do recurso, a skill o gasta e sai sem esperar nem começar a recarga (Mãos
   * Rápidas). Sem o bastante, vale a recarga normal.
   */
  resourceRefresh?: number;
  /**
   * Com `cost` ou mais do recurso, a skill o gasta, a cura e o escudo dela valem +`bonus` e ela
   * sai fora da recarga global (a Graça do Padre). Sem o bastante, sai normal.
   */
  resourceEmpower?: { cost: number; bonus: number };
  /** Cargas: a skill guarda até N usos; cada um recarrega no tempo da recarga, um depois do outro. */
  charges?: number;
  /** Impacto na Postura do chefe. Sem Postura no inimigo, nada. */
  impact?: number;
  /**
   * Dispara sozinha, sem custo e fora da vez, quando a vida do herói cai abaixo de `hpBelow`. Tem
   * recarga própria (`cooldownMs`), separada da recarga da skill (Última Linha).
   */
  autoCast?: { hpBelow: number; cooldownMs: number };
  /**
   * A primeira vez que a skill sai em cada sala. Com `auto`, ela nasce armada: sai sozinha no
   * começo da sala, sem custo de mana e fora da vez, e a recarga dela começa dali (a que vinha da
   * sala anterior não conta). `effects` entram depois dos efeitos da skill e `impact` soma ao
   * impacto dela, só nessa primeira (Emboscada Perfeita); eles não crescem com o rank.
   */
  opener?: { auto?: boolean; effects?: Effect[]; impact?: number };
  /** A escola da skill (fogo, gelo, arcano): o que a sequência do recurso e os nós por escola leem. */
  school?: School;
  /**
   * O que a skill ganha da janela de Vulnerável: com `ready`, a recarga dela zera quando a
   * Postura de um inimigo quebra; com `instant`, ela sai sem conjuração em alvo Vulnerável
   * (Impacto Certo).
   */
  vulnerable?: { ready?: boolean; instant?: boolean; free?: boolean };
  /** Só sai com outro herói vivo no grupo; sozinho, nunca (o Tônico e a Grande Obra, D110). */
  needsAlly?: boolean;
  effects: Effect[];
  hooks?: SkillHook[];
}

/**
 * De onde o recurso de classe vem (Fase 3 do rework). `value` é o ganho por evento: por golpe
 * básico que acerta (`golpe`, e o golpe da segunda lâmina conta), por crítico de golpe básico
 * (`critico`), por bloqueio, por esquiva, por skill lançada (`lancar`) e, em `sofrido`, a cada 1% da
 * vida máxima que o herói perde. No modo esperado o ganho entra na proporção da chance do evento.
 * `escudo`: um escudo que uma skill do herói pôs foi gasto inteiro absorvendo dano (nele ou num
 * aliado). Com `chance`, o evento dá `value` só nessa proporção, sempre em pontos inteiros (o Zelo
 * do Paladino: 20% de dar 1 de Fé por golpe básico). `cura`: a cura direta de uma skill do herói
 * em que menos de `over` do valor passou da vida cheia (uma vez por skill lançada).
 * `escudoPosto`: uma skill do herói pôs um escudo (uma vez por skill lançada).
 */
export interface ResourceGain {
  on:
    | "golpe"
    | "critico"
    | "bloqueio"
    | "esquiva"
    | "lancar"
    | "sofrido"
    | "escudo"
    | "cura"
    | "escudoPosto";
  value: number;
  chance?: number;
  /** Só em `cura`: a fração máxima da cura que pode sobrar (sem o campo, qualquer cura conta). */
  over?: number;
  /** No máximo um ganho deste a cada `everyMs` (o Chi da esquiva: 1 por segundo). */
  everyMs?: number;
}

/**
 * O recurso de classe na luta (Fúria, Fé, Foco…): um número de 0 a `max` que enche por eventos e
 * as skills gastam. Sem o campo no lutador, nada na luta muda (o critério da peça: resultado
 * idêntico).
 */
export interface ResourceInput {
  id: string;
  max: number;
  /** Com quanto o herói começa a corrida. */
  start: number;
  /** A fração que passa de uma sala para a seguinte. */
  carryPct: number;
  gain: ResourceGain[];
  /** × em tudo o que o herói ganha de recurso (nó de trilha: +5% de Fúria ganha por rank). */
  gainMult?: number;
  /**
   * Estados por limiar: com o recurso em `min` ou mais, o herói tem o atributo somado, como um
   * buff próprio (Enfurecido: Fúria a partir de 50, +10% de dano). Atributos lidos: `dano`,
   * `reducao` e os que `buffOf` soma (poder, crítico, fuga…).
   */
  states?: { id: string; min: number; stat: BuffStat; value: number }[];
  /**
   * O recurso não enche por eventos: é a conta dos efeitos vivos do herói, as curas contínuas dele
   * em aliados vivos mais os DoTs dele em inimigos vivos, até `max` (a Seiva do Druida). Nada o
   * gasta.
   */
  counts?: "efeitos";
  /** Cada ponto do recurso soma `value` no atributo, como um buff próprio (Seiva: +1% de poder). */
  perPoint?: { stat: BuffStat; value: number };
  /**
   * O recurso é uma sequência (a Sintonia do Mago) e nada mais o enche: cada skill com escola
   * (`SkillDef.school`) que o herói lança soma 1 se a escola é a da anterior e recomeça em 1 se é
   * outra; a skill sem escola não mexe. A que completa `at` sai Sobrecarregada, e a conta volta a
   * zero: +`bonus` no dano e no dano contínuo dela e o extra da escola. Com `free`, ela não gasta
   * mana (Economia).
   */
  streak?: {
    at: number;
    bonus: number;
    free?: boolean;
    extras?: Partial<Record<School, StreakExtra>>;
  };
}

/** O extra de uma escola na skill Sobrecarregada (`ResourceInput.streak`). */
export interface StreakExtra {
  /** Devolve esta fração da mana máxima. */
  manaPct?: number;
  /** Atordoa os lacaios que a skill atinge (chefe nunca). */
  stunMs?: number;
  /** Bate na Postura do alvo. */
  impact?: number;
  /**
   * Os DoTs deste tipo que o herói tem no alvo passam para os outros inimigos vivos que não os
   * têm, com o tempo que falta.
   */
  spread?: DotKind;
}

/**
 * Os nós de trilha que a luta precisa ler (Fase 3 do rework). O que é só número já chega somado nos
 * derivados e nas skills; aqui fica o que muda uma regra. Cada campo é lido num lugar só do motor.
 */
export interface Talents {
  /** O bloqueio corta esta fração do golpe no lugar da padrão (Guarda Alta: 75%). */
  blockReduce?: number;
  /** O bloqueio vale contra golpe mágico (Fortaleza). Magia continua sem esquiva. */
  blockMagic?: boolean;
  /** O golpe certeiro (Golpe Pesado) entra com −`pct` enquanto a skill está em recarga (Pilar). */
  heavyCut?: { skill: string; pct: number };
  /** Quem bate no alvo provocado por este herói gera −x de ameaça nele (Vanguarda). */
  tauntShield?: number;
  /**
   * Uma vez por luta, o golpe certeiro que mataria o herói é bloqueado inteiro e o grupo recebe
   * −`value` de dano por `seconds` (Muralha de Guerra).
   */
  lastWall?: { value: number; seconds: number };
  /** +x de dano em alvo Sangrando ou Vulnerável (Cheiro de Sangue). */
  vsBleedOrVulnerable?: number;
  /** +`perPct` de dano a cada 1% de vida que falta ao herói, até `cap` (Sem Escudo, Sem Medo). */
  missingHp?: { perPct: number; cap: number };
  /** A cura que vem de aliados entra com −x (o preço do Sem Escudo, Sem Medo). */
  allyHealCut?: number;
  /**
   * Frenesi (Fúria Imortal): o recurso cheio abre `seconds` em que nada o gasta e a vida não desce
   * de 1 por golpe. No fim o recurso zera e os `lockHits` golpes básicos seguintes não o enchem.
   */
  frenzy?: { seconds: number; lockHits: number };
  /** O impacto do herói na Postura × (1 + x). */
  impact?: number;
  /** Na quebra da Postura, o grupo ganha +x de crítico enquanto o inimigo está Vulnerável. */
  breakCrit?: number;
  /** Na quebra da Postura, cada aliado zera a recarga da skill do primeiro slot (Carga!). */
  breakReset?: boolean;
  /** Os escudos que o herói põe duram × (1 + x) (Baluarte). */
  shieldTime?: number;
  /** O golpe que chega pela Devoção tem +x de chance de bloqueio (Guarda Atenta). */
  devotionBlock?: number;
  /**
   * Ao bloquear, o aliado com menos vida ganha um escudo de `pct` da vida máxima do herói por
   * `seconds` (Escudo de Todos). Não substitui um escudo maior e não conta para o recurso.
   */
  blockShield?: { pct: number; seconds: number };
  /** Quem está sob um escudo posto pelo herói (ele inclusive) recebe +x de cura (Voto de Proteção). */
  shieldHeal?: number;
  /**
   * Devoção sempre ligada: `pct` do dano dos aliados não tanques vai para o herói enquanto ele
   * tiver `minHpPct` ou mais da vida. Com a skill no ar, vale a maior das duas (Corpo Fechado).
   * `damageCut` é o preço: o herói causa essa fração a menos enquanto houver quem proteger (um
   * aliado não tanque vivo); sozinho, não pesa.
   */
  devotion?: { pct: number; minHpPct: number; damageCut?: number };
  /**
   * Uma vez por corrida, o golpe que mataria um aliado vai inteiro para o herói, com as defesas
   * dele, e o aliado fica imune a golpes por `seconds` (Intervenção Divina).
   */
  intervention?: { seconds: number };
  /** +x de dano contra estas famílias de monstro, no balde dos aumentos. */
  vsFamilies?: { families: Family[]; value: number };
  /** +x de dano em alvo com o estado, no balde dos aumentos (Castigar os Ímpios). */
  vsState?: { state: EnemyState; value: number };
  /**
   * O estado que o herói põe cura qualquer herói que bata no alvo em x da própria vida máxima, no
   * máximo uma vez por segundo cada um (Marca do Juízo).
   */
  stateHealAll?: number;
  /** Com arma de duas mãos e sem escudo, o herói bloqueia com esta chance (Cruzado). */
  oathNoShield?: number;
  /**
   * Com o recurso cheio, a skill de gasto variável acerta todos os inimigos e os deixa com o
   * estado por `seconds` (Dia do Juízo). `others` é a fração do golpe que chega em quem não é o
   * alvo; sem o campo, inteiro.
   */
  fullSpend?: {
    state: EnemyState;
    seconds: number;
    healPct?: number;
    others?: number;
  };
  /** A cura direta de skill em alguém abaixo de `below` da vida dá `value` do recurso (Fé Recompensada). */
  healResource?: { below: number; value: number };
  /** x da cura que o herói recebe de aliados se repete no aliado com menos vida (Elo Sagrado). */
  healEcho?: number;
  /**
   * Uma vez por luta, com `cost` do recurso e um aliado caído, o herói gasta e o levanta com
   * `hpPct` da vida (Ressurgir).
   */
  revive?: { cost: number; hpPct: number };
  /**
   * A cura direta de skill em quem está abaixo de `below` da vida deixa nele um escudo de `pct`
   * do valor da cura por `seconds` (Amparo). Não substitui um escudo maior.
   */
  rescueShield?: { below: number; pct: number; seconds: number };
  /**
   * A cura num aliado que sai com o recurso cheio (`resourceEmpower`) repete esta fração no
   * outro aliado com menos vida (Fluxo de Graça).
   */
  empowerSplash?: number;
  /**
   * A cura num aliado vai primeiro em quem fica com menos vida depois do golpe anunciado: o Golpe
   * Pesado no alvo do chefe e o Pulso em todos, já com as defesas de cada um. E a cura direta de
   * skill num aliado que vai levar o golpe anunciado vale +`bonus` (Triagem).
   */
  triage?: { bonus: number };
  /**
   * A cura direta de skill num aliado estende por estes segundos as curas contínuas que outros
   * heróis puseram nele (Luz Compartilhada).
   */
  hotExtend?: number;
  /**
   * Uma vez por luta, com todos os heróis vivos abaixo de `below` da vida, cura cada um em `pct`
   * da própria vida máxima, sem custo (Milagre).
   */
  miracle?: { below: number; pct: number };
  /**
   * O escudo de skill do herói que acaba sem ter sido gasto devolve esta fração da mana da skill,
   * na proporção do que sobrou do escudo (Escudo Residual).
   */
  shieldRefund?: number;
  /**
   * Cada herói de quem a purificação do herói tira um efeito ganha um escudo de `coef` × MATQ por
   * `seconds` (Véu de Luz). Não substitui um escudo maior.
   */
  purifyShield?: { coef: number; seconds: number };
  /**
   * No primeiro Golpe Pesado anunciado da luta, o alvo do chefe recebe um escudo de `coef` × MATQ
   * por `seconds`, sem custo e sem a skill nos slots (Previdência).
   */
  foresight?: { coef: number; seconds: number };
  /**
   * A cura que outro herói faz em quem está sob um escudo deste herói renova a duração do escudo
   * (Luz sobre Escudo).
   */
  shieldRenew?: boolean;
  /**
   * A cada Pulso (ou Talho) anunciado, o grupo vivo recebe um escudo de `coef` × MATQ por
   * `seconds`; recarga própria de `cooldown` segundos (Barreira Divina). Não substitui um escudo
   * maior e não conta para o recurso.
   */
  barrier?: { coef: number; seconds: number; cooldown: number };
  /** +`per` de ATQ e MATQ por inimigo vivo com o estado, até `max` inimigos (Ardor). */
  statePower?: { state: EnemyState; per: number; max: number };
  /** O alvo com o estado posto por este herói sofre +x de dano sagrado de qualquer herói (Juízo Coletivo). */
  stateHoly?: number;
  /**
   * `pct` do dano das skills do herói (não o do golpe básico) vira cura dividida entre os heróis
   * vivos; o preço: as curas diretas dele valem −`healCut` (Flagelo).
   */
  scourge?: { pct: number; healCut: number };
  /**
   * Depois de `every` usos da skill `skill`, o uso seguinte dela sai como `cast`, sem custo de
   * mana (Ira Divina: a cada 3 Luz Sagrada, a seguinte é um Castigo Divino).
   */
  nthCast?: { skill: string; every: number; cast: SkillDef };
  /** As curas contínuas do herói acumulam mais estas vezes no mesmo alvo (Árvore da Vida). */
  hotStacks?: number;
  /** As curas contínuas do herói duram × (1 + x). */
  hotTime?: number;
  /**
   * A cura contínua do herói que sobra num alvo de vida cheia fica guardada, até `seconds` dela, e
   * entra no próximo golpe que o alvo sofrer (Raízes Fundas).
   */
  hotBank?: { seconds: number };
  /**
   * A cura contínua da skill `skill` posta num aliado deixa uma cópia de `pct` no outro herói vivo
   * com menos vida (Floresta).
   */
  hotCopy?: { skill: string; pct: number };
  /** Cada cura contínua do herói de pé tira x do custo de mana das skills dele, até 10 (Estações). */
  hotMana?: number;
  /**
   * A cura direta que outro herói faz em quem tem uma cura contínua deste herói vale +x (Solo
   * Fértil).
   */
  hotBless?: number;
  /**
   * Com o recurso em `min` ou mais, a cada `every` segundos o herói cura cada herói vivo em
   * `coef` × MATQ, com os bônus de cura contínua dele (Coração do Bosque).
   */
  hotPulse?: { min: number; every: number; coef: number };
  /** Os DoTs do herói são veneno, causam +`bonus` e acumulam `stacks` vezes (Veneno Verde). */
  dotPoison?: { stacks: number; bonus: number };
  /**
   * A cura que vem do dano do herói e cai nele mesmo vale +`bonus`; com ele abaixo de `below` da
   * vida, ela vai para ele e não para o aliado com menos vida (Sanguessuga).
   */
  leechSelf?: { below: number; bonus: number };
  /**
   * `pct` do dano das skills do herói vira cura, e vale para os DoTs dele: o gancho de cura por dano
   * e o DoT que já cura passam a valer pelo menos isso. O preço: as curas diretas e contínuas dele
   * valem −`healCut` (Predador).
   */
  predator?: { pct: number; healCut: number };
  /** A Casca de Espinhos do herói devolve também x do golpe que o protegido sofreu (Espinhos por Toda Parte). */
  thornsBlow?: number;
  /** O inimigo com um DoT deste herói sofre +x de todo dano contínuo, de qualquer herói (Ferida Aberta). */
  openWound?: number;
  /**
   * Quando o inimigo morre, os DoTs do herói que estavam nele pulam para outro inimigo vivo, com a
   * duração inteira (Praga Viva).
   */
  dotJump?: boolean;
  /** Os lacaios que o chefe invoca nascem presos por estes segundos (Muralha de Espinhos). */
  summonRoot?: number;
  /** O inimigo lento ou preso sofre +x de chance de crítico de todo herói (Presa Fácil). */
  slowCrit?: number;
  /** +x de dano no alvo atordoado ou lento (debuff `velocidade`), no balde dos aumentos (Rede). */
  vsSlowed?: number;
  /**
   * × (1 + x) no dano do golpe básico e do segundo alvo dele (o Alcance). Negativo é preço (Um
   * Tiro, Uma Morte). Não mexe no que o golpe dá de recurso nem no golpe da segunda lâmina.
   */
  basic?: number;
  /** +x na chance de o golpe básico sair em dobro; soma com a Cadência do arco (Flecha na Corda). */
  doubleShot?: number;
  /** As skills listadas causam +`per` de dano por 1% de penetração do herói (Calibre). */
  penScale?: { skills: string[]; per: number };
  /**
   * O golpe básico que acerta deixa o alvo Sangrando: `coefPerSec` do ATQ por segundo por
   * `seconds`, até `max` camadas (a nova toma o lugar da mais velha). Com `state`, só em alvo com
   * o estado (Sangue na Trilha: o Marcado). Conta como dano de golpe básico; `src` é o nome da
   * fonte na tela.
   */
  hitBleed?: {
    src: string;
    state?: EnemyState;
    coefPerSec: number;
    seconds: number;
    max: number;
  };
  /**
   * Depois de lançar uma skill, o que falta para o próximo golpe básico cai esta fração: com 1,
   * ele sai na hora (Passo de Caça).
   */
  swingReset?: number;
  /**
   * Com o recurso cheio começa a rajada: cada golpe básico gasta 1/`shots` do teto do recurso, sai
   * em dobro e não enche o recurso; o segundo não gasta munição. Acaba quando o recurso não paga o
   * próximo golpe (Tempestade de Flechas). Com o recurso preso (`resHoldUntil`), a rajada não gasta.
   * `pct` é quanto do dano de um golpe o segundo causa (1 se faltar).
   */
  volley?: { shots: number; pct?: number };
  /**
   * Na quebra da Postura, a janela de Vulnerável dura +`seconds` e cada herói vivo cura
   * `healPct` da própria vida por segundo enquanto ela dura (Fúria da Floresta).
   */
  breakWindow?: { seconds: number; healPct: number };
  /**
   * O dano direto do herói é zero: o golpe básico, o golpe das skills e o retorno da Casca. O dano
   * contínuo segue (o preço da Árvore da Vida).
   */
  noDirect?: boolean;
  /** O dano direto do herói vale −x; o contínuo segue (o preço do Mestre dos Venenos). */
  directCut?: number;
  /**
   * +x de dano no inimigo que NÃO mira o herói, no balde dos aumentos (Pelas Costas). Negativo é
   * preço (Sozinho no Escuro).
   */
  vsUnaware?: number;
  /** +x de dano no inimigo que mira o herói, no balde dos aumentos (Sozinho no Escuro). */
  vsAware?: number;
  /** +x de dano no alvo atordoado ou Vulnerável, no balde dos aumentos (Oportunista). */
  vsHelpless?: number;
  /** O primeiro golpe do herói em cada inimigo é crítico (Primeiro Sangue). */
  firstBlood?: boolean;
  /**
   * A skill que gasta o recurso (gasto variável ou tudo) e sai com `min` ou mais dele ganha
   * +`value` de chance de crítico (Sangue Frio).
   */
  spendCrit?: { min: number; value: number };
  /**
   * Na quebra da Postura o recurso do herói enche e as skills dele que gastam o recurso (gasto
   * variável ou tudo) ficam prontas (Hora Certa).
   */
  breakFinish?: boolean;
  /** Os DoTs que as skills e os golpes do herói põem duram × (1 + x). */
  dotTime?: number;
  /**
   * O golpe básico que acerta deixa um veneno fraco (`coefPerSec` do ATQ por segundo, por
   * `seconds`), que acumula até `max` no mesmo alvo (Lâminas Banhadas). `hitPoisonMax` sobe o teto
   * de quem já tem o nó (Mestre dos Venenos).
   */
  hitPoison?: { coefPerSec: number; seconds: number; max: number };
  hitPoisonMax?: number;
  /**
   * Os venenos do herói causam +`per` por veneno dele vivo no alvo, contando até `max` venenos
   * (Dose Letal).
   */
  poisonMass?: { per: number; max: number };
  /**
   * Quando o inimigo morre, esta fração dos venenos do herói que estavam nele (arredondada para
   * cima) pula para outro inimigo vivo, com a duração inteira (Veneno no Sangue). Quem tem o
   * `dotJump` já pula tudo.
   */
  poisonJump?: number;
  /**
   * O inimigo causa −`per` de dano por veneno do herói vivo nele, contando até `max` venenos
   * (Toxina Debilitante).
   */
  poisonWeaken?: { per: number; max: number };
  /**
   * A cada `every` segundos, os venenos do herói no alvo dele causam de uma vez o que dariam em
   * `seconds` segundos, e seguem (Praga). É dano contínuo.
   */
  poisonBurst?: { every: number; seconds: number };
  /** Cada esquiva cura x da vida máxima do herói (Sangue por Sangue). */
  dodgeHeal?: number;
  /** Cada esquiva tira `seconds` da recarga da skill `skill` (Mil Cortes). */
  dodgeCooldown?: { skill: string; seconds: number };
  /**
   * Uma vez por luta, quando um tanque cai, os inimigos que o miravam viram para o herói por
   * `seconds`, e ele ganha +`dodge` de esquiva nesse tempo (Distração).
   */
  standIn?: { seconds: number; dodge: number };
  /** +x no dano das skills de cada escola: soma no bônus da skill, com os ganchos `bonus`. */
  school?: Partial<Record<School, number>>;
  /** +x no dano das skills de área (soma com o `areaBonus` da arma). */
  areaBonus?: number;
  /** ± na fração do `manaGuard` do herói (o Véu de Mana); o resultado não desce de zero. */
  veil?: number;
  /**
   * As skills mágicas da escola critam com esta fração da chance de crítico do herói (Mente
   * Afiada). Sem o campo, magia não crita.
   */
  schoolCrit?: { school: School; pct: number };
  /** +`per` de dano por fração de mana que o herói tem acima de `above` (Reserva de Poder). */
  manaPower?: { above: number; per: number };
  /**
   * Enquanto vale o buff de grupo `group` posto por este herói, cada skill de recarga base de
   * `minCooldownMs` ou mais que um aliado lança devolve `pct` da mana máxima a ele (Condutor Vivo).
   */
  castMana?: { group: string; minCooldownMs: number; pct: number };
  /**
   * Com a mana em `above` (fração) ou mais, a próxima skill com escola e recarga base de
   * `minCooldownMs` ou mais gasta `spend` da mana máxima a mais e sai com +`bonus` de dano
   * (Singularidade).
   */
  overflow?: {
    above: number;
    minCooldownMs: number;
    spend: number;
    bonus: number;
  };
  /** O inimigo com o estado causa −`value` de dano (Geada). */
  stateWeak?: { state: EnemyState; value: number };
  /**
   * As lentidões que o herói põe (o debuff de velocidade) valem inteiras no chefe: o `bossValue`
   * delas não conta (Inverno Eterno).
   */
  slowBoss?: boolean;
  /**
   * O golpe básico físico que acerta o herói deixa quem bateu no estado por `seconds`, com a
   * lentidão (`bossSlow` no chefe) no grupo de debuff do estado (Armadura de Gelo).
   */
  struckState?: {
    state: EnemyState;
    seconds: number;
    slow: number;
    bossSlow: number;
  };
  /**
   * A cada `every` skills da escola que o herói lança, a skill `cast` sai de graça: sem custo,
   * sem recarga e fora da vez. `posture` é a fração da barra de Postura que ela tira do chefe
   * (Era do Gelo). Irmão do `nthCast`, por escola.
   */
  schoolCast?: {
    school: School;
    every: number;
    cast: SkillDef;
    posture?: number;
  };
  /**
   * O acerto de uma skill da escola renova a duração dos DoTs do tipo que o herói tem no alvo
   * (Combustível).
   */
  feedDots?: { school: School; kind: DotKind };
  /**
   * Cada inimigo vivo com um DoT do tipo, deste herói, devolve `pct` da mana máxima dele por
   * segundo (Calor).
   */
  dotMana?: { kind: DotKind; pct: number };
  /**
   * Uma vez por corrida, o golpe que mataria o herói não mata: ele causa `coef` × MATQ em todos os
   * inimigos e fica com `hpPct` da vida e `mpPct` da mana (Fênix).
   */
  rebirth?: { coef: number; hpPct: number; mpPct: number };
  /**
   * Dano Adiado (Monge): `pct` de cada golpe sofrido, depois das defesas e dos escudos, não entra
   * na hora: vira dívida, paga em `seconds` a contar do último golpe adiado. Não diminui o total,
   * espalha. O dano contínuo do chefe e o Cataclismo não são adiados.
   */
  stagger?: { pct: number; seconds: number };
  /** Do golpe maior que `above` da vida máxima, mais `extra` vai para a dívida (Pele de Pedra). */
  staggerBig?: { above: number; extra: number };
  /** Esta fração da cura contínua que sobraria no herói apaga dívida (Dívida Partilhada). */
  debtHot?: number;
  /**
   * Com a dívida acima de `above` da vida máxima, o herói sofre −`cut` e gera +`threat` de
   * ameaça (Montanha Imóvel).
   */
  debtGuard?: { above: number; cut: number; threat: number };
  /** O herói não esquiva (o preço do Inabalável). */
  noDodge?: boolean;
  /** O teto de esquiva do herói, no lugar do geral de 60% (Intocável). */
  dodgeCap?: number;
  /** O herói não tem Dano Adiado (o preço do Intocável). */
  noStagger?: boolean;
  /** Cada golpe que entra no herói vale +x (o preço do Intocável). */
  takenMore?: number;
  /** Depois de esquivar, o próximo golpe básico do herói é crítico (Passo Leve). */
  dodgeCrit?: boolean;
  /**
   * Com a assinatura de Ímpeto valendo no grupo, o herói ganha o mesmo valor em velocidade de
   * ataque (Vento a Favor).
   */
  impetoHaste?: boolean;
  /**
   * A cada `every` esquivas, o próximo uso da skill `skill` causa o golpe dela `hits` vezes
   * (Mil Palmas).
   */
  dodgeCombo?: { every: number; skill: string; hits: number };
  /**
   * Quando é este herói que quebra a Postura, a janela de Vulnerável dura +`seconds`; não soma
   * com outro prolongamento, vale o maior (Abrir a Guarda).
   */
  breakOwn?: { seconds: number };
  /** As provocações do herói não pegam (o preço do Caminho do Punho). */
  noTaunt?: boolean;
  /** + no valor das poções que o herói arremessa (Alquimista: os nós do Boticário). */
  potionThrow?: number;
  /** As poções que o próprio herói bebe valem +x (Mestre das Poções). */
  potionSelf?: number;
  /** A recarga das poções do herói ÷ (1 + x): bebe mais vezes (Mestre das Poções). */
  potionHaste?: number;
  /**
   * Os outros heróis bebem as próprias poções com +`value` e com a recarga −`cooldown`,
   * enquanto quem tem o nó estiver de pé (Farmácia de Campo).
   */
  potionAura?: { value: number; cooldown: number };
  /**
   * A poção arremessada em quem tem cura contínua ou escudo de outro herói vale +x (Receita da
   * Casa).
   */
  potionSynergy?: number;
  /** Mão Certa: a poção arremessada em quem está abaixo de `below` da vida vale +`value`. */
  potionLow?: { below: number; value: number };
  /**
   * A cada `every` do recurso gasto, a próxima poção de vida que o herói usa, bebida ou
   * arremessada, não sai do estoque (Destilar).
   */
  distill?: { every: number };
  /**
   * Uma vez por luta, com um aliado abaixo de `below` da vida, sai sozinha uma poção arremessada
   * de `mult` que não gasta estoque (Panaceia Viva).
   */
  autoTonic?: { below: number; mult: number };
  /**
   * A poção arremessada num aliado leva junto uma poção de mana do estoque de quem lança, para o
   * aliado com menos mana (Juramento do Boticário).
   */
  throwMana?: boolean;
  /** O dano das skills do herói (não o do golpe básico) vale −x (o preço do Juramento). */
  skillCut?: number;
  /** Os debuffs que o herói põe nos inimigos duram × (1 + x). */
  debuffTime?: number;
  /** +x de dano em alvo com algum estado, no balde dos aumentos (Corrosivo). */
  vsStated?: number;
  /**
   * Cada estado diferente no alvo, até `max`, faz ele sofrer +`per` de dano de todo o grupo,
   * enquanto quem tem o nó estiver de pé (Ponto de Fusão).
   */
  stateMelt?: { per: number; max: number };
  /**
   * O DoT que outro herói põe num alvo com o debuff de Exposição deste herói dura × (1 + x)
   * (Toxicologia).
   */
  corrodedDots?: number;
  /** O inimigo com uma queimadura do herói causa −x de dano (Terra Arrasada). */
  burnWeaken?: number;
  /**
   * Com o recurso cheio, a skill `skill` gasta tudo, causa +`perPoint` por ponto e detona os DoTs
   * do próprio herói nos inimigos que atinge: o que faltava deles sai na hora e eles acabam (Grande
   * Explosão; os DoTs dos aliados ficam, D110).
   */
  fullDump?: { skill: string; perPoint: number };
  /**
   * `ofDamage` do dano de fogo do herói (a skill da escola e a queimadura) vira vida nele, até
   * `perSecond` da vida MÁXIMA por segundo: a conta do Roubo de vida do equipamento, num balde
   * só dele (D110).
   */
  fireLeech?: { ofDamage: number; perSecond: number };
}

/** Um herói na luta: os derivados já calculados, o kit na ordem de prioridade e as poções. */
/** O que só uma família de arma faz na luta (D79). Cada campo é de uma família. */
export interface WeaponIdentity {
  /** Adaga, Ferir: cada golpe básico que acerta renova a duração dos DoTs do herói no alvo. */
  dotRefresh?: boolean;
  /**
   * Espada, Aparar: + na chance de bloqueio (com ou sem escudo) e, ao bloquear, o revide: um golpe
   * de `riposte` do golpe básico em quem bateu.
   */
  parry?: { block: number; riposte: number };
  /** Maça: + no dano sagrado. */
  holyBonus?: number;
  /** Arco, Cadência: chance de o tiro básico sair em dobro. */
  doubleShot?: number;
  /** Lança, Alcance: o golpe básico pega um segundo inimigo com esta fração do dano. */
  reach?: number;
  /**
   * Bastão, Harmonia: a cura, a cura contínua e o escudo do herói usam o maior entre o MATQ e o ATQ
   * de skill (como a skill de dano, que já é híbrida).
   */
  hybridHeal?: boolean;
  /** Machado, Talho: crítico de golpe básico deixa Sangrando (fração do golpe básico por segundo). */
  critBleed?: { coefPerSec: number; durationMs: number };
  /** Besta, Virote: + no golpe físico da skill de um golpe só. */
  singleShot?: number;
  /** Cajado, Canalização: + na magia com conjuração ou com recarga base a partir de `cooldownMs`. */
  channel?: { bonus: number; cooldownMs: number };
  /** Punhal: a cada `every` golpes básicos que acertam, a segunda lâmina dá um golpe de `mult`. */
  offDagger?: { every: number; mult: number };
}

export interface FighterInput {
  cls: ClassId;
  stats: HeroStats;
  role: "tanque" | "suporte" | "dps";
  /**
   * A build solta as explosões (D94): a skill de dano grande sai mesmo com a ameaça do herói perto
   * da do tanque. Sem o campo, segura (`threat.burstGuard`).
   */
  burstFree?: boolean;
  skills: SkillDef[];
  /**
   * Rank de Potência (+5% por rank acima do 1) aplicado na hora da luta. Skills já compiladas com a
   * Potência de cada uma vêm com 1 aqui.
   */
  potencyRank: number;
  /** Traço da classe (§6). */
  lifesteal?: number;
  blockBonus?: number;
  /**
   * "Cura causada" (traço do padre, maça e afixo, somados): × em toda cura de skill do herói, a que
   * escala com MATQ e a que é fração da vida máxima (D75). Fora: roubo de vida, cura que vem do dano
   * causado, regeneração e poção.
   */
  healBonus?: number;
  hotBonus?: number;
  poisonBonus?: number;
  /** + chance de crítico plana, no golpe básico e nas skills (soma com o buff de crítico). */
  critBonus?: number;
  /** + esquiva plana (soma com o buff de esquiva). */
  dodgeBonus?: number;
  /** + no dano contínuo que as skills do herói põem. */
  dotBonus?: number;
  /** + na cura que vem do dano do herói (o gancho de cura por dano e o DoT que cura). */
  leechBonus?: number;
  /** Auto-ataque mágico (fração do MATQ) de quem empunha arma mágica: o do cajado e do cetro, 60%. */
  magicAutoAttack?: number;
  /**
   * Traço do mago, Véu de Mana (D76): `pct` de cada golpe sofrido (já com as defesas) é pago com
   * mana, 1 por ponto de dano, sem levar a mana abaixo de `floor` (fração da mana máxima). Com o
   * Escudo de Mana ativo vale o maior dos dois, não a soma.
   */
  manaGuard?: { pct: number; floor: number };
  /** Especial do machado (§9.2): +x no dano das skills de área (sala inteira), golpe e DoT. */
  areaBonus?: number;
  /**
   * Especial do martelo (§9.2): cada golpe físico que acerta (ataque básico ou golpe de skill) tem
   * `chance` de atordoar o alvo por `durationMs`. Lacaio e elite; chefe nunca é atordoado.
   */
  weaponStun?: { chance: number; durationMs: number };
  /**
   * Especial do martelo na Postura (Fase 4 do rework): o impacto de tudo o que este herói faz vale
   * × isto na barra do chefe. Sem o campo, 1.
   */
  impactMult?: number;
  /** O recurso de classe (Fase 3 do rework); sem o campo, o herói não tem e nada muda. */
  resource?: ResourceInput;
  /** Os nós de trilha que a luta lê (Fase 3 do rework); sem o campo, nenhum. */
  talents?: Talents;
  /** Mãos da arma: só para o efeito que pede arma de duas mãos (`requires`). */
  hands?: 1 | 2;
  /**
   * + no dano que o herói causa, somado no balde dos aumentos dele (com o buff próprio de dano, o
   * estado do recurso e os nós condicionais): os aumentos somam entre si, não multiplicam.
   */
  damageBonus?: number;
  /** × em todo dano que o herói causa, fora do balde: é preço (a Fortaleza cobra −20%). */
  damageMult?: number;
  /** + no dano sagrado do herói (soma com o da maça). */
  holyBonus?: number;
  /** + no valor dos escudos que o herói põe. */
  shieldBonus?: number;
  /** A DEF do escudo equipado, para o golpe que a soma ao ataque (Golpe de Escudo); sem escudo, 0. */
  shieldDef?: number;
  /**
   * As identidades de arma da Fase 2 do rework (D79), como a luta as lê. Vêm da família da arma e
   * da mão secundária (`weaponIdentity`, fighter.ts); sem o campo, o herói não tem nenhuma.
   */
  weapon?: WeaponIdentity;
  /**
   * Afixo "Resistência a efeitos" (§9.5), somado e já no teto: os efeitos negativos que o chefe põe
   * neste herói (Maldição, Sangramento, Veneno e Drenar Mana) duram esta fração a menos.
   */
  effectRes?: number;
  /**
   * Os afixos de luta do equipamento que nenhum traço ou nó de trilha faz (Fase 6). Os outros afixos
   * de luta somam em campos que já existiam (escudo, impacto, duração, poção, alvo com estado,
   * ganho de recurso).
   */
  gear?: {
    /**
     * O golpe básico e o golpe de skill somam esta fração do ataque de skill do herói ao dano,
     * antes da defesa do alvo. Dano contínuo, revide e gancho de skill não são golpe. O tanto por
     * golpe não depende da arma: vale mais em quem bate muitas vezes.
     */
    hitDamage?: number;
    /** O golpe que pega o grupo inteiro (Pulso, Talho) entra esta fração menor. */
    areaCut?: number;
    /** Cada bloqueio e cada esquiva curam esta fração da vida máxima. */
    guardHeal?: number;
    /**
     * Roubo de vida do equipamento: o dano causado devolve vida até esta fração da vida máxima por
     * segundo (`gearLeech` no config). Não soma ao `lifesteal`, que é fração do dano e não tem teto.
     */
    leech?: number;
  };
  /**
   * A munição do arco e da besta com estoque (D75; só na corrida de verdade). Cada ataque básico
   * gasta 1 da carga da vez; ao zerar, o herói passa para a próxima carga e os derivados dele trocam
   * (o bônus da munição está no ATQ). Sem carga nenhuma atira improvisado, com `empty`. Sem o campo
   * (simulador, perfil de referência), a munição de `stats` não acaba.
   */
  ammo?: {
    /** Na ordem em que o herói atira (balance/ammo.ts): a escolhida e depois a mais barata. */
    loads: { grade: AmmoGrade; stock: number; stats: HeroStats }[];
    /** Os derivados sem munição nenhuma (tiro improvisado). */
    empty: HeroStats;
  };
  /**
   * Cura de cada poção e o estoque. Sem `hpStock`/`mpStock` o estoque é um só (o gabarito); com eles,
   * vida e mana têm cada uma o seu (o herói de verdade, Fase 8).
   */
  potions: {
    hp: number;
    mp: number;
    stock: number;
    hpStock?: number;
    mpStock?: number;
    /** Recarga depois de beber, por tipo (D35: a poção maior demora mais); sem ela, a do config. */
    hpCooldownMs?: number;
    mpCooldownMs?: number;
  };
  /** Limiares de poção (fração): vida antes de mana. */
  potionAt?: { hp: number; mp: number };
}

export type ArchetypeKey =
  | "lacaio"
  | "elite"
  | "chefeMenor"
  | "chefe"
  | "regional";

/** Um inimigo: os números já gerados (Fase 6 gera; aqui chegam prontos). */
export interface EnemyInput {
  archetype: ArchetypeKey;
  level: number;
  hp: number;
  family?: Family;
  /** Golpe bruto (antes da defesa do herói) e ataques por segundo. */
  autoRaw: number;
  attacksPerSecond: number;
  /**
   * Postura: o impacto das skills enche a barra e, cheia, o inimigo fica Vulnerável e a barra volta
   * `growth` maior (padrão: o da configuração). Sem o campo, o inimigo não tem Postura.
   */
  /**
   * `hpPerBar` (Fase 4 do rework): todo dano dos heróis também enche a barra — dano igual a esta
   * fração da vida máxima do inimigo vale uma barra do tamanho inicial (`max`). Sem o campo, só o
   * impacto das skills enche.
   */
  posture?: { max: number; growth?: number; hpPerBar?: number };
  /** Auto-ataque mágico (lacaios mágicos a partir da região 2). */
  magicAuto?: boolean;
  /** Golpe Pesado: múltiplo do golpe, certeiro, no alvo. */
  buster?: { everySeconds: number; mult: number };
  /** Pulso Sombrio: mágico, em todos. D71: `magic: false` é o Talho do chefe físico (DEF, esquiva e bloqueio). */
  pulse?: { everySeconds: number; raw: number; magic?: boolean };
  /**
   * Cataclismo: fração do HP máximo de cada herói, dano verdadeiro. `pct` é o primeiro pulso; cada
   * pulso seguinte tira `growth` a mais (D89; sem o campo, todo pulso é igual).
   */
  cataclysm?: {
    atSeconds: number;
    pct: number;
    everySeconds: number;
    growth?: number;
  };
  /**
   * Maldição (§12.3, desde o 40) e, desde a D71, o DoT do chefe em geral: a cada N s, `targets` não
   * tanques (ou o grupo todo) ganham um DoT por até `maxSeconds`, que a purificação tira.
   * `pctPerSecond`: fração do HP máx./s, dano verdadeiro (a Maldição até a D71). `rawPerSecond`: golpe
   * bruto por segundo, cortado pela defesa (MDEF no mágico, DEF no físico) e pela diferença de nível —
   * calibrado na referência do nível, pesa mais em quem está abaixo dela.
   */
  curse?: {
    everySeconds: number;
    maxSeconds: number;
    pctPerSecond?: number;
    rawPerSecond?: number;
    /** Sem o campo, mágico. */
    magic?: boolean;
    /** O nome do DoT (o efeito no herói e a mecânica anunciada); sem o campo, "maldicao". */
    kind?: BossDot;
    /** Quantos não tanques pega (sem o campo, 1), ou o grupo inteiro. */
    targets?: number | "grupo";
  };
  /**
   * Invocação (desde o 70): `count` lacaios do nível do chefe a cada N s. D71: `hunt` — cada um
   * nasce mirando um não tanque (o tanque tem de puxar); `priority` — os heróis de dano trocam de
   * alvo para os invocados (o chefe fica para o tanque e o suporte até o campo limpar).
   */
  summon?: {
    everySeconds: number;
    count: number;
    minion: EnemyInput;
    hunt?: boolean;
    priority?: boolean;
  };
  /** D71: a variação do chefe (o que o Pulso e o DoT cobram), para a tela. */
  variant?: BossVariant;
  /** Drenar Mana (desde o 100): conjuradores perdem x da MP máx./s por N s. */
  manaDrain?: {
    everySeconds: number;
    pctPerSecond: number;
    durationSeconds: number;
  };
  /** Investida (desde o 100): golpe × mult num não tanque sorteado, não provocável. */
  charge?: { everySeconds: number; mult: number };
  /**
   * Marca de Execução (Fase 4, desde o 70): a cada N s o chefe marca um não tanque; `delaySeconds`
   * depois, um golpe de `mult` × o golpe dele cai no marcado. A Postura quebrada cancela a marca.
   */
  execution?: { everySeconds: number; delaySeconds: number; mult: number };
  /**
   * Conjuração (Fase 4, desde o 100): a cada N s o chefe prepara por `castSeconds`; se terminar,
   * `raw` de dano em todo o grupo (mágico; `magic: false` no chefe físico). A Postura quebrada
   * interrompe.
   */
  conjure?: {
    everySeconds: number;
    castSeconds: number;
    raw: number;
    magic?: boolean;
  };
  /** Carapaça (Fase 4, desde o 150): o chefe sofre `reduction` a menos até a Postura quebrar uma vez. */
  armor?: { reduction: number };
  /**
   * Peste (Fase 4, desde o 200): um DoT num herói. Cada aplicação no mesmo herói soma uma camada
   * (até `maxStacks`) e, se expirar sem ser purificada, pula para outro herói vivo com as camadas.
   * `rawPerSecond` é o golpe bruto por segundo de uma camada (cortado pela defesa, como o DoT da D71).
   */
  plague?: {
    everySeconds: number;
    seconds: number;
    rawPerSecond: number;
    maxStacks: number;
    magic?: boolean;
  };
  /** Fases (desde o 150): abaixo de `at` do HP, dano × damageMult e intervalos × intervalMult. */
  phase?: { at: number; damageMult: number; intervalMult: number };
  /** Fase final do Chefe de Região: abaixo de `at`, x do HP máx. de cada herói a cada N s (verdadeiro). */
  finalPhase?: { at: number; pct: number; everySeconds: number };
}

/** O que passa de uma sala para a outra (HP, mana, poções, recargas que faltam). */
export interface HeroCarry {
  hp: number;
  mp: number;
  alive: boolean;
  pots: number;
  /** Estoques separados (quando o lutador os tem). */
  hpPots?: number;
  mpPots?: number;
  /** O que sobrou de cada carga de munição, na ordem de `FighterInput.ammo.loads`. */
  ammo?: number[];
  /** Segundos que faltam de cada recarga. */
  cooldowns: Record<string, number>;
  revived: boolean;
  cheatedDeath: boolean;
  /** O recurso de classe que passa para a próxima sala (já com o `carryPct`). */
  resource?: number;
  /** Segundos que faltam para cada carga das skills com cargas (`SkillDef.charges`). */
  charges?: Record<string, number[]>;
  /** A Intervenção Divina já saiu nesta corrida. */
  intervened?: boolean;
  /** A dívida do Dano Adiado que ficou por pagar: segue para a próxima sala. */
  debt?: number;
  /** Destilar: o recurso gasto que ainda não virou poção. */
  distilled?: number;
}

export interface FightOptions {
  /** Teto da luta em segundos. */
  maxSeconds: number;
  /** "esperado" = valor médio de cada rolagem (calibragem e paridade); "aleatorio" = rolagens de verdade. */
  mode: "esperado" | "aleatorio";
  /** Fonte de números em [0, 1) para o modo aleatório. */
  random?: { next(): number };
  /** Estado de cada herói vindo da sala anterior (corrida de várias salas). */
  carry?: (HeroCarry | undefined)[];
  /** Grava um quadro por segundo para a tela da corrida (custa um pouco; o simulador não liga). */
  record?: boolean;
  /**
   * Com `record`: cada quadro leva também a linha do tempo (`ev`), os acontecimentos um a um, na
   * ordem e com o décimo de segundo em que saíram, e os avisos das mecânicas do chefe. Sem o campo, os
   * quadros são os de sempre, byte a byte.
   */
  timeline?: boolean;
}

export interface FighterResult {
  cls: ClassId;
  damage: number;
  autoDamage: number;
  healed: number;
  hpPct: number;
  potionsUsed: number;
  /** Ataques básicos (com arco ou besta, cada um gasta 1 munição enquanto houver). */
  autos: number;
  /** A munição que saiu do estoque nesta luta, por tipo (só com `FighterInput.ammo`). */
  ammoUsed?: AmmoStock;
  /** Poções bebidas de cada tipo (o total é `potionsUsed`). */
  hpPotions: number;
  mpPotions: number;
  alive: boolean;
  /** Quantas vezes cada skill saiu. */
  casts: Record<string, number>;
  /**
   * A contribuição além de dano e cura (Fase 1 do rework; só leitura, não muda a luta). `taken`: o
   * dano que chegou à vida deste herói, depois de defesa, bloqueio, escudos e mana. `absorbed`: o
   * dano que os escudos postos por ele seguraram, nele ou num aliado. `dodges` e `blocks`: quantos
   * golpes ele esquivou e bloqueou (no modo esperado, pela taxa média).
   */
  taken: number;
  absorbed: number;
  dodges: number;
  blocks: number;
  /**
   * O impacto que este herói pôs na Postura dos inimigos (só quando algum tem a barra): o que encheu
   * de verdade, já com os nós de impacto e o martelo; o que caiu no inimigo Vulnerável não conta.
   */
  impact?: number;
  /** O recurso de classe nesta luta: quanto entrou, quanto as skills gastaram e com quanto acabou. */
  resource?: { gained: number; spent: number; end: number };
  /**
   * O Dano Adiado nesta luta (só de quem tem): quanto virou dívida, quanto dela foi pago com vida,
   * quanto foi apagado e quanto ficou por pagar.
   */
  debt?: { deferred: number; paid: number; purged: number; end: number };
  /** Ameaça no fim, em cada inimigo (na ordem de `enemiesLeft`, invocados no fim). */
  threat: number[];
  /** Estado no fim, para a próxima sala. */
  carry: HeroCarry;
}

/** Atores nos eventos da tela: heróis pelo índice (0–3), inimigos por 100 + índice na luta. */
export const FOE_BASE = 100;

/** D71: o DoT de chefe que a purificação tira (a Maldição mágica; o Sangramento e o Veneno físicos). */
export type BossDot = "maldicao" | "sangramento" | "veneno";

/**
 * D71 (28/11/2026, o dono: "variações de Bosses… alguns vão dar dano por segundo mágico e outros
 * sangramentos ou venenos físicos, assim desafiamos todos os tipos de defesas"): arcano — Pulso e
 * Maldição mágicos (MDEF); sanguinário — Talho físico em todos e Sangramento em dois não tanques (DEF);
 * peçonhento — Talho físico e Veneno no grupo todo (DEF).
 */
export type BossVariant = "arcano" | "sanguinario" | "peconhento";

/** Mecânica de chefe anunciada na tela (§12.3). */
export type MechanicEvent =
  | "golpe-pesado"
  | "pulso"
  | "talho"
  | "maldicao"
  | "sangramento"
  | "veneno"
  | "invocacao"
  | "dreno"
  | "investida"
  | "fase"
  /** Fase 4 do rework: a Postura do chefe quebrou (ele fica Vulnerável). */
  | "quebra"
  /** Fase 4: a Marca de Execução, a Conjuração e a Peste. */
  | "marca"
  | "conjuracao"
  | "peste";

/**
 * Um evento da luta para a tela da corrida (Fase 8). Dano e cura vêm somados por segundo, por autor,
 * alvo e origem ("auto" = ataque básico; senão o id da skill ou da mecânica).
 */
/** O tipo de um DoT na tela: veneno, queimadura, sangramento, ou "dot" (a cor vem do elemento). */
export type DotKind = "veneno" | "queimadura" | "sangramento" | "dot";

export type FightEvent =
  /**
   * Ataque básico (herói ou monstro); `bl`: "erro" quando não acertou (o herói esquivou do monstro,
   * ou o herói errou o monstro, 26/11/2026) ou "bloqueio" quando o herói bloqueou.
   */
  | {
      k: "golpe";
      a: number;
      b: number;
      v: number;
      bl?: "erro" | "bloqueio";
      /** Crítico (o número sai amarelo; 26/11/2026). */
      cr?: true;
    }
  /** Skill de herói ou mecânica de monstro; `cura` quando curou; `bl: "erro"` quando a skill errou. */
  | {
      k: "magia";
      a: number;
      b: number;
      v: number;
      s: string;
      cura?: true;
      bl?: "erro";
      cr?: true;
      /** Tique de DoT e o tipo dele (a cor do número e sem o golpe animado; 26/11/2026). */
      dt?: DotKind;
    }
  /** O herói soltou a skill (aparece mesmo quando ela não dá dano nem cura). */
  | { k: "lanca"; a: number; s: string }
  /**
   * `xp`: o XP que este abate vale a cada herói (a corrida preenche; sem o bônus de fim da vitória e
   * sem o corte da derrota, D130, que só entram no fechamento).
   */
  | { k: "abate"; b: number; xp?: number[] }
  | { k: "queda"; b: number }
  | { k: "pocao"; a: number; v: number; mana?: true }
  | { k: "mecanica"; a: number; s: MechanicEvent; b?: number }
  /** Fase 4: o aviso de uma mecânica, quando a janela dela abre (antes do golpe). */
  | WarnEvent
  /** O Cataclismo como buff do chefe que cresce: `n` marcas (uma por pulso; D24). */
  | { k: "cataclismo"; a: number; n: number };

/**
 * O aviso de uma mecânica de chefe (Fase 1 do rework): sai quando o contador dela entra na janela de
 * `cfg.monsters.warningSeconds`, antes do golpe, e não junto com ele. `in`: décimos de segundo até
 * cair; `b`: quem o chefe mira agora (só nas mecânicas que vão no alvo).
 */
export interface WarnEvent {
  k: "aviso";
  a: number;
  s: MechanicEvent;
  b?: number;
  in: number;
}

/** Um escudo segurou `v` de um golpe (inteiro ou em parte); `s`: a skill do escudo. */
export interface AbsorbEvent {
  k: "absorve";
  a: number;
  b: number;
  v: number;
  s?: string;
}

/**
 * Um acontecimento na linha do tempo da luta (Fase 1 do rework), para a tela tocar a luta na ordem em
 * que ela foi. É o mesmo `FightEvent`, mas um por acontecimento (nada somado por segundo) e com `t`,
 * o décimo de segundo dentro do quadro (0–9). O que é contínuo (tique de DoT, de HoT e de DoT de
 * chefe) vem somado no segundo, com `fl`. O `lanca` de skill com conjuração traz `c`, o tempo dela
 * em décimos. `rv` marca a cura que se repete a cada golpe dado ou recebido, sem ninguém lançar (o
 * roubo de vida do item, da classe e do DoT, a vida ao bloquear ou esquivar): a tela a mostra com um
 * sinal discreto, no lugar do efeito das skills de cura.
 */
export type TimelineBody = FightEvent | WarnEvent | AbsorbEvent;
export type TimelineEvent = TimelineBody & {
  t: number;
  fl?: true;
  c?: number;
  rv?: true;
};

/**
 * Um efeito ativo num herói ou inimigo no fim do segundo (26/11/2026, só para a tela: gravar não
 * muda a luta). `s`: a skill que pôs (ou a mecânica do chefe, "maldicao" e "drenar").
 */
export interface FrameStatus {
  s: string;
  k:
    | "buff"
    | "debuff"
    | "dot"
    | "hot"
    | "escudo"
    | "mana"
    | "atordoado"
    | "provocado"
    /** Um estado com nome no inimigo (`s`: "julgado"). */
    | "estado";
  /** O atributo do buff ou do debuff (poder, reducao, lentidao…). */
  st?: string;
  /** Segundos que faltam (para cima). */
  t: number;
  /** Camadas (DoT ou HoT da mesma skill e do mesmo autor). */
  n?: number;
  /**
   * Quem pôs: o herói (índice), nos efeitos dos inimigos e nos de grupo; o inimigo
   * (`FOE_BASE` + índice), no efeito negativo do herói.
   */
  a?: number;
  /** O que o escudo ainda segura. */
  v?: number;
  /** O valor do bônus ou da redução, em fração (0,15 = 15%): a explicação do ícone escreve. */
  p?: number;
  /** De onde veio o atordoamento ou o estado com nome: a skill, o nó ou "arma". */
  o?: string;
  /**
   * No DoT: o tipo dele, o mesmo do número (`dt`). A marca pinta por ele e não pelo elemento da
   * skill: a Nevasca e os Espinhos (DoT mágico) apareciam como queimadura e a Queimadura da
   * Explosão de Fogo (que vem da mecânica) como veneno (26/11/2026).
   */
  dk?: DotKind;
}

/**
 * A ameaça de um inimigo no fim do segundo (26/11/2026, só para a tela): `a` é o herói que ele
 * mira (índice; −1: ninguém) e `p` a ameaça de cada herói em % da do alvo (100 = o alvo; quem passa
 * de `cfg.threat.switchAt` × 100 puxa o monstro). Herói caído: 0.
 */
export interface FrameAggro {
  a: number;
  p: number[];
}

/** O estado no fim de um segundo da luta: vida e mana dos heróis, vida de cada inimigo. */
export interface FightFrame {
  /** O segundo da luta (1, 2, …). */
  s: number;
  h: number[];
  m: number[];
  x: number[];
  e: FightEvent[];
  /** Os efeitos ativos de cada herói (`h`) e inimigo (`x`); sem nenhum, o campo não vem. */
  u?: { h: FrameStatus[][]; x: FrameStatus[][] };
  /** A ameaça de cada inimigo (null: caído); só nas salas, não no descanso. */
  g?: (FrameAggro | null)[];
  /**
   * A munição que cada herói ainda tem no fim do segundo (−1: não usa munição com estoque). Só vem
   * quando alguém do grupo usa; é o que a tela mostra e o que acerta a conta de quem sai no meio.
   */
  am?: number[];
  /**
   * O recurso de classe de cada herói no fim do segundo (−1: a classe não tem). Só vem quando alguém
   * do grupo tem; é o terceiro medidor da tela.
   */
  r?: number[];
  /**
   * A Postura de cada inimigo no fim do segundo, de 0 a 100 (−1: não tem ou caiu). Só vem quando
   * algum inimigo tem.
   */
  pp?: number[];
  /**
   * O impacto que cada herói pôs na Postura dos inimigos neste segundo, em pontos da barra (uma
   * casa). Só vem no segundo em que alguém pôs; é o que o medidor da corrida soma (Fase 4, D99).
   */
  ip?: number[];
  /**
   * A vida que os heróis tiraram, neste segundo, de inimigos que estavam Vulneráveis na hora do
   * golpe, em centésimos de % da vida máxima deles (312 = 3,12%). Só vem no segundo em que houve; é
   * o que o medidor da corrida soma para achar a melhor janela da Postura (Fase 7, D114).
   */
  vd?: number;
  /**
   * A dívida do Dano Adiado de cada herói no fim do segundo (−1: não tem Dano Adiado). Só vem
   * quando alguém do grupo tem; é a segunda barra sobre a vida.
   */
  dv?: number[];
  /** A linha do tempo do segundo, em ordem (só com `FightOptions.timeline`). */
  ev?: TimelineEvent[];
  /**
   * A linha do tempo no formato de rede (`run/wire.ts`): o servidor troca o `ev` por ela antes de
   * mandar o quadro. A luta nunca escreve este campo.
   */
  tl?: PackedTimeline;
}

/**
 * Um acontecimento da linha do tempo na rede: `[t, tipo, ...]`, só números e o id da skill. A forma
 * de cada tipo está em `run/wire.ts`.
 */
export type PackedEvent = (number | string)[];
export type PackedTimeline = PackedEvent[];

/** Um inimigo abatido: quem estava de pé na hora divide o XP e o ouro (D4). */
export interface KillEvent {
  /** Índice do inimigo na luta (os invocados vêm depois dos da sala). */
  enemy: number;
  archetype: ArchetypeKey;
  level: number;
  seconds: number;
  /** Veio da Invocação do chefe: não dá XP, ouro nem loot (P65). */
  summoned: boolean;
  /** Quem estava vivo no abate, na ordem dos heróis. */
  alive: boolean[];
}

export interface FightResult {
  win: boolean;
  seconds: number;
  deaths: number;
  firstDeath: {
    seconds: number;
    cls: ClassId;
    cause: "golpe" | "cataclismo" | "mecanica";
  } | null;
  damage: number;
  /** Fração de HP que sobrou em cada inimigo. */
  enemiesLeft: number[];
  /** Os abates, na ordem em que aconteceram. */
  kills: KillEvent[];
  /** Com `record`: um quadro por segundo. */
  frames?: FightFrame[];
  /** Quantas vezes uma Postura quebrou (só quando algum inimigo tem Postura). */
  breaks?: number;
  heroes: FighterResult[];
}
