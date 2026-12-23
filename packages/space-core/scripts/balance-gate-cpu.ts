// Carregado (--import) em cada processo do portão: na saída, conta quanta CPU ele gastou. O tempo de
// relógio não serve de medida na hel1, que divide os núcleos com outros serviços.
import { writeSync } from "node:fs";

process.on("exit", () => {
  const { user, system } = process.cpuUsage();
  writeSync(3, String((user + system) / 1e6));
});
