/**
 * Test double for the cs_script/point_script module: enough of the engine for the framework
 * and its plugins to run under `bun test`. preload.ts installs it in place of the real
 * module; tests drive it through `engine`. It is not a game simulation. What it encodes of
 * the engine beyond the API (which classes Entities.Spawn accepts, a removed entity throwing) was
 * measured on CS2 build 2000942; rules nobody measured are left out rather than guessed.
 */

// Values from cs_script.d.ts; declared first because the pawn class reads it
export const CSMoveType = {
  INVALID: -1, NONE: 0, WALK: 1, FLYGRAVITY: 2, VPHYSICS: 3, NOCLIP: 4, OBSERVER: 5, LADDER: 6, CUSTOM: 7,
} as const;

interface ReloadHandlers {
  before?: () => unknown;
  after?: (memory: unknown) => void;
}

const callbacks = new Map<string, unknown>();
const players: CSPlayerController[] = [];
let think: (() => void) | undefined;
let nextThink = -1;
let time = 0;
const connections = new Map<number, { target: object; output: string; callback: (inputData: object) => unknown }>();
let lastConnection = 0;

type Vector = { x: number; y: number; z: number };

/**
 * Like the engine, a removed entity keeps answering IsValid() but throws on any other method.
 * Fields stay readable so a test can look at what is left.
 */
export class Entity {
  valid = true;
  classname = "info_target";
  name = "";
  position: Vector = { x: 0, y: 0, z: 0 };
  angles = { pitch: 0, yaw: 0, roll: 0 };
  /** The last velocity Teleport set. */
  velocity: Vector | undefined;

  constructor() {
    return new Proxy(this, {
      get(target, key, receiver) {
        const value: unknown = Reflect.get(target, key, receiver);
        if (target.valid || typeof value !== "function" || key === "IsValid") return value;
        return () => { throw new Error(`Method Entity.${String(key)} invoked on an invalid entity.`); };
      },
    });
  }

  IsValid() { return this.valid; }
  GetClassName() { return this.classname; }
  GetEntityName() { return this.name; }
  SetEntityName(name: string) { this.name = name; }
  GetAbsOrigin() { return { ...this.position }; }
  GetAbsAngles() { return { ...this.angles }; }
  Teleport({ position, velocity }: { position?: Vector; velocity?: Vector }) {
    if (position) this.position = { ...position };
    if (velocity) this.velocity = { ...velocity };
  }
  FireInput(config: { input: string; value?: unknown }) { engine.inputs.push({ target: this, ...config }); }
  Remove() { this.valid = false; }
}

/** A panel's classes and text as each player would see them: their own value, or else the one set for everyone. */
export class CustomHudLayout extends Entity {
  classname = "custom_hud_layout";
  private readonly classes = new Map<string, boolean>();
  private readonly text = new Map<string, string>();
  private readonly cursors = new Set<number>();
  /** Per-player text calls, in order, as "slot panel: text". */
  sent: string[] = [];

  constructor(name = "") {
    super();
    this.name = name;
  }

  SetHasClass(panel: string, name: string, on = false) { this.classes.set(`${panel} ${name}`, on); }
  SetHasClassForPlayer(slot: number, panel: string, name: string, on = false) { this.classes.set(`${slot} ${panel} ${name}`, on); }
  SetDialogVariableStringForPlayer(slot: number, panel: string, _variable: string, value = "") {
    this.text.set(`${slot} ${panel}`, value);
    this.sent.push(`${slot} ${panel}: ${value}`);
  }
  SetInputCaptureEnabled(slot: number, on: boolean) {
    if (on) this.cursors.add(slot);
    else this.cursors.delete(slot);
  }
  IsInputCaptureEnabled(slot: number) { return this.cursors.has(slot); }

  hasClass(slot: number, panel: string, name: string) { return this.classes.get(`${slot} ${panel} ${name}`) ?? this.classes.get(`${panel} ${name}`) ?? false; }
  textOf(slot: number, panel: string) { return this.text.get(`${slot} ${panel}`); }
}

export class CSPlayerPawn extends Entity {
  weapons: string[] = [];
  alive = true;
  team = 2;
  moveType: number = CSMoveType.WALK;
  classname = "player";
  /** CSInputs held down, as a bit mask. */
  inputs = 0;
  glowing = false;
  health = 100;

  constructor(private readonly controller: CSPlayerController) {
    super();
  }

