import type {
  BuffStat,
  Condition,
  Effect,
  Family,
  ResourceGain,
  ResourceInput,
  School,
  SkillDef,
  StreakExtra,
  Talents,
} from "../../combat/types.ts";
import type { ClassId, FamilyId } from "../../content.ts";
import type { FieldPath, MechanicMod, SkillContent } from "../schema.ts";

type HookKind = NonNullable<SkillDef["hooks"]>[number]["on"];

/**
 * A build nova como conteúdo (Fase 3 do rework, GDD §8 e fichas 08): a skill no rank 1 com as duas
 * bifurcações, e as três trilhas da classe com os nós. O que o jogador escolhe (rank, A ou B, nós)
 * é aplicado por `compile.ts`, que entrega ao motor a skill e o lutador com tudo somado. O motor de
 * luta não sabe o que é rank, bifurcação ou trilha.
 */

/** Os campos da skill (não de um efeito) que uma bifurcação ou um nó pode fixar. */
export type SkillFields = Partial<
  Pick<
    SkillDef,
    | "resourceCost"
    | "resourceGain"
    | "resourceHits"
    | "resourceDump"
    | "resourceSpend"
    | "resourceRefresh"
    | "charges"
    | "impact"
    | "autoCast"
    | "threatMult"
    | "castMs"
    | "cooldownMs"
    | "opener"
    | "resourceEmpower"
    | "school"
    | "vulnerable"
  >
>;

/**
 * O que uma opção de bifurcação ou um nó de trilha faz numa skill. Os tipos do modelo antigo
 * (`MechanicMod`) valem como estão, com 1 up na bifurcação e 1 up por rank no nó fundamental. Os
 * índices de efeito são os da base: tirar um efeito não desloca os outros.
 *
 * - `troca`: o efeito da posição passa a ser outro (Hasteado, Muralha Viva, Ciclone);
 * - `remove`: os efeitos somem (Golpe Brutal não provoca);
 * - `escala`: × (1 + x por up) num campo dos efeitos (a duração dos gritos); com `only`, só nos
 *   efeitos desse tipo (a duração de Queimando);
 * - `junto`: acrescenta um efeito que dura o que o efeito da posição durar, aura inclusive
 *   (as Bandeiras seguem o Estandarte); com `value`, o valor dele é o do efeito seguido × isso
 *   (Luz que Guarda: a mesma redução, de novo, contra magia);
 * - `ajustaGancho`: fixa campos de um gancho da base (o contra-golpe que atordoa);
 * - `escalaGancho`: × (1 + x por up) num campo dos ganchos de um tipo (Luz Constante);
 * - `ajusta`: fixa campos do efeito da posição, seja ele qual for depois das trocas (o escudo de
 *   quem volta vale no reviver e no Anjo da Guarda);
 * - `custo`: −x por up no custo de mana da skill;
 * - `ia`: troca a IA padrão da skill (a Absolvição cura quem precisa em vez de esperar 3 de Fé);
 * - `iaTroca`: troca só as condições de um tipo e deixa as outras como a base ou a bifurcação
 *   anterior deixou (o Escudo Antecipado troca "em chefe" por "no aviso do chefe");
 * - `iaMais`: soma condições à regra em vez de trocar a regra inteira: a do mesmo tipo é trocada,
 *   as outras ficam, e sobre "sempre" não soma nada (as condições valem por "ou"). Para a escolha
 *   que só abre mais um caso (o Assassinato, a Sentença de Morte) não desfazer a de outra
 *   bifurcação (o Garrote, que sai sempre);
 * - `skill`: fixa (`set`) ou soma (`add`) campos da skill (recurso, impacto, disparo sozinha, a
 *   conjuração e a recarga base); o `opener` junta os campos de cada mod em vez de trocar;
 * - `semProprio`: os buffs de grupo da skill valem `bonus` a mais e não valem para quem soltou; os
 *   buffs próprios somem (General);
 * - `recargaDaDuracao`: a recarga passa a ser a duração do efeito (Porta-Estandarte); com o efeito
 *   em aura, nada;
 * - `principal`: +x por up no número principal da skill, seja ele qual for depois das bifurcações
 *   (dano, cura, escudo, DoT, o golpe devolvido; em skill de apoio puro, o valor dos buffs e
 *   debuffs; na Devoção, a fração desviada). Entra junto com o rank, e por isso não depende de
 *   índice de efeito: é o "+X%" dos perks de lendário;
 * - `depois`: os mods de dentro entram depois do rank, com o número que dizem (o rank não os
 *   aumenta). Para o que o texto promete em valor fixo: o escudo a mais, o buff próprio que segue a
 *   assinatura (`junto` aqui pega a duração e a aura do efeito já pronto).
 */
