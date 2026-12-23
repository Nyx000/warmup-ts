import { expect, test } from "bun:test";
import { createGamemode } from "../src/core/gamemode";
import { hudText } from "../src/plugins/hud-text";
import type { HudText } from "../src/plugins/hud-text";
import { CustomHudLayout, engine } from "./fake-point-script";

const NAME = "wts_hud_text_0";
const BAR = "rush_attack_defend";

function start(content: Map<number, HudText | undefined>) {
  createGamemode({ name: "Test", plugins: [hudText({ content: (slot) => content.get(slot) })] });
  engine.activate();
  return ["Alice", "Bob"].map((name) => {
    const player = engine.addPlayer(name);
    engine.fire("OnPlayerConnect", { player });
    return player.GetPlayerSlot();
  });
}

function placeLayout(): CustomHudLayout {
  const layout = new CustomHudLayout(NAME);
  engine.entities.set(NAME, layout);
  return layout;
}

test("each player sees their own text and tint, sent again only when it changes", () => {
  const content = new Map<number, HudText | undefined>();
  const [alice, bob] = start(content);
  content.set(alice, { text: "ONE\nTWO", tint: "gold" }).set(bob, { text: "THREE", tint: "red" });
  const layout = placeLayout();
  engine.tick();
  engine.tick();
  expect(layout.sent.map((line) => line.replaceAll("\u00a0", ""))).toEqual([`${alice} ${BAR}: ONE\nTWO`, `${bob} ${BAR}: THREE`]);
  expect([alice, bob].map((slot) => layout.hasClass(slot, BAR, "negativeColor"))).toEqual([false, true]);

  content.set(bob, { text: "THREE", tint: "blue" });
  engine.tick();
  expect(layout.hasClass(bob, BAR, "negativeColor")).toBe(false);
  expect(layout.hasClass(bob, BAR, "ct")).toBe(true);
});

test("a player with no text sees no bar, until they have some", () => {
  const content = new Map<number, HudText | undefined>();
  const [alice, bob] = start(content);
  content.set(bob, { text: "HERE", tint: "gold" });
  const layout = placeLayout();
  const hidden = () => [alice, bob].map((slot) => layout.hasClass(slot, BAR, "hide"));
  engine.tick();
  expect(hidden()).toEqual([true, false]);
  content.set(alice, { text: "NOW", tint: "gold" });
  engine.tick();
  expect(hidden()).toEqual([false, false]);
});

test("the layout a round restart brings back gets everything again", () => {
  const content = new Map<number, HudText | undefined>();
  const [alice] = start(content);
  content.set(alice, { text: "ONE", tint: "gold" });
  const first = placeLayout();
  engine.tick();
  first.valid = false;
  const second = placeLayout();
  engine.tick();
  expect(second.sent).toEqual(first.sent);
  expect(second.sent).toHaveLength(1);
});

test("a missing layout is logged once", () => {
  start(new Map());
  for (let i = 0; i < 30; i++) engine.tick(1);
  expect(engine.logs.filter((line) => line.includes("no custom_hud_layout"))).toEqual([`[hudText] no custom_hud_layout named ${NAME}; it stays off the screen`]);
});
