import { expect, test } from "bun:test";
import { Console, Entities } from "cs_script/point_script";
import { engine } from "./fake-point-script";

// Game tests lean on these rules of the fake, so they are pinned here. Measured on CS2 build 2000942.

test.each([
  ["prop_dynamic", true], ["prop_physics_multiplayer", true], ["chicken", true], ["weapon_deagle", true],
  ["info_target", true], ["trigger_multiple", true],
  ["logic_relay", false], ["point_worldtext", false], ["env_explosion", false], ["info_particle_system", false],
  ["ambient_generic", false],
])("Entities.Spawn(%s) is valid: %p", (classname, accepted) => {
  const spawned = Entities.Spawn([{ classname, targetname: "thing" }]);
  expect(spawned.map((entity) => entity.IsValid())).toEqual([accepted]);
  // Accepted entities keep their name and land at the origin; refused ones can't be found and are logged
  expect(Entities.FindByName("thing")).toHaveLength(accepted ? 1 : 0);
  expect(engine.logs.includes("Entities.Spawn invoked with bad classname")).toBe(!accepted);
  if (accepted) expect(spawned[0].GetAbsOrigin()).toEqual({ x: 0, y: 0, z: 0 });
});

test("a removed entity throws on any method but IsValid, and mp_restartgame removes what a script spawned", () => {
  const [prop] = Entities.Spawn([{ classname: "prop_dynamic", targetname: "crate" }]);
  prop.Remove();
  expect(prop.IsValid()).toBe(false);
  expect(() => prop.GetAbsOrigin()).toThrow("Method Entity.GetAbsOrigin invoked on an invalid entity.");

  const [other] = Entities.Spawn([{ classname: "chicken", targetname: "hen" }]);
  Console.ServerCommand("mp_restartgame 1");
  expect(other.IsValid()).toBe(false);
  expect(Entities.FindByName("hen")).toEqual([]);
});

test("pawn.Reset() revives a killed pawn and heals a hurt one to 100", () => {
  const { pawn } = engine.addPlayer("Comb");
  pawn.alive = false;
  pawn.health = 0;
  pawn.Reset();
  expect([pawn.IsAlive(), pawn.GetHealth()]).toEqual([true, 100]);
});

test("a connected output reaches its callback until it is disconnected", () => {
  const [prop] = Entities.Spawn([{ classname: "prop_physics_multiplayer" }]);
  const seen: object[] = [];
  const id = Entities.ConnectOutput({ target: prop, output: "OnBreak", callback: (data) => void seen.push(data) });
  expect(id).toBeNumber();

  engine.fireOutput(prop, "OnTakeDamage");
  engine.fireOutput(prop, "OnBreak", { value: 1 });
  Entities.DisconnectOutput(id as number);
  engine.fireOutput(prop, "OnBreak");
  expect(seen).toEqual([{ value: 1 }]);
});
