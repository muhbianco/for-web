/**
 * A guarda da voz na cena da corrida (Fase 7 do rework). A voz não roda na thread da tela: o
 * DeepFilter trabalha na thread de áudio e o detector de fala, num worker. O que as duas dividem é
 * a máquina. Quando a chamada mostra que a máquina não está dando conta, a cena sai da frente: fica
 * sem movimento (um desenho por segundo) até a voz voltar ao normal e mais uma folga.
 *
 * O jogo não importa a chamada (regra zero, ADR 0009): quem lê o estado que a voz já publica é a
 * página do Espaço, e ela entrega à tela da corrida só os dois números de baixo. Nada aqui toca na
 * cadeia de áudio. Sem imports, para rodar nos testes em node.
 */

/** O que a guarda lê do estado da voz. */
export interface VoiceLoad {
  /** Quadros do DeepFilter no último segundo medido. */
  deepFilterStatFrames?: number;
  /** A parte desses quadros que atrasou (0 a 1). */
  deepFilterSlowRatio?: number;
}

/**
 * A partir de quanto a cena cede. O DeepFilter só é trocado pelo RNNoise com 25% dos quadros
 * atrasados em 3 segundos seguidos (a saúde do DeepFilter, do lado da voz); a cena sai da frente bem
 * antes.
 */
export const SCENE_YIELD_SLOW_RATIO = 0.1;
/** Segundo com menos quadros que isto (portão fechado, sem entrada) não é julgado, como na voz. */
export const SCENE_YIELD_MIN_FRAMES = 50;
/** Quanto a cena segue calma depois do último sinal de aperto. */
export const SCENE_YIELD_HOLD_MS = 15_000;

/** A voz está apertada agora? */
export function voiceTight(v: VoiceLoad | null | undefined): boolean {
  if (!v) return false;
  if ((v.deepFilterStatFrames ?? 0) < SCENE_YIELD_MIN_FRAMES) return false;
  return (v.deepFilterSlowRatio ?? 0) >= SCENE_YIELD_SLOW_RATIO;
}

/**
 * Até quando a cena fica calma: o que já valia ou, se a voz apertou agora, a folga contada daqui.
 * A cena está calma enquanto o relógio não passou deste instante.
 */
export function calmUntil(
  prev: number,
  v: VoiceLoad | null | undefined,
  now: number,
): number {
  return voiceTight(v) ? Math.max(prev, now + SCENE_YIELD_HOLD_MS) : prev;
}