export type SkillMod =
  | MechanicMod
  | { kind: "troca"; effect: number; with: Effect }
  | { kind: "remove"; effects: number[] }
  | {
      kind: "escala";
      effects: number[] | "todos";
      field: FieldPath;
      perUp: number;
      only?: Effect["type"];
    }
  | { kind: "junto"; effect: number; add: Effect; value?: number }
  | {
      kind: "ajustaGancho";
      hook: number;
      set: Record<string, number | boolean>;
    }
  | { kind: "escalaGancho"; on: HookKind; field: FieldPath; perUp: number }
  | {
      kind: "ajusta";
      effect: number;
      set: Record<string, unknown>;
    }
  | { kind: "custo"; pct: number }
  | { kind: "ia"; ai: Condition[] }
  | { kind: "iaTroca"; from: Condition["kind"]; to: Condition }
  | { kind: "iaMais"; ai: Condition[] }
  | {
      kind: "skill";
      set?: SkillFields;
      add?: { resourceCost?: number; resourceGain?: number; impact?: number };
    }
  | { kind: "semProprio"; bonus: number }
  | { kind: "recargaDaDuracao"; effect: number }
  | { kind: "principal"; pct: number }
  | { kind: "depois"; mods: SkillMod[] };

export interface ForkOption {
  id: string;
  name: string;
  /** O texto da ficha, para a tela. */
  text: string;
  mods: SkillMod[];
}

/** Uma bifurcação: A ou B, exclusivas. */
export interface Fork {
  a: ForkOption;
  b: ForkOption;
}

export type ForkPick = "a" | "b";

/** As categorias de assinatura de grupo (GDD §5): na mesma categoria vale só a mais forte. */
export type SignatureCategory = "exposicao" | "impeto" | "guarda";

/** O grupo de buff (ou debuff) de cada categoria: é ele que faz valer só a mais forte. */
export const SIGNATURE_GROUP: Record<SignatureCategory, string> = {
  exposicao: "exposicao",
  impeto: "impeto",
  guarda: "guarda",
};

export interface SkillContentV2 extends Omit<SkillContent, "mechanics"> {
  /** A skill no rank 1, em uma linha, para a tela. */
  text: string;
  /** Recurso de classe que a skill gasta para sair e que ela dá ao sair. */
  resourceCost?: number;
  resourceGain?: number;
  /** A skill conta como estes golpes básicos para o recurso (Palma de Ferro: 2 para o Chi). */
  resourceHits?: number;
  /** Gasto variável: gasta os pontos que o herói tem, até `max`, e vale por ponto (Julgamento). */
  resourceSpend?: { max: number };
  /** Gasta tudo: +`perPoint` no número principal por ponto acima de `above` (Emboscada). */
  resourceDump?: { above: number; perPoint: number };
  /** Com o recurso cheio, a skill o gasta, vale mais e sai fora da recarga global (a Graça). */
  resourceEmpower?: { cost: number; bonus: number };
  /**
   * Os buffs e debuffs da skill crescem com o rank na taxa de apoio mesmo quando um gancho dela tem
   * número principal (Ira Sagrada: o +20% sobe com o rank, com ou sem o Vingador).
   */
  supportRank?: boolean;
  /** Impacto na Postura do chefe (provisório até a Fase 4 dar o tamanho das barras). */
  impact?: number;
  /** Cargas que a skill tem desde a base (o Tônico do Alquimista). */
  charges?: number;
  /** A skill é para os outros: só sai com outro herói vivo no grupo (o Tônico, a Grande Obra). */
  needsAlly?: boolean;
  /** A escola da skill (fogo, gelo, arcano): a sequência do recurso e os nós por escola leem. */
  school?: School;
  /** A assinatura de grupo da classe e a categoria dela. */
  signature?: SignatureCategory;
  /** Bifurcação I (rank 4) e II (rank 8). */
  forks: [Fork, Fork];
}

