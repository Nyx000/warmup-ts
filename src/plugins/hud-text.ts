/**
 * A few words on each player's screen, left of centre. It uses hudrush_001, a layout CS2 ships and
 * doesn't use, so players download nothing (shown on a stock client 2026-12-22). The layout's own
 * style hides the text behind the scoreboard, the buy menu and the match end.
 *
 * Needs a custom_hud_layout named `wts_hud_text_0`: hudTextPool() describes it.
 */

import type { PoolLayer } from "../core/effects";
import { hudLayout } from "../core/hud";
import { connectedPlayers, playerStore } from "../core/players";
import type { Plugin } from "../core/plugin";

const POOL = "wts_hud_text";
const PANEL = "rush_attack_defend";
const VARIABLE = "attack_defend";
// The same layout holds a row of cards, hidden only by being see-through; menu() shows those in a layout of its own
const CARDS = "rush_matchstate";
// Classes of the game's own that tint the bar under its dark text. Its white-text look, "defend", comes
// with an antenna icon that can't be hidden
const TINTS = { gold: "t", blue: "ct", green: "positiveColor", red: "negativeColor" };
// No-break spaces keep the text off the bar's round end
const PADDING = "\u00a0".repeat(5);

export type HudTint = keyof typeof TINTS;

export interface HudText {
  /** Up to three lines. */
  text: string;
  tint: HudTint;
}

/** The layout hudText draws with, for serverPools; on a map of your own, place the same entity. */
export function hudTextPool(): PoolLayer {
  return {
    name: POOL,
    count: 1,
    classname: "custom_hud_layout",
    // The client refuses the path with .vxml; observable shows a spectator the watched player's text
    keys: { layout: "panorama/layout/hud/hudrush_001.xml", observable: "1", origin: "0 0 0" },
  };
}

/** `content` is asked on every think, and gives undefined for a player who should see nothing. */
export function hudText({ content }: { content: (slot: number) => HudText | undefined }): Plugin {
  // What each player's screen has now; null is a hidden bar
  const shown = playerStore<HudText | null>({ persist: false });
  const layout = hudLayout("hudText", `${POOL}_0`, (hud) => {
    shown.clear();
    hud.SetHasClass(CARDS, "hide", true);
  });

  return {
    name: "hudText",
    players: { shown },
    onThink() {
      const hud = layout();
      if (!hud) return;
      // Bots too: a spectator sees the watched player's text, and a bot may hold a slot a human left
      for (const player of connectedPlayers()) {
        const slot = player.GetPlayerSlot();
        const wanted = content(slot) ?? null;
        const has = shown.get(slot);
        if (has !== undefined && has?.text === wanted?.text && has?.tint === wanted?.tint) continue;
        hud.SetHasClassForPlayer(slot, PANEL, "hide", wanted === null);
        if (wanted) {
          hud.SetDialogVariableStringForPlayer(slot, PANEL, VARIABLE, wanted.text.replace(/$/gm, PADDING));
          for (const [tint, name] of Object.entries(TINTS)) hud.SetHasClassForPlayer(slot, PANEL, name, tint === wanted.tint);
        }
        shown.set(slot, wanted);
      }
    },
  };
}
