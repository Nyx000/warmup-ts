/**
 * A menu of three picture cards that players click. Holding a key opens it with a mouse cursor and
 * letting go closes it; a card can open another page. It is built from two layouts CS2 ships and
 * doesn't use, so players download nothing (clicked on a stock client 2026-12-22): hudrush_001 draws
 * the cards, and the three buttons of matchtiles/menu lie over them, unseen.
 *
 * Needs two custom_hud_layouts, `wts_menu_buttons_0` and `wts_menu_cards_0`: menuPool() describes them.
 */

import { Console, CSInputs, Instance } from "cs_script/point_script";
import type { CSPlayerController, CustomHudLayout } from "cs_script/point_script";
import type { PoolLayer } from "../core/effects";
import { hudLayout } from "../core/hud";
import { connectedPlayers, playerStore } from "../core/players";
import type { Plugin } from "../core/plugin";

const BUTTONS_POOL = "wts_menu_buttons";
const CARDS_POOL = "wts_menu_cards";
const BUTTONS_NAME = `${BUTTONS_POOL}_0`;

// Left to right
const BUTTONS = ["sharedownloadlink", "downloadmatch", "moreoptions"];
const BUTTON_ICONS = ["minishare", "minidownload", "miniexpand", "spinner"];
// Of the seven cards the layout has: the ones at both ends carry a castle picture
const CARDS = ["rush_room_1", "rush_room_2", "rush_room_3"];
const UNUSED = ["rush_room_0", "rush_room_4", "rush_room_5", "rush_room_6", "rush_attack_defend"];
const PANEL = "rush_matchstate";
const TITLE = "rush_matchstate_text_top";

// A tap of the key keeps its normal use, such as a door for USE
const HOLD_SECONDS = 0.35;

/** The pictures the layout has: rooms from CS2's Rush maps. */
export type MenuPicture =
  | "101" | "102" | "103" | "104" | "201" | "202" | "203" | "204" | "205" | "206" | "207" | "208" | "209" | "210" | "211" | "212"
  | "301" | "401" | "convoy";

export interface MenuCard {
  name: string;
  picture: MenuPicture;
  /** Runs when the player clicks the card. Return a page to open it, "close" to close the menu, or nothing to stay. */
  pick(player: CSPlayerController): MenuPage | "close" | undefined;
}

/** Asked on every think while the page is open, so names can show what is true now. */
export type MenuPage = (player: CSPlayerController) => { title: string; cards: [MenuCard, MenuCard, MenuCard] };

/** The layouts menu draws with, for serverPools. List them before any other layout: the first one gets the clicks. */
export function menuPool(): PoolLayer[] {
  const layer = (name: string, layout: string): PoolLayer => ({
    name,
    count: 1,
    classname: "custom_hud_layout",
    keys: { layout: `panorama/layout/${layout}.xml`, origin: "0 0 0" },
  });
  return [layer(BUTTONS_POOL, "matchtiles/menu"), layer(CARDS_POOL, "hud/hudrush_001")];
}

interface OpenMenu {
  page: MenuPage;
  /** What the screen has now: the title and each card, with the name and picture it was drawn with. */
  title?: string;
  cards: { name?: string; picture?: MenuPicture; card?: MenuCard }[];
}