/** Os números do lutador que um nó soma. `block` e `lifesteal` somam pontos; os outros, fração. */
export type FighterStat =
  | "hp"
  | "def"
  | "threat"
  | "attackSpeed"
  | "block"
  | "lifesteal"
  /** Todo dano causado × (1 + x), fora do balde dos aumentos: é preço (Fortaleza, −20%). */
  | "damage"
  /** + no balde dos aumentos de dano do herói (somam entre si), só com arma de duas mãos. */
  | "damage2h"
  | "impact"
  /**
   * O golpe básico: × (1 + x) no dano dele (negativo é preço) e + na chance de sair em dobro (soma
   * com a Cadência do arco). Penetração: pontos planos, somam com a da arma.
   */
  | "basic"
  | "doubleShot"
  | "penetration"
  /** MDEF, ATQ (o do golpe básico e o das skills) e mana máxima. */
  | "mdef"
  | "atk"
  | "mp"
  /** + na cura causada, + no dano sagrado e + na potência dos escudos que o herói põe. */
  | "heal"
  | "holy"
  | "shield"
  /** MATQ; a duração dos escudos que o herói põe; a resistência a efeitos (soma com a do afixo). */
  | "matk"
  | "shieldTime"
  | "effectRes"
  /** + na cura contínua (soma com a do traço) e + na duração dela. */
  | "hot"
  | "hotTime"
  /** + no dano contínuo das skills e + na cura que vem do dano. */
  | "dot"
  | "leech"
  /** + chance de crítico (pontos planos) e + no multiplicador de crítico (soma). */
  | "crit"
  | "critMult"
  /** × na Fuga e + esquiva (pontos planos). */
  | "flee"
  | "dodge"
  /** + no dano dos venenos (soma com o do traço) e + na duração de todo dano contínuo do herói. */
  | "poison"
  | "dotTime"
  /** + de dano no inimigo que não mira o herói, no balde dos aumentos (negativo é preço). */
  | "unaware";

/** Qualquer pedaço dos números de `Talents`: o que o `soma` de um nó leva (o resto fica como está). */
export type TalentSums = {
  [K in keyof Talents]?: NonNullable<Talents[K]> extends object
    ? Partial<NonNullable<Talents[K]>>
    : Talents[K];
};

/**
 * O que um nó de trilha faz. Num nó fundamental os valores são por rank; nos outros, o valor inteiro.
 *
 * - `stat`: soma num número do lutador;
 * - `talento`: liga uma regra que a luta lê (`Talents`); com `hands`, só com essa empunhadura;
 * - `recurso`: mexe no recurso de classe (ganho por evento, multiplicador geral, estado por limiar);
 *   com `chance`, é um ganho à parte que só vem nessa proporção, e `hands` pede a empunhadura;
 *   `max` sobe o teto do recurso (vale o maior); `perPoint` faz cada ponto guardado somar num
 *   atributo (Punho Carregado);
 * - `contraFamilia`: + de dano contra famílias de monstro;
 * - `skill`: aplica mods em skills da classe (por id);
 * - `alcance`: o golpe básico de duas mãos pega um segundo inimigo com esta fração (Golpes Largos);
 * - `semEscudo`: o escudo deixa de contar na luta (o preço do Sem Escudo, Sem Medo);
 * - `conjura`: depois de `every` usos de `skill`, o uso seguinte sai como a skill `cast` do herói
 *   (com o rank, as bifurcações e os nós dele), sem custo de mana (Ira Divina); com `mods`, esse
 *   uso leva estes mods a mais (Olho Mortal: a mesma skill, mais forte);
 * - `semSkill`: estas skills não saem na luta, mesmo num slot (o preço do Ancião);
 * - `soma`: soma os números de `Talents` (o campo que já existe cresce; num nó fundamental, por
 *   rank): as regras que a luta lê e que têm tamanho (+ por escola, + em área, ± no Véu);
 * - `semEscola`: as skills que saem compiladas com uma destas escolas não vão para a luta, mesmo
 *   num slot (os preços do Inverno Eterno e da Mente em Chamas);
 * - `conjuraEscola`: a cada `every` skills da escola, a skill `cast` do herói (com o rank, as
 *   bifurcações e os nós dele) sai de graça e tira `posture` da barra de Postura (Era do Gelo).
 *
 * No `recurso`, `streak` mexe na sequência (`ResourceInput.streak`): `free`, os extras por escola e,
 * com `at` e `bonus`, em que magia seguida ela fecha e quanto vale; `carry` troca a fração do
 * recurso que passa de uma sala para a seguinte.
 */
