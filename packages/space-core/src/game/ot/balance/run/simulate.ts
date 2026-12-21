import { fight } from "../combat/fight.ts";
import {
  type FightEvent,
  type FightFrame,
  type FighterInput,
  type FightOptions,
  type FightResult,
  type HeroCarry,
  FOE_BASE,
} from "../combat/types.ts";
import {
  type DungeonDef,
  dungeonRooms,
  dungeonType,
} from "../dungeons/catalog.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { type Monsters, createMonsters } from "../monsters/generate.ts";
import { killXp, xpSealOf } from "./rewards.ts";

/**
 * A corrida inteira (spec §12.1): as 4 salas em sequência, com HP, mana, poções e recargas passando de
 * uma sala para a outra, sem descanso entre elas (D40: a próxima sala começa na hora). Acaba em
 * vitória (todos os monstros mortos) ou derrota (todos os heróis caídos). Sem teto de tempo (D21).
 */

/**
 * Versão das regras da corrida: a corrida gravada só tem os quadros refeitos pela semente se esta for a
 * mesma do início. Subir quando mudar fórmula, config ou motor (a v4 do jogo era a 15).
 *
 * 29 (02/12/2026): o machado (+10% nas skills de área), o martelo (5% de atordoar) e o afixo
 * Resistência a efeitos passam a valer na luta (D74).
 *
 * 30 (02/12/2026, D75): a munição entra na luta com estoque (1 por ataque básico de arco ou besta; sem
 * nenhuma, tiro improvisado); a "+% de cura causada" alcança as curas em % da vida; o acúmulo de cura
 * contínua é por quem lança e sai do traço do druida; Necrose 5/5 dura +3 s.
 *
 * 31 (02/12/2026, D76): o traço do mago passa a ser o Véu de Mana (10% de cada golpe sofrido sai da
 * mana, enquanto ela estiver acima de 30%). O dano do mago e a tabela de monstros não mudam.
 *
 * 32 (02/12/2026, Fase 0 do rework): a exceção da cura (D26/D27) olha só a poção de vida, e o herói
 * revivido volta sem os debuffs do chefe. A tabela de monstros e o aperto não mudam.
 *
 * 34 (03/12/2026, D89): o Cataclismo cresce. O primeiro pulso tira 40% da vida máxima, como antes, e
 * cada pulso seguinte 10 pontos a mais; o sétimo tira 100%. Quem derruba o chefe antes do Cataclismo
 * não muda. A tabela de monstros e o aperto não mudam.
 *
 * 35 (03/12/2026, D90): os perks de lendário são os da build nova. Um para cada uma das 56 skills,
 * valendo em qualquer bifurcação; o mesmo perk em mais de um item não soma (vale o maior); o valor
 * rolado antes vale pela posição na faixa de antes; a build antiga sai sem perk. A luta em si, a
 * tabela de monstros e o aperto não mudam.
 *
 * 36 (03/12/2026, D91): os kits de referência da calibragem passam para a build nova (a build
 * recomendada de grupo de cada classe e, sozinho na Caçada, a de quem caça sozinho, com a arma de
 * cada uma). A provocação do tanque entra pronta em cada sala (as outras recargas seguem passando):
 * com a recarga dela caindo em qualquer ponto da sala nova, a primeira magia do herói de dano virava
 * o chefe para ele. A tabela de monstros e o aperto das 97 DGs foram regerados inteiros pelo gerador,
 * que ganhou duas regras: o Cataclismo do chefe menor da Caçada é por tamanho de grupo (o do herói
 * sozinho vinha cedo demais para o grupo) e os grupos de 5 no limite são o piso do chefe de Região.
 *
 * 37 (04/12/2026, D95): o aperto das Caçadas foi regerado com o piso de quem chega — o herói 10 níveis
 * acima da Caçada, com a build de caça e os itens da Caçada de baixo, vence ~9 em 10 nas sete classes.
 * Sem ele o Cataclismo do chefe vinha antes de esse herói matá-lo e a jornada solo empacava entre o 50
 * e o 90 em cinco das sete classes. O golpe sozinho desce onde preciso e o Cataclismo sozinho espera
 * por ele; o golpe e o Cataclismo dos grupos, as Masmorras, as Regiões e a tabela de monstros não mudam.
 *
 * 38 (04/12/2026, D96, Fase 4 do rework): todo chefe de Masmorra e de Região tem a barra de Postura.
 * Todo dano dos heróis enche a barra (metade da vida do chefe em dano = uma barra do tamanho inicial)
 * e o impacto das skills soma por cima; cheia, o chefe fica Vulnerável (não age, sofre mais, perde o
 * golpe que preparava) e a barra volta 30% maior. O martelo dobra o que o herói põe na barra. A IA
 * ganha três condições (chefe Vulnerável, aliado na mira do golpe anunciado, lacaios do chefe de pé)
 * e a luta anuncia a quebra. O aperto das Masmorras e das Regiões foi regerado com a barra; as
 * Caçadas e a tabela de monstros não mudam.
 *
 * 39 (04/12/2026, D97, Fase 4 do rework): o aviso de cada mecânica sai no quadro quando a janela
 * dela abre (a tela mostra o preparo) e os chefes de Masmorra e de Região ganham quatro mecânicas:
 * Marca de Execução (desde o 70), Conjuração (100), Carapaça (150) e Peste (200). A Postura quebrada
 * cancela a Marca e interrompe a Conjuração; a Carapaça cai na primeira quebra. A Investida escolhe o
 * alvo quando avisa. No chefe que tem Marca ou Conjuração, os golpes grandes (Pulso ou Talho,
 * Investida, Marca, Conjuração) caem um de cada vez, com folga entre eles. A cura se adianta ao
 * golpe mirado e à Conjuração já anunciados. O aperto das Masmorras e das Regiões foi regerado com
 * elas; as Caçadas e a tabela de monstros não mudam.
 *
 * 40 (04/12/2026, D101, Fase 5 do rework): o Monge, a primeira classe que nasceu na build nova. O
 * motor ganha o Dano Adiado (parte do golpe vira dívida, paga em segundos, que segue de sala em
 * sala e mata), a purga, o Interpor, a Serenidade, o Chi da esquiva, o teto de esquiva por talento
 * e a condição de IA da dívida. As sete classes lutam igual, golpe a golpe (a bateria só delas dá o
 * hash de antes); a bateria ganhou as corridas do Monge sozinho. Nenhuma tabela foi regerada: o
 * mundo segue calibrado com as sete.
 *
 * 41 (04/12/2026, D110): o conserto do Alquimista. Os Reagentes por golpe básico passam a valer
 * pelo tempo da arma (`hitPace`: antes só a adaga enchia a barra); a poção arremessada nunca é em
 * quem lança, e o Tônico e a Grande Obra só saem com outro herói vivo (`needsAlly`); o fogo que
 * vira vida do Pirotécnico ganha o teto por segundo do Roubo de vida do equipamento; a Grande
 * Explosão detona só os DoTs dele, e o Acelerar vale inteiro nos DoTs dele e uma fração nos dos
 * aliados (`accel.allies`). As outras oito classes lutam igual (a bateria só delas dá o hash de
 * antes), e nenhuma tabela do mundo foi regerada.
 *
 * 42 (08/12/2026, D116): a Luz Sagrada do padre custa metade da mana (2,5% da mana-base). Quem luta
 * com ela gasta menos mana e bebe menos poção; dano, cura e tempo de luta são os mesmos onde a mana
 * não faltava. Onde faltava, o padre aguenta mais: o aperto foi regerado e, das 97 DGs, mudam a
 * Masmorra 40 (golpe 0,918 → 1,004) e a 70 (1,328 → 1,351).
 *
 * 43 (09/12/2026, D118): a build de caçar sozinho do assassino (Duelista solo) é medida no katar, sem
 * escudo, e ela é um dos três heróis que calibram o golpe das Caçadas. Regra de luta nenhuma mudou;
 * o golpe sozinho de 20 das 50 Caçadas foi regerado, entre −3,9% e +0,9% (as 51, 60 e 240 são as
 * que mais descem). O golpe em grupo e o tempo do chefe ficam iguais em todas.
 *
 * 44 (10/12/2026, D121): duas bifurcações do padre. A Palavra de Proteção deixa o Escudo Sagrado em
 * quem o chefe mira enquanto há chefe na sala (ia no aliado abaixo de metade da vida e saía de cima
 * do tanque); fora de chefe segue indo no aliado. A Palavra de Poder passa a 15 s de recarga e sai no
 * aviso do Golpe Pesado ou com dois aliados abaixo de 70% da vida (era na recarga de 24 s, sem hora).
 * Nenhuma build que calibra o jogo usa as duas: nenhuma tabela gerada muda.
 *
 * 45 (11/12/2026, D124): o piso de quem chega vale também em grupo. O golpe e o Cataclismo do grupo
 * das Caçadas (2 a 5 heróis) foram regerados com o grupo de quem chega — cada herói 10 níveis acima
 * da Caçada, com os itens da Caçada de baixo, na build de caça e na de grupo — vencendo ~9 em 10,
 * além do grupo no limite no próprio nível. Regra de luta nenhuma mudou. O golpe do grupo desce em
 * 129 das 184 entradas (46 Caçadas, quatro tamanhos) e não sobe em nenhuma: em média −4,4% na dupla,
 * −15,0% no trio, −12,2% no quarteto e −5,5% no quinteto (a maior queda, −41,3%, no quarteto da
 * Caçada 480). O Cataclismo do grupo vem mais tarde (em média de ~60 s para ~83 s, nunca depois dos
 * 120 s do config) e mais cedo em 11 entradas. O golpe e o Cataclismo de quem caça sozinho, as
 * Masmorras, as Regiões e a tabela de monstros não mudam.
 *
 * 46 (11/12/2026, D125): o XP da Caçada que tem o selo. Enquanto a Caçada é a recomendada para o
 * nível do herói (a mais alta com nível recomendado até o dele), a diferença de nível do XP é a do
 * nível recomendado dela e não cresce a cada nível que ele sobe; fora dessa janela vale a regra de
 * sempre. Regra de luta nenhuma mudou e nenhuma tabela foi regerada: muda o XP de cada abate, que
 * vai nos quadros da corrida (a barra de XP na tela) e no fechamento, e por isso a versão sobe. As
 * Masmorras e os Chefes de Região pagam como antes.
 *
 * 47 (11/12/2026, D126): a mesma regra na Masmorra. Não existe Masmorra no X50, a X40 tem o selo por
 * vinte níveis e do X50 ao X59 pagava de 70% a 10%; agora paga do X40 ao X59 o que paga no X40, e
 * as de dez níveis de janela deixam de cair no fim dela. Regra de luta nenhuma mudou e nenhuma
 * tabela foi regerada: muda o XP de cada abate da Masmorra, que vai nos quadros da corrida. O Chefe
 * de Região paga como antes.
 *
 * 48 (12/12/2026, D128): a ponte entre a zona de entrada e o aperto. A Caçada 40, a primeira que o
 * jogo recomenda dez níveis acima dos monstros, cobra essa distância aos poucos ao longo da janela
 * do selo (do 50 ao 60): XP cheio no 50, e no 60 o que pagava a janela inteira. Regra de luta
 * nenhuma mudou e nenhuma tabela foi regerada: muda o XP de cada abate da Caçada 40 com o herói do
 * 50 ao 59, que vai nos quadros da corrida.
 *
 * 49 (18/12/2026, D131): o selo da Masmorra só segura o XP para o grupo que ela pede, três ou mais.
 * Sozinho ou em dupla vale a regra da diferença de nível. Regra de luta nenhuma mudou e nenhuma
 * tabela foi regerada: muda o XP de cada abate da Masmorra para quem entra com menos de três e está
 * mais de cinco níveis acima dos monstros, que vai nos quadros da corrida.
 *
 * 50 (18/12/2026, D135): a cura se prepara para o Golpe Pesado do chefe. Nos 6 s antes do golpe, o
 * tanque que ele deixaria com 20% da vida ou menos passa à frente do aliado em emergência. É regra
 * de luta (a IA da cura); nenhuma tabela foi regerada. A outra metade (a cura contínua que conta com
 * o golpe que vem) ficou pronta e desligada no config: ligada, muda o aperto da Região.
 *
 * 51 (19/12/2026, D136): a cura não espera render em quem o golpe que o chefe já anunciou
 * (Investida, Marca de Execução, Conjuração) deixaria com 5% da vida ou menos. É regra de luta (a
 * IA da cura); nenhuma tabela foi regerada.
 *
 * 52 (19/12/2026, D139, o dono: "Gera de novo"): o aperto das 37 Masmorras foi gerado de novo com as
 * regras de hoje e a mesma régua (um estoque de 100 poções). A tabela vinha de antes das curas dos
 * D134 a D136, e o trio abaixo do limite vencia 97,8% das Masmorras 260 a 490. Mudam o golpe ou o
 * Cataclismo de 30 Masmorras: até a 240 quase nada (em média +1%), da 260 à 490 o golpe sobe 6% a 7%
 * em média (de 0 a +13%). Nenhuma regra de luta mudou; Caçadas e Regiões ficam como estavam.
 *
 * 53 (19/12/2026, D143, o dono: "sim, vamos para a mana do caçador"): o custo de mana das skills do
 * caçador desce de ×0,89 para ×0,65 (`mana.classCost`). Com poção no cinto a luta sai igual; muda
 * quanta mana ele gasta e quantas poções bebe, e por isso os quadros da tela. Nenhuma tabela regerada.
 *
 * 54 (21/12/2026, D154, o dono: "Sim, medindo antes"): o escudo maior fica. Um escudo de skill menor
 * que o que o alvo ainda tem não entra no lugar dele (antes trocava, e o alvo perdia proteção); igual
 * ou maior troca e renova o tempo. Os escudos que não vêm de skill de escudo já eram assim. Nenhuma
 * tabela regerada.
 *
 * 55 (21/12/2026, D155, o dono: "Cortar para o tamanho das outras"): a Terceira via do Padre (Onda de
 * Luz) só salta para aliado abaixo de metade da vida. Muda a luta só de quem veste esse perk.
 */
