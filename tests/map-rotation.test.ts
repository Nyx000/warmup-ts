import { expect, test } from "bun:test";
import { createGamemode } from "../src/core/gamemode";
import { mapRotation } from "../src/plugins/map-rotation";
import { engine } from "./fake-point-script";

const MAPS = ["de_inferno", "de_dust2", "de_nuke"];

function start() {
  const rotation = mapRotation({ maps: MAPS });
  createGamemode({ name: "Test", plugins: [rotation] });
  engine.mapName = "de_inferno";
  engine.activate();
  return rotation;
}

function join(name: string, bot = false) {
  const player = engine.addPlayer(name);
  player.bot = bot;
  engine.fire("OnPlayerConnect", { player });
  return player;
}

const changes = () => engine.commands.filter((command) => command.startsWith("changelevel"));

test.each([
  ["one human of one", 1, 1, true],
  ["one human of two", 2, 1, false],
  ["two humans of three", 3, 2, true],
  ["two humans of four", 4, 2, false],
])("!rtv from %s changes the map: %p", (_, humans, voters, passes) => {
  start();
  const players = Array.from({ length: humans }, (__, i) => join(`Player${i}`));
  join("Bot", true);
  for (const player of players.slice(0, voters)) engine.fire("OnPlayerChat", { player, text: "!rtv" });
  engine.tick(5);
  expect(changes()).toHaveLength(passes ? 1 : 0);
});

test("a vote counts once per player, and a leaver's vote goes with them", () => {
  start();
  const [alice, bob, carol] = ["Alice", "Bob", "Carol"].map((name) => join(name));
  engine.fire("OnPlayerChat", { player: alice, text: "rtv" });
  engine.fire("OnPlayerChat", { player: alice, text: "rtv" });
  alice.connected = false;
  engine.fire("OnPlayerDisconnect", { playerSlot: alice.GetPlayerSlot() });
  engine.fire("OnPlayerChat", { player: bob, text: "!rtv" });
  engine.tick(5);
  expect(changes()).toEqual([]);
  engine.fire("OnPlayerChat", { player: carol, text: "!rtv" });
  engine.tick(5);
  expect(changes()).toHaveLength(1);
});

test("next() changes once, after the delay, to another map on the list", () => {
  const rotation = start();
  rotation.next(10);
  rotation.next(10);
  engine.tick(9);
  expect(changes()).toEqual([]);
  engine.tick(1);
  expect(changes()).toHaveLength(1);
  expect(["changelevel de_dust2", "changelevel de_nuke"]).toContain(changes()[0]);
});

test("next() goes to the map with the most votes; a new vote replaces the old one, and a leaver's goes", () => {
  const rotation = mapRotation({ maps: ["de_inferno", "de_dust2", "de_nuke", "de_train", "de_mirage"] });
  createGamemode({ name: "Test", plugins: [rotation] });
  engine.mapName = "de_inferno";
  engine.activate();
  const [first, second] = rotation.candidates();
  const [alice, bob, carol] = ["Alice", "Bob", "Carol"].map((name) => join(name));
  expect(rotation.vote(alice as never, second)).toBe(true);
  expect(rotation.vote(bob as never, first)).toBe(true);
  expect(rotation.vote(carol as never, first)).toBe(true);
  rotation.vote(bob as never, second);
  engine.fire("OnPlayerDisconnect", { playerSlot: carol.GetPlayerSlot() });
  expect([first, second].map((map) => rotation.votesFor(map))).toEqual([0, 2]);
  rotation.next(1);
  engine.tick(1);
  expect(changes()).toEqual([`changelevel ${second}`]);
});

test("the maps to vote on are three others, the same each time, and nothing else can be voted for", () => {
  const rotation = mapRotation({ maps: ["de_inferno", "de_dust2", "de_nuke", "de_train", "de_mirage"] });
  createGamemode({ name: "Test", plugins: [rotation] });
  engine.mapName = "de_inferno";
  engine.activate();
  const candidates = rotation.candidates();
  expect(new Set(candidates).size).toBe(3);
  expect(candidates).not.toContain("de_inferno");
  expect(rotation.candidates()).toEqual(candidates);
  expect(rotation.vote(join("Alice") as never, "de_inferno")).toBe(false);
});

test("a hot reload keeps the maps being voted on, and the votes", () => {
  const maps = ["de_inferno", "de_dust2", "de_nuke", "de_train", "de_mirage", "de_overpass", "de_vertigo"];
  let rotation = mapRotation({ maps });
  const load = () => {
    rotation = mapRotation({ maps });
    createGamemode({ name: "Test", plugins: [rotation] });
  };
  load();
  engine.mapName = "de_inferno";
  engine.activate();
  const candidates = rotation.candidates();
  rotation.vote(join("Alice") as never, candidates[0]);
  engine.reload(load);
  expect(rotation.candidates()).toEqual(candidates);
  expect(rotation.votesFor(candidates[0])).toBe(1);
});

test("a hot reload keeps a change under way, at its time", () => {
  start().next(10);
  engine.tick(4);
  engine.reload(() => createGamemode({ name: "Test", plugins: [mapRotation({ maps: MAPS })] }));
  engine.tick(5);
  expect(changes()).toEqual([]);
  engine.tick(1);
  expect(changes()).toHaveLength(1);
});

test("a hot reload after a change that failed doesn't send it again", () => {
  start().next(1);
  engine.tick(2);
  engine.reload(() => createGamemode({ name: "Test", plugins: [mapRotation({ maps: MAPS })] }));
  engine.tick(1);
  expect(changes()).toHaveLength(1);
});

test("a hot reload drops a map no longer on the list, from the vote and from a change under way", () => {
  let rotation = mapRotation({ maps: ["de_inferno", "de_dust2"] });
  createGamemode({ name: "Test", plugins: [rotation] });
  engine.mapName = "de_inferno";
  engine.activate();
  rotation.vote(join("Alice") as never, "de_dust2");
  rotation.next(1);
  engine.reload(() => {
    rotation = mapRotation({ maps: ["de_inferno", "de_nuke"] });
    createGamemode({ name: "Test", plugins: [rotation] });
  });
  engine.tick(1);
  expect(changes()).toEqual([]);
  expect(rotation.candidates()).toEqual(["de_nuke"]);
  rotation.next(1);
  engine.tick(1);
  expect(changes()).toEqual(["changelevel de_nuke"]);
});