export type TalentMod =
  | { kind: "stat"; stat: FighterStat; value: number }
  | { kind: "talento"; set: Talents; hands?: 1 | 2 }
  | {
      kind: "recurso";
      gainMult?: number;
      gain?: {
        on: ResourceGain["on"];
        add?: number;
        mult?: number;
        chance?: number;
        hands?: 1 | 2;
        /** Só com arma de até `maxAps` ataques por segundo de base (Peso do Tiro: a besta). */
        maxAps?: number;
      };
      state?: { id: string; min: number; stat: BuffStat; value: number };
      max?: number;
      perPoint?: { stat: BuffStat; value: number };
      streak?: {
        free?: boolean;
        extras?: Partial<Record<School, StreakExtra>>;
        /** A sequência fecha nesta magia seguida, e com este bônus (o perk de Regra do Mago). */
        at?: number;
        bonus?: number;
      };
      /** A fração do recurso que passa de uma sala para a seguinte (o perk de Regra do Caçador). */
      carry?: number;
      /** A fração do teto com que o recurso começa a corrida. */
      start?: number;
    }
  | { kind: "contraFamilia"; families: Family[]; value: number }
  | { kind: "skill"; skills: string[]; mods: SkillMod[] }
  /**
   * A Terceira via (D148): a opção C da bifurcação `fork` (0 = I, 1 = II) da skill, que não existe
   * na árvore. Entra no lugar da opção escolhida ali, aberta ou não, com a skill num slot.
   */
  | { kind: "via"; skill: string; fork: 0 | 1; mods: SkillMod[] }
  | { kind: "alcance"; reach: number }
  | { kind: "semEscudo" }
  | {
      kind: "conjura";
      skill: string;
      every: number;
      cast: string;
      mods?: SkillMod[];
    }
  | { kind: "semSkill"; skills: string[] }
  | { kind: "soma"; set: TalentSums }
  | { kind: "semEscola"; schools: School[] }
  | {
      kind: "conjuraEscola";
      school: School;
      every: number;
      cast: string;
      posture?: number;
    };

export interface NodeDef {
  id: string;
  name: string;
  text: string;
  mods: TalentMod[];
}

/**
 * O objetivo de uma build (D112): o que o "escolher o melhor sozinho" procura no equipamento.
 * - `dano`: o dano por segundo, com um pouco de quanto o herói aguenta.
 * - `aguentar`: quanto tempo o herói fica de pé debaixo do chefe, e a ameaça que ele gera.
 * - `curar`: a cura e o escudo que ele põe nos aliados, e quanto ele mesmo aguenta.
 * - `quebrar`: o impacto na Postura do chefe (abrir a janela), com o dano logo atrás.
 */
export const BUILD_GOALS = ["dano", "aguentar", "curar", "quebrar"] as const;
export type BuildGoal = (typeof BUILD_GOALS)[number];

export interface TrackDef {
  id: string;
  name: string;
  cls: ClassId;
  /** O arquétipo em uma linha. */
  text: string;
  /** O objetivo de quem faz da trilha a principal (D112): é o que o automático procura no item. */
  goal: BuildGoal;
  /** Quatro nós de número, 5 ranks cada (os valores dos mods são por rank). */
  fundamentals: [NodeDef, NodeDef, NodeDef, NodeDef];
  /** Quatro nós que mudam comportamento; o 4º é o de sinergia. */
  notables: [NodeDef, NodeDef, NodeDef, NodeDef];
  /** Muda uma regra e cobra. */
  special: NodeDef;
  /** A especialização final: o herói só tem uma. */
  final: NodeDef;
}

/** Uma passiva exclusiva da classe, para a tela (o efeito está no recurso ou no traço). */
export interface PassiveDef {
  id: string;
  name: string;
  text: string;
}

