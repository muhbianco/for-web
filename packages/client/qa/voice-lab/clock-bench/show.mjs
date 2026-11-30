/* global console, process */
import { readFileSync } from "node:fs";
for (const f of process.argv.slice(2)) {
  console.log("## " + f);
  for (const l of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
    const j = JSON.parse(l);
    if (j.kind === "win") {
      const rx = j.rx
        ? ` | rx pps=${j.rx.pps} jb=${j.rx.jbMs}ms conceal=${j.rx.concealMsPerSec} decel=${j.rx.decelMsPerSec} accel=${j.rx.accelMsPerSec} ev=${j.rx.concealEvents} jit=${j.rx.jitterMs} tx pps=${j.tx?.pps}`
        : "";
      console.log(
        `t=${String(j.t).padStart(3)}s rate=${j.rateHz} zeroRuns=${j.zeroRuns} zeroQ=${j.zeroQ} jumps=${j.jumps} maxGap=${j.maxGapMs}ms gaps=${j.gaps.join("/")} peak=${j.peak} hidden=${j.hidden} outLat=${j.outLat} ps=${j.ps ? j.ps.total + "/" + j.ps.fallback + "/" + j.ps.lat : "-"}${j.mstp ? ` || MSTP rate=${j.mstp.rateHz} jumps=${j.mstp.jumps} zeroFrames=${j.mstp.zeroFrames} maxGap=${j.mstp.maxGapMs}ms cpu=${j.mstp.busyMsPerSec}ms/s ${JSON.stringify(j.mstp.meta)}` : ""}${rx}`,
      );
    } else console.log(JSON.stringify(j));
  }
}