export const ENGINE_VERSION = 55;

/** "travada" só se a trava técnica do simulador disparar (defeito; não é regra de jogo). */
export type RunOutcome = "vitoria" | "derrota" | "travada";

/**
 * Evento da corrida: os da luta, mais a entrada numa sala. O "descanso" só vem de corrida gravada
 * antes da v17 (D40 tirou a pausa entre as salas); o app ainda sabe mostrá-lo.
 */
export type RunEvent =
  | FightEvent
  | { k: "sala"; st: number }
  | { k: "descanso"; s: number };

/** Um segundo da corrida para a tela: `s` conta da largada; `st` é a sala (no descanso, a que acabou). */
export interface RunFrame extends Omit<FightFrame, "e"> {
  st: number;
  e: RunEvent[];
}

export interface RunResult {
  outcome: RunOutcome;
  seconds: number;
  rooms: FightResult[];
  /** Estado de cada herói no fim. */
  heroes: HeroCarry[];
  /** Com `record`: um quadro por segundo da corrida inteira, salas e descansos. */
  frames?: RunFrame[];
}

export function simulateRun(
  d: DungeonDef,
  party: FighterInput[],
  opts: Pick<FightOptions, "mode" | "random" | "record" | "timeline">,
  B: Balance = gameBalance,
  M: Monsters = createMonsters(B),
): RunResult {
  const cfg = B.cfg;
  const rooms = dungeonRooms(d, party.length, M);
  let carry: (HeroCarry | undefined)[] = party.map(() => undefined);
  let elapsed = 0;
  const results: FightResult[] = [];
  const frames: RunFrame[] = [];
  let clock = 0;
  const levels = party.map((p) => p.stats.level);
  const type = dungeonType(d);
  const end = (outcome: RunOutcome): RunResult => ({
    outcome,
    seconds: Math.round(elapsed * 10) / 10,
    rooms: results,
    ...(opts.record ? { frames } : {}),
    heroes: carry.map(
      (c, j) =>
        c ?? {
          hp: party[j]!.stats.hp,
          mp: party[j]!.stats.mp,
          alive: true,
          pots: party[j]!.potions.stock,
          cooldowns: {},
          revived: false,
          cheatedDeath: false,
        },
    ),
  });

  for (let i = 0; i < rooms.length; i++) {
    const r = fight(
      party,
      rooms[i]!,
      { ...opts, maxSeconds: cfg.runs.engineGuardSeconds, carry },
      B,
    );
    results.push(r);
    elapsed += r.seconds;
    carry = r.heroes.map((h) => h.carry);
    if (opts.record && r.frames) {
      // O XP de cada abate, para a barra encher na tela (o bônus de fim da vitória e a parte da
      // derrota, D130, entram só no fechamento).
      const xpOf = new Map<number, number[]>();
      for (const k of r.kills)
        if (!k.summoned)
          xpOf.set(
            k.enemy,
            killXp(k, levels, type, B, xpSealOf(d, levels.length, B)),
          );
      r.frames.forEach((f, idx) => {
        const e: RunEvent[] = f.e.map((ev) =>
          ev.k === "abate" && xpOf.has(ev.b - FOE_BASE)
            ? { ...ev, xp: xpOf.get(ev.b - FOE_BASE)! }
            : ev,
        );
        if (idx === 0) e.unshift({ k: "sala", st: i });
        frames.push({ ...f, s: clock + f.s, st: i, e });
      });
      clock += r.frames.at(-1)?.s ?? 0;
    }
    if (!r.win)
      return end(r.heroes.every((h) => !h.alive) ? "derrota" : "travada");
    // Sem descanso entre as salas (D40, 25/11/2026): a próxima começa na hora, com a vida, a mana,
    // as poções e as recargas como ficaram no fim desta.
  }
  return end("vitoria");
}