  IsAlive() { return this.alive; }
  GetTeamNumber() { return this.team; }
  GetMoveType() { return this.moveType; }
  SetMoveType(moveType: number) { this.moveType = moveType; }
  GetEyeAngles() { return { ...this.angles }; }
  GetEyePosition() { return { ...this.position, z: this.position.z + 64 }; }
  GetHealth() { return this.health; }
  /** Every TakeDamage call, in order. */
  damageTaken: { damage: number; damageTypes?: number; attacker?: unknown; weapon?: unknown }[] = [];
  TakeDamage(damage: { damage: number; damageTypes?: number; attacker?: unknown; weapon?: unknown }) { this.damageTaken.push(damage); return damage.damage; }
  Glow() { this.glowing = true; }
  Unglow() { this.glowing = false; }
  GetPlayerController() { return this.controller; }
  /** Heals to 100 and revives, at once; the engine took up to 0.5 s to revive a bot. */
  Reset() {
    this.alive = true;
    this.health = 100;
  }
  DestroyWeapons() { this.weapons = []; }
  GiveNamedItem(name: string) { this.weapons.push(name); }
  FindWeapon(name: string) { return this.weapons.includes(name) ? {} : undefined; }
  FindWeaponBySlot(slot: number) { return this.weapons.some((name) => gearSlot(name) === slot) ? {} : undefined; }
  IsInputPressed(input: number) { return (this.inputs & input) !== 0; }
  GetAbsVelocity() { return { ...(this.velocity ?? { x: 0, y: 0, z: 0 }) }; }
}

export class CSPlayerController extends Entity {
  team = 0;
  bot = false;
  classname = "cs_player_controller";
  readonly pawn = new CSPlayerPawn(this);

  constructor(private readonly slot: number, private readonly playerName: string) {
    super();
  }

  GetPlayerSlot() { return this.slot; }
  GetPlayerName() { return this.playerName; }
  IsBot() { return this.bot; }
  /** false once the player has left, though the controller stays in the list. */
  connected = true;
  IsConnected() { return this.connected; }
  GetPlayerPawn() { return this.pawn; }
  money = 0;
  /** Like the real server: money never goes below 0. */
  AddMoneySpendableNow(amount: number) { this.money = Math.max(0, this.money + amount); }
  GetMoneySpendableNow() { return this.money; }
  JoinTeam(team: number) { this.team = team; }
}

export const engine = {
  /** Console.Log lines, in order. */
  logs: [] as string[],
  /** Console.ServerCommand commands, in order. */
  commands: [] as string[],
  freezePeriod: false,
  warmupPeriod: false,
  /** Convar values, set by Console.SetConvar or by a "name value" Console.ServerCommand. */
  convars: new Map<string, unknown>(),
  /** Convars the server ignores writes to, as a protected one would. */
  refused: new Set<string>(),
  /** On/off convars: like the real server, GetConvarNumber can't read them. */
  booleans: new Set<string>(),
  /** GameRules.TerminateRound calls: [reason, delay]. */
  roundEnds: [] as [number, number | undefined][],
  /** GameRules.AddTeamScore calls: [team, score]. */
  scores: [] as [number, number][],
  /** Instance.On* callbacks and "Console.<method>" names to leave out, as an older CS2 build would. */
  unsupported: new Set<string>(),
  /** Map entities Entities.FindByName can find, by name. */
  entities: new Map<string, object>(),
  /** FireInput calls on map entities, in order. */
  inputs: [] as { target: object; input: string; value?: unknown }[],
  /** Map entities Entities.FindByClass can find, by class. */
  classes: new Map<string, object[]>(),
  /** Everything Entities.Spawn accepted, removed ones included. */
  spawned: [] as Entity[],
  /** What Instance.GetMapName returns. */
  mapName: "",

  reset(): void {
    callbacks.clear();
    players.length = 0;
    think = undefined;
    nextThink = -1;
    time = 0;
    this.logs.length = 0;
    this.commands.length = 0;
    this.freezePeriod = false;
    this.warmupPeriod = false;
    this.roundEnds.length = 0;
    this.scores.length = 0;
    this.convars.clear();
    this.refused.clear();
    this.booleans.clear();
    this.unsupported.clear();
    this.entities.clear();
    this.inputs.length = 0;
    this.classes.clear();
    this.spawned.length = 0;
    connections.clear();
    lastConnection = 0;
    this.mapName = "";
  },

  /** Runs the callbacks connected to a target's output, as if the engine fired it. */
  fireOutput(target: object, output: string, inputData: object = {}): void {
    for (const connection of [...connections.values()]) {
      if (connection.target === target && connection.output === output) connection.callback(inputData);
    }
  },

  /** Runs the callback the script registered for an Instance.On* event; returns its result. */
  fire(event: string, arg?: unknown): unknown {
    const callback = callbacks.get(event);
    if (typeof callback !== "function") throw new Error(`Nothing registered for Instance.${event}`);
    return callback(arg);
  },

  activate(): void {
    this.fire("OnActivate");
  },

  /** Moves game time forward, then runs the think callback once if it is due. */
  tick(seconds = 1): void {
    time += seconds;
    if (think && nextThink >= 0 && nextThink <= time) think();
  },

  /** script_reload: the old script's `before`, a fresh load with no callbacks, then the new `after`. */
  reload(load: () => void): void {
    const memory = (callbacks.get("OnScriptReload") as ReloadHandlers | undefined)?.before?.();
    callbacks.clear();
    think = undefined;
    load();
    (callbacks.get("OnScriptReload") as ReloadHandlers | undefined)?.after?.(memory);
  },

  addPlayer(name: string): CSPlayerController {
    const controller = new CSPlayerController(players.length, name);
    players.push(controller);
    return controller;
  },
};