/** Como o herói empunha: o que uma build recomendada pede e o que a migração do herói antigo olha. */
export type Wield = "escudo" | "duasMaos";

/** O que uma build recomendada gasta numa trilha. */
export interface PlanTrack {
  track: string;
  /** Os nós fundamentais que a build enche, na ordem (índices); os de fora não recebem ponto. */
  f: number[];
  /** Os nós notáveis que a build compra (índices), cada um quando a porta abre. */
  n: number[];
  special?: boolean;
  /**
   * A especialização fica de fora quando o herói tem esta skill num slot: com ela no slot, o nó
   * não daria nada (o Corpo Fechado e a Devoção).
   */
  specialUnlessSlot?: string;
  /**
   * A especialização só entra quando o herói tem esta skill num slot: o preço dela pede o que a
   * skill mostra (o Poder Bruto tira o Véu de Mana, e só vai para quem leva a skill de grupo).
   */
  specialIfSlot?: string;
  final?: boolean;
}

/**
 * Uma build recomendada da classe: os quatro slots, a opção de cada bifurcação (de todas as skills,
 * para valer com os slots que o jogador escolher) e o que vai em cada trilha. Serve à migração do
 * herói antigo, à build recomendada da tela e à build de referência da calibragem. Nenhum ponto de
 * uma build recomendada pode ser inerte com os slots dela (`inert.test.ts`).
 */
export interface BuildPlan {
  id: string;
  name: string;
  /** Para que serve e o que ela não faz. */
  text: string;
  /** A empunhadura que a build pede; sem o campo, serve a qualquer uma. */
  wield?: Wield;
  /**
   * A build é a de quem já usa alguma destas skills: só é a recomendada do herói (na migração, na
   * tela) se uma delas estiver nos slots dele. Sem o campo, vale para qualquer um.
   */
  forSlots?: string[];
  /**
   * Outra empunhadura que também recebe a build, com as skills que tiver nos slots (D118: o Duelista
   * é medido de duas mãos, e quem veste escudo caça sozinho e segue recebendo ele).
   */
  alsoWield?: Wield;
  /** A arma em que a build foi medida (a referência da calibragem veste esta). */
  family?: FamilyId;
  /** As skills dos slots, em ordem de prioridade. */
  slots: string[];
  /** A opção de cada bifurcação [I, II], por skill (todas as da ficha). */
  forks: Record<string, [ForkPick, ForkPick]>;
  /** As trilhas em ordem de prioridade: a primeira é a principal. */
  tracks: PlanTrack[];
  /**
   * As skills primeiro: depois do primeiro nó da trilha principal, as skills dos slots vão até a
   * bifurcação I, depois até a II e depois ao teto, e só então vem o resto das trilhas. Para a
   * build em que o dano vem das skills e não do golpe básico (as do mago): o rank é o que mais
   * pesa por ponto, e o herói no meio do caminho não fica com as magias no rank 4.
   */
  skillsFirst?: boolean;
}

/** O kit de uma classe na build nova: 8 skills, 3 trilhas, o recurso e as passivas. */
export interface ClassKit {
  cls: ClassId;
  /**
   * `hitPace`: o ganho por golpe básico (e por crítico dele) foi escrito para uma arma com este
   * ritmo, em golpes por segundo. A arma mais lenta ganha mais por golpe, na proporção, e o
   * recurso por minuto não depende da arma (os Reagentes: 1,3, o ritmo da adaga).
   */
  resource?: ResourceInput & { name: string; text: string; hitPace?: number };
  passives: PassiveDef[];
  /**
   * O que a classe traz sempre na build nova, sem ponto gasto: entra antes dos nós comprados, como
   * um nó de um rank (a passiva que não cabe no traço, que a build antiga também lê).
   */
  innate?: TalentMod[];
  skills: SkillContentV2[];
  tracks: [TrackDef, TrackDef, TrackDef];
  /** As builds recomendadas; a primeira é a de grupo, a que vale quando nenhuma outra serve. */
  plans: [BuildPlan, ...BuildPlan[]];
  /**
   * A build de quem caça sozinho, quando não é a empunhadura que a escolhe (o Padre): é a que a
   * jornada solo da calibragem veste.
   */
  solo?: string;
}