/** `page` is the first page; `key` is a CSInputs value, USE (E) by default. */
export function menu({ page: firstPage, key = CSInputs.USE }: { page: MenuPage; key?: CSInputs }): Plugin {
  const open = playerStore<OpenMenu>({ persist: false });
  // Game time the key went down, or "used" once this press has had its menu
  const pressed = playerStore<number | "used">({ persist: false });
  // From the round's end to the next start: the end screens have the screen to themselves
  let betweenRounds = false;

  const buttons = hudLayout("menu", BUTTONS_NAME, (layout) => {
    closeAll();
    for (const id of BUTTONS) {
      // The first makes each a third of the screen wide at any screen shape, the second as tall as it is wide
      for (const name of ["MatchInfo__Tournament__SmallContainer", "icon-blue-24px", "bottom-margin-32", "hide"]) layout.SetHasClass(id, name, true);
      layout.SetHasClass(id, "TileButton", false);
    }
    for (const id of BUTTON_ICONS) layout.SetHasClass(id, "hide", true);
  });

  const cards = hudLayout("menu", `${CARDS_POOL}_0`, (layout) => {
    closeAll();
    for (const id of UNUSED) layout.SetHasClass(id, "hide", true);
    for (const id of CARDS) layout.SetHasClass(id, "current", true);
    layout.SetHasClass(PANEL, "hide", true);
    layout.SetHasClass(PANEL, "hidden", false);
    layout.SetHasClass(PANEL, "top-margin-48", true);
    // The title's own class keeps it hidden
    layout.SetHasClass(TITLE, "rush-text-title", false);
    for (const name of ["fontSize-xl", "fontcolor-white", "horizontal-center", "stratum-bold"]) layout.SetHasClass(TITLE, name, true);
  });

  function setVisible(slot: number, on: boolean): void {
    const clickable = buttons();
    // Before anything else on closing: a player left with a cursor can't move
    clickable?.SetInputCaptureEnabled(slot, on);
    for (const id of BUTTONS) clickable?.SetHasClassForPlayer(slot, id, "hide", !on);
    cards()?.SetHasClassForPlayer(slot, PANEL, "hide", !on);
  }

  function close(slot: number): void {
    const menu = open.get(slot);
    if (!menu) return;
    open.delete(slot);
    setVisible(slot, false);
    // The next opening starts from no pictures, or a card would carry two
    menu.cards.forEach(({ picture }, i) => cards()?.SetHasClassForPlayer(slot, CARDS[i], `room_${picture}`, false));
  }

  function closeAll(): void {
    for (const slot of [...open.keys()]) close(slot);
  }

  function draw(layout: CustomHudLayout, player: CSPlayerController, menu: OpenMenu): void {
    const slot = player.GetPlayerSlot();
    const wanted = menu.page(player);
    if (menu.title !== wanted.title) layout.SetDialogVariableStringForPlayer(slot, TITLE, "text_top", wanted.title);
    menu.title = wanted.title;
    wanted.cards.forEach((card, i) => {
      const { name, picture } = card;
      const has = (menu.cards[i] ??= {});
      if (has.name !== name) layout.SetDialogVariableStringForPlayer(slot, CARDS[i], "room_name", name);
      if (has.picture !== picture) {
        if (has.picture) layout.SetHasClassForPlayer(slot, CARDS[i], `room_${has.picture}`, false);
        layout.SetHasClassForPlayer(slot, CARDS[i], `room_${picture}`, true);
      }
      menu.cards[i] = { name, picture, card };
    });
  }

  return {
    name: "menu",
    players: { open, pressed },

    dispose() {
      closeAll();
    },

    // Or the next player in the slot would start with the cursor
    onPlayerDisconnect({ playerSlot }) {
      close(playerSlot);
    },

    onRoundStart() {
      betweenRounds = false;
    },

    onRoundEnd() {
      betweenRounds = true;
      closeAll();
    },

    // The message comes from the player's game, so it counts only for a menu that is open
    onCustomHudClicked({ player, layout, buttonId }) {
      const menu = open.get(player.GetPlayerSlot());
      const card = BUTTONS.indexOf(buttonId);
      if (!menu || card < 0 || layout.GetEntityName() !== BUTTONS_NAME) return;
      // The card on the screen: asking the page again could give another one in its place
      const next = menu.cards[card]?.card?.pick(player);
      if (next === "close") close(player.GetPlayerSlot());
      else if (next) menu.page = next;
    },

    onThink() {
      const clickable = buttons();
      const layout = cards();
      if (!clickable || !layout) {
        // Without both layouts nothing below would let go of a player's cursor
        closeAll();
        return;
      }
      const now = Instance.GetGameTime();
      for (const player of connectedPlayers()) {
        if (player.IsBot()) continue;
        const slot = player.GetPlayerSlot();
        const pawn = player.GetPlayerPawn();
        if (betweenRounds || !pawn?.IsValid() || !pawn.IsAlive() || !pawn.IsInputPressed(key)) {
          pressed.delete(slot);
          close(slot);
          continue;
        }
        const since = pressed.get(slot);
        if (since === undefined) pressed.set(slot, now);
        else if (since !== "used" && now - since >= HOLD_SECONDS) {
          pressed.set(slot, "used");
          open.set(slot, { page: firstPage, cards: [] });
          setVisible(slot, true);
        }
        const menu = open.get(slot);
        if (!menu) continue;
        // One player's broken page must not leave them a cursor or stop the others' menus
        try {
          draw(layout, player, menu);
        } catch (error) {
          Console.Log(`[menu] closed ${player.GetPlayerName()}'s menu, drawing it threw: ${error}`);
          close(slot);
        }
      }
    },
  };
}