const instanceMethods: Record<string, unknown> = {
  SetThink(callback: () => void) { think = callback; },
  SetNextThink(at: number) { nextThink = at; },
  GetGameTime: () => time,
  GetAllPlayerControllers: () => [...players],
  // By index, since a removed controller can no longer say its slot; slots are indexes here
  GetPlayerController: (slot: number) => players[slot],
  GetMapName: () => engine.mapName,
};

// Every Instance.On* takes one registration, as in CS2: a second one throws
export const Instance = new Proxy(instanceMethods, {
  get(target, key) {
    if (typeof key !== "string" || !key.startsWith("On")) return target[key as string];
    if (engine.unsupported.has(key)) return undefined;
    return (callback: unknown) => {
      if (callbacks.has(key)) throw new Error(`Instance.${key} is already registered`);
      callbacks.set(key, callback);
    };
  },
});

// Tests store plain objects, so FireInput is added on the way out. Non-enumerable, so
// toEqual on a test's own object still sees only what the test put there.
function mapEntity(entity: object): object {
  if (!("FireInput" in entity)) {
    const FireInput = (config: Omit<(typeof engine.inputs)[number], "target">) => void engine.inputs.push({ target: entity, ...config });
    Object.defineProperty(entity, "FireInput", { value: FireInput });
  }
  return entity;
}

// Measured: any other class is refused with "bad classname" and comes back as one invalid entity
const SPAWNABLE = new Set([
  "prop_dynamic", "prop_dynamic_override", "prop_physics_override", "prop_physics_multiplayer", "prop_ragdoll",
  "prop_door_rotating", "chicken", "light_omni2", "light_spot", "info_target", "info_teleport_destination",
  "trigger_multiple", "func_button", "func_door", "func_breakable", "func_physbox",
]);

const liveSpawned = () => engine.spawned.filter((entity) => entity.valid);

export const Entities = {
  Spawn: (list: { classname: string; origin?: Vector; angles?: Entity["angles"]; targetname?: string }[]) =>
    list.map(({ classname, origin, angles, targetname }) => {
      const entity = new Entity();
      entity.classname = classname;
      if (!SPAWNABLE.has(classname) && !classname.startsWith("weapon_")) {
        entity.valid = false;
        engine.logs.push("Entities.Spawn invoked with bad classname");
        return entity;
      }
      if (origin) entity.position = { ...origin };
      if (angles) entity.angles = { ...angles };
      if (targetname) entity.name = targetname;
      engine.spawned.push(entity);
      return entity;
    }),
  FindByName: (name: string) => [
    ...(engine.entities.has(name) ? [mapEntity(engine.entities.get(name) as object)] : []),
    ...liveSpawned().filter((entity) => entity.name === name),
  ],
  FindByClass: (className: string) => [
    ...(engine.classes.get(className) ?? []).map(mapEntity),
    ...liveSpawned().filter((entity) => entity.classname === className),
  ],
  ConnectOutput({ target, output, callback }: { target: object; output: string; callback: (inputData: object) => unknown }) {
    connections.set(++lastConnection, { target, output, callback });
    return lastConnection;
  },
  DisconnectOutput: (id: number) => void connections.delete(id),
};

function setConvar(name: string, value: unknown): void {
  if (!engine.refused.has(name)) engine.convars.set(name, value);
}

const consoleMethods: Record<string, unknown> = {
  Log: (message: string) => void engine.logs.push(message),
  ServerCommand(command: string) {
    engine.commands.push(command);
    // Measured: a restart removes every entity a script spawned
    if (/^mp_restartgame\b/.test(command)) for (const entity of engine.spawned) entity.valid = false;
    const [, name, value] = command.match(/^(\S+) "?(.*?)"?$/) ?? [];
    if (name) setConvar(name, value);
  },
  SetConvar: setConvar,
  GetConvarNumber: (name: string) =>
    engine.convars.has(name) && !engine.booleans.has(name) ? Number(engine.convars.get(name)) : undefined,
  GetConvarBoolean: (name: string) => (engine.convars.has(name) ? Number(engine.convars.get(name)) !== 0 : undefined),
  GetConvarString: (name: string) => (engine.convars.has(name) ? String(engine.convars.get(name)) : undefined),
};

