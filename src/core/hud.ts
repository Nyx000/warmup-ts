/**
 * Finds the on-screen layouts plugins draw with. A layout is a `custom_hud_layout` entity, placed
 * in the map or provided by the server's pools (see serverPools), and looked up by name.
 */

import { Console, Entities, Instance } from "cs_script/point_script";
import type { CustomHudLayout } from "cs_script/point_script";

// A server's pools load a moment after the script starts and after each round restart
const MISSING_SECONDS = 10;

/**
 * Returns a function that gives the layout of that name, or undefined while there is none. A round
 * restart can replace the entity, and the new one shows nothing yet: `onNew` runs for each one found,
 * so the plugin can set it up and forget what it had sent. A layout still missing after 10 seconds
 * is logged once.
 */
export function hudLayout(pluginName: string, name: string, onNew: (layout: CustomHudLayout) => void): () => CustomHudLayout | undefined {
  let layout: CustomHudLayout | undefined;
  let missingSince: number | undefined;
  let warned = false;

  return () => {
    if (layout?.IsValid()) return layout;
    layout = Entities.FindByName(name).find((entity) => entity.IsValid()) as CustomHudLayout | undefined;
    if (layout) {
      missingSince = undefined;
      onNew(layout);
      return layout;
    }
    missingSince ??= Instance.GetGameTime();
    if (!warned && Instance.GetGameTime() - missingSince > MISSING_SECONDS) {
      warned = true;
      Console.Log(`[${pluginName}] no custom_hud_layout named ${name}; it stays off the screen`);
    }
    return undefined;
  };
}
