# Bancada do relógio de áudio

Reproduz, sem rede e sem ninguém na chamada, o defeito medido em 30/11/2026
(`muchat/docs/voz/13-relogio-de-audio.md`): a cadeia do microfone é cadenciada pelo
AudioContext, e quando o contexto rende menos que o tempo real a voz sai picotada da
origem e o buffer de jitter de quem ouve estica e fica preso.

Roda no **Electron do app desktop** (mesmo Chromium da produção), com microfone falso
(tom contínuo de 950 Hz, onde um bloco de 10 ms perdido aparece como salto de fase) e um
par de `RTCPeerConnection` em laço (Opus real, NetEq real).

## Rodar

```bash
cd packages/client/qa/voice-lab/clock-bench
node gen-sine.mjs sine950.wav                      # uma vez
E=/d/MUHBIANCO/muchat/desktop/node_modules/electron/dist/electron.exe

# contexto lento entre 20 s e 50 s (suspende 15 ms a cada 45 ms), caminho de produção
SCEN=lento QUERY="loopback=1&duty=45,15,20,50" SECS=82 "$E" "$(cygpath -w "$PWD")"
node show.mjs out-lento.jsonl
```

Abre uma janela pequena por `SECS` segundos e grava `out-<SCEN>.jsonl`.

Use sempre `loopback=1` com `duty`: sem outro fluxo tocando na página, retomar o contexto
reabre o dispositivo de saída (~1 s num headset sem fio) e a emulação vira paradas de 1 s
em vez de um relógio lento.

| Parâmetro (`QUERY`) | Efeito |
|---|---|
| `loopback=1` | envia a faixa processada por um par de PeerConnection e lê o receptor |
| `duty=P,O,A,B` | entre `A` e `B` s, suspende o contexto por `O` ms a cada `P` ms (contexto lento) |
| `keepalive=dc` | sinal de −100 dBFS no destino do contexto (a correção de produção) |
| `stale=1` | reinicia o sink com os nós ligados (o caminho da flag obsoleta do Chromium 138) |
| `sink=none` | contexto sem dispositivo (`sinkId: {type: "none"}`) |
| `engine=mstp` | protótipo cadenciado pela captura (`MediaStreamTrackProcessor` → Worker → `MediaStreamTrackGenerator`) |
| `mainjank=N` | trava a thread principal `N` ms a cada 500 ms |

`FLAGS` (variável de ambiente, separadas por vírgula): `minimize`, `hide`, `wc-muted`,
`mute-audio`, `coarse` (`--disable-highres-timer`; no Chromium 138 só desliga o
observador de energia, não deixa o timer grosso).

## Ler a saída

Uma linha a cada 5 s:

- `rate`: amostras que o contexto rendeu por segundo de relógio (48000 = tempo real).
- `jumps`: descontinuidades no tom na entrada da cadeia = áudio do microfone descartado.
- `maxGap`: maior intervalo entre duas chamadas de render.
- `rx`: no receptor, pacotes/s, buffer de jitter, ms/s reconstruídos (`conceal`),
  esticados (`decel`) e acelerados (`accel`).

Referência (Electron 37.2.6, Windows 10), contexto a ~76 % do tempo real por 30 s:

| | Caminho de produção | `engine=mstp` |
|---|---|---|
| `rate` | 36,3–37,4 kHz | 48,0 kHz |
| `jumps` a cada 5 s | 156–168 | 0 |
| pacotes/s | 38–39 | 50,6 |
| reconstruído | 66–195 ms/s | 0 |
| esticado | 17–107 ms/s | 0 |
| buffer de jitter, **depois** que o relógio volta | 633–680 ms (não desce em 25 s) | 30 ms |

## O que esta bancada não faz

Não reproduz a **condição** que deixa o contexto lento em produção (Windows 11 deixa de
honrar a resolução de timer de um app com a janela coberta ou minimizada e sem som). Ela
emula o efeito (contexto rendendo menos que o tempo real) suspendendo o contexto. No
Windows 10 o sink falso do Chromium roda a 48000 Hz e não se distingue do dispositivo.