export const Console = new Proxy(consoleMethods, {
  get: (target, key) => (engine.unsupported.has(`Console.${String(key)}`) ? undefined : target[key as string]),
});

export const GameRules = {
  IsFreezePeriod: () => engine.freezePeriod,
  IsWarmupPeriod: () => engine.warmupPeriod,
  GetRoundsPlayed: () => 0,
  SetRoundRemainingTime: () => {},
  AddTeamScore: (team: number, score: number) => void engine.scores.push([team, score]),
  TerminateRound: (reason: number, delay?: number) => void engine.roundEnds.push([reason, delay]),
};

/** A weapon as event objects carry it: only its type is read. */
export function weapon(type: number) {
  return { GetData: () => ({ GetType: () => type }) };
}

// Values from cs_script.d.ts
export const CSGearSlot = { INVALID: -1, RIFLE: 0, PISTOL: 1, KNIFE: 2, GRENADES: 3, C4: 4, BOOSTS: 5 } as const;

export const CSInputs = {
  NONE: 0, FORWARD: 1 << 0, BACK: 1 << 1, LEFT: 1 << 2, RIGHT: 1 << 3, WALK: 1 << 4, DUCK: 1 << 5, JUMP: 1 << 6,
  USE: 1 << 7, ATTACK: 1 << 8, ATTACK2: 1 << 9, RELOAD: 1 << 10, SHOW_SCORES: 1 << 11, LOOK_AT_WEAPON: 1 << 12,
} as const;

const PISTOLS = ["glock", "hkp2000", "usp_silencer", "p250", "elite", "fiveseven", "tec9", "cz75a", "revolver", "deagle"];
const GRENADES = ["hegrenade", "flashbang", "smokegrenade", "molotov", "incgrenade", "decoy"];

function gearSlot(name: string): number {
  const item = name.replace("weapon_", "");
  if (item === "knife") return CSGearSlot.KNIFE;
  if (item === "c4") return CSGearSlot.C4;
  if (GRENADES.includes(item)) return CSGearSlot.GRENADES;
  return PISTOLS.includes(item) ? CSGearSlot.PISTOL : CSGearSlot.RIFLE;
}

export const CSDamageTypes = {
  GENERIC: 0, CRUSH: 1 << 0, BULLET: 1 << 1, SLASH: 1 << 2, BURN: 1 << 3, VEHICLE: 1 << 4, FALL: 1 << 5,
  BLAST: 1 << 6, CLUB: 1 << 7, SHOCK: 1 << 8, SONIC: 1 << 9, BUCKSHOT: 1 << 10, DROWN: 1 << 11,
  POISON: 1 << 12, HEADSHOT: 1 << 13,
} as const;

export const CSDamageFlags = {
  NONE: 0, SUPPRESS_HEALTH_CHANGES: 1 << 0, SUPPRESS_PHYSICS_FORCE: 1 << 1, SUPPRESS_EFFECTS: 1 << 2, PREVENT_DEATH: 1 << 3,
  FORCE_DEATH: 1 << 4, SUPPRESS_DAMAGE_MODIFICATION: 1 << 5, IGNORE_ARMOR: 1 << 6,
} as const;

export const CSWeaponType = {
  KNIFE: 0, PISTOL: 1, SUBMACHINEGUN: 2, RIFLE: 3, SHOTGUN: 4, SNIPER_RIFLE: 5, MACHINEGUN: 6, C4: 7, TASER: 8,
  GRENADE: 9, EQUIPMENT: 10, STACKABLEITEM: 11, UNKNOWN: 12,
} as const;

export const CSRoundEndReason = {
  UNKNOWN: -1, IN_PROGRESS: 0, GAME_COMMENCING: 1, DRAW: 2, TARGET_BOMBED: 3, TARGET_SAVED: 4, BOMB_DEFUSED: 5,
  HOSTAGES_RESCUED: 6, HOSTAGES_NOT_RESCUED: 7, CTS_WIN: 8, TERRORISTS_WIN: 9, CTS_SURRENDER: 10,
  TERRORISTS_SURRENDER: 11,
} as const;

export const CSHitGroup = {
  INVALID: -1, GENERIC: 0, HEAD: 1, CHEST: 2, STOMACH: 3, LEFTARM: 4, RIGHTARM: 5, LEFTLEG: 6, RIGHTLEG: 7,
  NECK: 8,
} as const;
