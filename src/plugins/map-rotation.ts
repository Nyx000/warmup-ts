/**
 * Moves the server between maps. `next()` changes to the map players voted for, or to a random one
 * from the list, and players can rock the vote: once more than half the humans on the server have
 * typed !rtv, it changes. Never to the map already running, and only ever to a map on the list,
 * since changelevel runs whatever it is given.
 *
 * `candidates()`, `vote()` and `votesFor()` are for a gamemode's own voting, such as a menu page:
 * players choose between a few maps, and a vote only decides where the next change goes.
 */

import { Console, Instance } from "cs_script/point_script";
import type { CSPlayerController } from "cs_script/point_script";
import { commands, say } from "../core/chat";
import type { Plugin } from "../core/plugin";
import { connectedPlayers, playerStore } from "../core/players";
import { after } from "../core/timers";

const CANDIDATES = 3;

export interface MapRotation extends Plugin {
  /** Changes the map after `seconds`: to the candidate with the most votes, ties at random, or to any other map with no votes. */
  next(seconds?: number): void;
  /** The maps to choose between: three at random (fewer on a short list), the same for everyone until the map changes. */
  candidates(): string[];
  /** A player's vote for a candidate; another vote replaces it. false for a map that isn't one, or once the change is under way. */
  vote(player: CSPlayerController, map: string): boolean;
  votesFor(map: string): number;
}

const pickRandom = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

export function mapRotation({ maps, delay = 5 }: { maps: string[]; delay?: number }): MapRotation {
  const rtvs = playerStore<true>();
  const votes = playerStore<string>();
  let drawn: string[] | undefined;
  let changing = false;

  const others = () => maps.filter((map) => map !== Instance.GetMapName());
  const votesFor = (map: string) => [...votes.values()].filter((voted) => voted === map).length;

  function candidates(): string[] {
    if (drawn) return drawn;
    const left = others();
    drawn = [];
    while (drawn.length < CANDIDATES && left.length > 0) drawn.push(...left.splice(Math.floor(Math.random() * left.length), 1));
    return drawn;
  }

  function vote(player: CSPlayerController, map: string): boolean {
    if (changing || !candidates().includes(map)) return false;
    votes.set(player.GetPlayerSlot(), map);
    return true;
  }

  function next(seconds = delay): void {
    const most = Math.max(...candidates().map(votesFor));
    const choices = most > 0 ? candidates().filter((map) => votesFor(map) === most) : others();
    if (changing || choices.length === 0) return;
    changing = true;
    const map = pickRandom(choices);
    say(`Next map: ${map}`);
    after(seconds, () => Console.ServerCommand(`changelevel ${map}`));
  }

  function rockTheVote({ player }: { player: CSPlayerController }): void {
    if (changing) return;
    rtvs.set(player.GetPlayerSlot(), true);
    const humans = connectedPlayers().filter((controller) => !controller.IsBot()).length;
    const needed = Math.floor(humans / 2) + 1;
    if (rtvs.size >= needed) next();
    else say(`${player.GetPlayerName()} wants a new map (${rtvs.size}/${needed}). Type !rtv to vote`);
  }

  return {
    ...commands({ "!rtv": rockTheVote, rtv: rockTheVote }),
    name: "mapRotation",
    players: { rtvs, votes },
    // The votes are carried across a hot reload, so the maps they are for must be too
    saveState: () => drawn,
    restoreState(state) {
      drawn = state as string[] | undefined;
    },
    next,
    candidates,
    vote,
    votesFor,
  };
}
