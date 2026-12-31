import { expect, test } from "bun:test";
import { createGamemode } from "../src/core/gamemode";
import { menu } from "../src/plugins/menu";
import type { MenuPage } from "../src/plugins/menu";
import { CSInputs, CustomHudLayout, engine } from "./fake-point-script";

const LEFT = "sharedownloadlink";
const MIDDLE = "downloadmatch";
const RIGHT = "moreoptions";

function placeLayouts() {
  const [buttons, cards] = ["wts_menu_buttons_0", "wts_menu_cards_0"].map((name) => {
    const layout = new CustomHudLayout(name);
    engine.entities.set(name, layout);
    return layout;
  });
  return { buttons, cards };
}

function start(beforePage: (player: { GetPlayerName(): string }) => void = () => {}) {
  let count = 0;
  const inert = (name: string) => ({ name, picture: "101" as const, pick: () => undefined });
  const second: MenuPage = () => ({ title: "SECOND", cards: [inert("X"), inert("Y"), inert("Z")] });
  const first: MenuPage = (player) => {
    beforePage(player);
    return {
      title: "FIRST",
      cards: [
        { name: "OPEN", picture: "101", pick: () => second },
        { name: `COUNT ${count}`, picture: "102", pick: () => void count++ },
        { name: "CLOSE", picture: "103", pick: () => "close" },
      ],
    };
  };
  createGamemode({ name: "Test", plugins: [menu({ page: first })] });
  engine.activate();
  const player = engine.addPlayer("Alice");
  engine.fire("OnPlayerConnect", { player });
  const layouts = placeLayouts();
  engine.tick();
  const slot = player.GetPlayerSlot();
  const pawn = player.GetPlayerPawn();
  return {
    ...layouts,
    player,
    slot,
    pawn,
    press(seconds = 0.5) {
      pawn.inputs = CSInputs.USE;
      engine.tick();
      engine.tick(seconds);
    },
    release() {
      pawn.inputs = 0;
      engine.tick();
    },
    click(buttonId: string, layout = layouts.buttons) {
      engine.fire("OnCustomHudClicked", { player, layout, buttonId });
      engine.tick();
    },
    names: () => ["rush_room_1", "rush_room_2", "rush_room_3"].map((card) => layouts.cards.textOf(slot, card)),
    /** The cursor, the buttons and the cards go together, or a player has a cursor and no menu. */
    isOpen(at = layouts) {
      const cursor = at.buttons.IsInputCaptureEnabled(slot);
      expect(!at.buttons.hasClass(slot, LEFT, "hide")).toBe(cursor);
      expect(!at.cards.hasClass(slot, "rush_matchstate", "hide")).toBe(cursor);
      return cursor;
    },
  };
}

test("holding the key opens the first page with a cursor, and letting go closes it", () => {
  const game = start();
  expect(game.isOpen()).toBe(false);
  game.press();
  expect(game.isOpen()).toBe(true);
  expect(game.names()).toEqual(["OPEN", "COUNT 0", "CLOSE"]);
  game.release();
  expect(game.isOpen()).toBe(false);
});

test("a tap of the key opens nothing", () => {
  const game = start();
  game.press(0.1);
  game.release();
  game.press(0.1);
  expect(game.isOpen()).toBe(false);
});

test("a click opens a page, stays with the card's new name, or closes until the key is pressed again", () => {
  const game = start();
  game.press();
  game.click(MIDDLE);
  expect(game.names()).toEqual(["OPEN", "COUNT 1", "CLOSE"]);
  game.click(RIGHT);
  engine.tick(1);
  expect(game.isOpen()).toBe(false);

  game.release();
  game.press();
  game.click(LEFT);
  expect(game.isOpen()).toBe(true);
  expect(game.names()).toEqual(["X", "Y", "Z"]);
});

test("a card shows one picture, also after the menu was closed on another page", () => {
  const game = start();
  const pictures = (card: string) => ["101", "102", "103"].filter((picture) => game.cards.hasClass(game.slot, card, `room_${picture}`));
  game.press();
  game.click(LEFT);
  expect(pictures("rush_room_2")).toEqual(["101"]);
  game.release();
  game.press();
  expect(pictures("rush_room_2")).toEqual(["102"]);
});

test("an open page sends its text once", () => {
  const game = start();
  game.press();
  game.cards.sent = [];
  engine.tick();
  engine.tick();
  expect(game.cards.sent).toEqual([]);
});

test.each<[string, (game: ReturnType<typeof start>) => void]>([
  ["the player dies", ({ pawn }) => { pawn.alive = false; engine.tick(); }],
  ["the round ends", () => { engine.fire("OnRoundEnd", {}); engine.tick(1); }],
  ["the player leaves", ({ slot }) => engine.fire("OnPlayerDisconnect", { playerSlot: slot })],
  ["the script reloads", () => engine.reload(() => {})],
])("the cursor goes when %s", (_, happens) => {
  const game = start();
  game.press();
  expect(game.isOpen()).toBe(true);
  happens(game);
  expect(game.isOpen()).toBe(false);
});

test("a click counts only for an open menu, and only from the menu's own layout", () => {
  const game = start();
  game.click(MIDDLE);
  game.press();
  game.click(MIDDLE, new CustomHudLayout("another_layout"));
  game.click("not a button of ours");
  expect(game.names()).toEqual(["OPEN", "COUNT 0", "CLOSE"]);
});

test("the menu works with the layouts a round restart brings back", () => {
  const game = start();
  game.press();
  game.buttons.valid = false;
  game.cards.valid = false;
  const layouts = placeLayouts();
  engine.tick();
  game.release();
  game.press();
  expect(game.isOpen(layouts)).toBe(true);
  expect(layouts.cards.textOf(game.slot, "rush_room_1")).toBe("OPEN");
});

test("the cursor goes when only the cards are replaced", () => {
  const game = start();
  game.press();
  game.cards.valid = false;
  engine.entities.set("wts_menu_cards_0", new CustomHudLayout("wts_menu_cards_0"));
  engine.tick(0.1);
  expect(game.buttons.IsInputCaptureEnabled(game.slot)).toBe(false);
});

test("the cursor goes when the cards disappear for good", () => {
  const game = start();
  game.press();
  game.cards.valid = false;
  engine.entities.delete("wts_menu_cards_0");
  engine.tick(0.1);
  expect(game.buttons.IsInputCaptureEnabled(game.slot)).toBe(false);
});

test("a page that throws closes that player's menu and leaves the others' working", () => {
  const game = start((player) => {
    if (player.GetPlayerName() === "Alice") throw new Error("boom");
  });
  const bob = engine.addPlayer("Bob");
  bob.pawn.inputs = CSInputs.USE;
  game.press();
  expect(game.isOpen()).toBe(false);
  expect(engine.logs).toContain("[menu] closed Alice's menu, drawing it threw: Error: boom");
  expect(game.buttons.IsInputCaptureEnabled(bob.GetPlayerSlot())).toBe(true);
  expect(game.cards.textOf(bob.GetPlayerSlot(), "rush_room_1")).toBe("OPEN");
});

test("a click runs the card on the screen, also when the page has changed since it was drawn", () => {
  const picked: string[] = [];
  let offer = "RIFLE";
  const card = (name: string) => ({ name, picture: "101" as const, pick: () => void picked.push(name) });
  const game = start();
  engine.reload(() =>
    createGamemode({ name: "Test", plugins: [menu({ page: () => ({ title: "SHOP", cards: [card(offer), card("B"), card("C")] }) })] }),
  );
  game.press();
  offer = "PISTOL";
  game.click(LEFT);
  expect(picked).toEqual(["RIFLE"]);
});
