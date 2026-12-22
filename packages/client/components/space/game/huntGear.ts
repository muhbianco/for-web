import {
  type OwnedItem,
  gearLook,
  isSupreme,
} from "@muchat/space-core/game/ot/balance";

/** What is in a hero's hands, for the drawing. The same reading the server sends to the group. */
export const huntGear = gearLook;

/** Keep the original rarity for the smith and bulk actions. */
export function huntRelic(item: OwnedItem) {
  const kind =
    item.slot === "arma"
      ? item.family
      : item.slot === "secundaria"
        ? item.offhand
        : undefined;
  return { kind, supreme: isSupreme(item) };
}
