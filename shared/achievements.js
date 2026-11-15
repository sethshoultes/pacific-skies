// The achievement catalogue. The keys and titles are the ones in the arcade manifest
// (games/<slug>.yaml), which is what the arcade accepts; `stat` and `threshold` say when the game
// unlocks one, read from the player's save (client/arcade.js): a counter in `stats`, or a best in `best`.
export const ACHIEVEMENTS = [
  { key: 'first-spark', title: 'First Spark', description: 'Bring down your first drone.', stat: 'kills', threshold: 1 },
  { key: 'stormbreaker', title: 'Stormbreaker', description: 'Bring down 100 drones.', stat: 'kills', threshold: 100 },
  { key: 'thunder-tamer', title: 'Thunder Tamer', description: 'Bring down 10 thunderheads.', stat: 'thunderheads', threshold: 10 },
  { key: 'slipstream', title: 'Slipstream', description: 'Dash 50 times.', stat: 'dashes', threshold: 50 },
  { key: 'untouchable', title: 'Untouchable', description: 'Clear a stage without being hit.', stat: 'untouched', threshold: 1 },
  { key: 'dreadnought-down', title: 'Dreadnought Down', description: 'Bring down your first dreadnought.', stat: 'bosses', threshold: 1 },
  { key: 'wingman', title: 'Wingman', description: 'Clear a stage flying together, with a friend or an AI wingman.', stat: 'together', threshold: 1 },
  { key: 'every-storm-sealed', title: 'Every Storm Sealed', description: 'Clear six stages in one run.', stat: 'streak', threshold: 6 },
  { key: 'second-wind', title: 'Second Wind', description: 'Take a continue.', stat: 'continues', threshold: 1 },
  { key: 'into-the-squall', title: 'Into the Squall', description: 'Reach stage 3.', stat: 'stage', threshold: 3 },
  { key: 'eye-of-the-storm', title: 'Eye of the Storm', description: 'Reach stage 6.', stat: 'stage', threshold: 6 },
];

/** The achievements `save` has earned that are not yet in `save.got`, in catalogue order. */
export function newlyUnlocked(save) {
  const level = (stat) => save.stats[stat] ?? save.best[stat] ?? 0;
  return ACHIEVEMENTS.filter((a) => !save.got.includes(a.key) && level(a.stat) >= a.threshold);
}
