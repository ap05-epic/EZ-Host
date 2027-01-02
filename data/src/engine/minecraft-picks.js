// Suggestions for Minecraft: modpacks, mods only the server needs, and plugins.
// Each was installed and started with EZ Host before it came on this list.
// "friends" says whether friends have to install the pack as well.
const modrinth = require('./modrinth');

const MODPACKS = [
  { slug: 'cobbleverse', title: 'COBBLEVERSE', mood: 'Pokémon', memoryMb: 4096, friends: true, why: 'A big Pokémon adventure: gyms, legendary Pokémon and regions to explore, on top of Cobblemon.' },
  { slug: 'cobblemon-fabric', title: 'Cobblemon', mood: 'Pokémon', memoryMb: 4096, friends: true, why: 'Catch, train and battle over 800 Pokémon in a normal Minecraft world, and trade with each other.' },
  { slug: 'vanilla-perfected', title: 'Vanilla Perfected', mood: 'Vanilla, but better', memoryMb: 4096, friends: true, why: 'The Minecraft you know, just smoother, prettier and with small handy extras.' },
  { slug: 'the-farm', title: 'The Farm', mood: 'Cosy', memoryMb: 4096, friends: true, why: 'A calm farm life with changing seasons, cooking, animals and pretty countryside.' },
  { slug: 'polymania', title: 'Polymania', mood: 'Building and machines', memoryMb: 6144, friends: false, why: 'Factories, furniture, food and new creatures, and your friend joins with the normal game.', note: 'Say yes to the texture download when you join.' },
  { slug: 'create_plus', title: 'Create+', mood: 'Building and machines', memoryMb: 6144, friends: true, why: 'Build moving machines, trains and factories together out of cogs and belts.', note: 'Still a test version, so expect some bugs.' },
  { slug: 'skyblock-plus', title: 'SkyBlock Plus', mood: 'Adventure', memoryMb: 3072, friends: false, why: 'Start on a tiny island in an empty sky and grow it step by step with simple goals.' },
  { slug: 'aged', title: 'Aged', mood: 'Adventure', memoryMb: 6144, friends: true, why: 'A hard medieval survival world where thirst, cold and the seasons matter.', note: 'Hard, so not the best very first world.' },
  { slug: 'osmp', title: 'Origins SMP', mood: 'Adventure', memoryMb: 6144, friends: true, why: 'Everyone picks a creature to be, with its own powers and weaknesses, in a richer world.' },
  { slug: 'herobrine-is-real', title: 'Herobrine is Real', mood: 'Scary', memoryMb: 4096, friends: true, why: 'Normal survival, but the legendary Herobrine is watching and messing with your world.' },
  { slug: 'backroomsff', title: 'Backrooms: Found Footage', mood: 'Scary', memoryMb: 4096, friends: true, why: 'Get lost together in endless yellow rooms, filmed like an old found video tape.', note: 'Can be slow on weak PCs.' },
];

// Friends join these servers as before: only the server has the mod. "needs" are
// mods it cannot start without and does not say so itself.
const SERVER_MODS = [
  { slug: 'terralith', title: 'Terralith', group: 'New places', why: 'Almost 100 new landscapes to explore, made only from normal Minecraft blocks.' },
  { slug: 'ct-overhaul-village', needs: ['cloth-config'], title: 'ChoiceTheorem\'s Overhauled Village', group: 'New places', why: 'Bigger and prettier villages and outposts that fit the land around them.' },
  { slug: 'dungeons-and-taverns', title: 'Dungeons and Taverns', group: 'New places', why: 'Adds dungeons, taverns and other buildings to find while you explore.' },
  { slug: 'structory', title: 'Structory', group: 'New places', why: 'Small ruins, camps and towers with little stories make the world feel lived in.' },
  { slug: 'nullscape', title: 'Nullscape', group: 'New places', why: 'Turns the empty End into a strange and beautiful alien world.' },
  { slug: 'fallingtree', title: 'FallingTree', group: 'Less work', why: 'Cut one log and the whole tree comes down.' },
  { slug: 'veinminer', title: 'VeinMiner', group: 'Less work', why: 'Mine one piece of ore and the whole vein breaks with it.' },
  { slug: 'double-doors', title: 'Double Doors', group: 'Less work', why: 'Both halves of a double door open with one click.' },
  { slug: 'sleep', title: 'Sleep', group: 'Play together', why: 'Only one of you has to sleep to skip the night.' },
  { slug: 'universal-graves', title: 'Universal Graves', group: 'Play together', why: 'Your things wait in a grave when you die instead of lying around.' },
  { slug: 'netherportalfix', title: 'NetherPortalFix', group: 'Play together', why: 'Nether portals always bring each of you back to the right place.' },
  { slug: 'villager-names-serilum', title: 'Villager Names', group: 'Nice extras', why: 'Every villager gets a name of their own.' },
];

// For servers that run Paper. "first" is the set for a first time together, and
// "start" a setting written before the plugin first runs (it adds the rest itself).
const PLUGINS = [
  { slug: 'huskhomes', first: true, title: 'HuskHomes', group: 'Comfort', use: '/sethome, /home and /tpa', why: 'Save your home, go back to it at any time, and jump to your friend.' },
  { slug: 'gsit', first: true, title: 'GSit', group: 'Comfort', use: '/sit', why: 'Sit on stairs and slabs, or lie down anywhere.' },
  { slug: 'sleep', first: true, title: 'Sleep', group: 'Comfort', use: 'By itself', why: 'Only one of you has to sleep to skip the night.' },
  { slug: 'veinminer', first: true, title: 'VeinMiner', group: 'Comfort', use: 'By itself', why: 'Mine one piece of ore and the whole vein breaks with it.' },
  { slug: 'treetimber', first: true, title: 'TreeTimber', group: 'Comfort', use: 'By itself', why: 'Cut one log with an axe and the whole tree falls, then a sapling is planted.' },
  { slug: 'axgraves', first: true, title: 'AxGraves', group: 'Protect your world', use: 'By itself', why: 'Your things wait in a grave for 20 minutes when you die.', start: { file: 'AxGraves/config.yml', text: 'despawn-time-seconds: 1200\n' } },
  { slug: 'coreprotect', first: true, title: 'CoreProtect', group: 'Protect your world', use: '/co inspect', why: 'See who broke or took something, and undo it. Only for server operators.' },
  { slug: 'axinventoryrestore', title: 'AxInventoryRestore', group: 'Protect your world', use: '/axir', why: 'Saves what you carry every few minutes and gives it back. Only for server operators.' },
  { slug: 'no-creeper-grief', first: true, title: 'No Creeper Grief', group: 'Protect your world', use: 'By itself', why: 'Creepers still hurt you, but no longer blow holes in your house.' },
  { slug: 'auraskills', first: true, title: 'AuraSkills', group: 'Things to do', use: '/skills', why: 'Get better at mining, farming, fishing and fighting the more you do it.' },
  { slug: 'mob-heads', first: true, title: 'Jodek\'s Mob Heads', group: 'Things to do', use: 'By itself', why: 'Every creature can drop its head, so you can collect more than 500 of them.' },
  { slug: 'imageframe', title: 'ImageFrame', group: 'Things to do', use: '/imageframe create', why: 'Hang your own pictures and GIFs on the wall. Only for server operators.' },
  { slug: 'simple-voice-chat', title: 'Simple Voice Chat', group: 'Play together', use: 'By itself', why: 'Talk in the game and hear each other from nearby. To talk, each of you needs the mod too.' },
  { slug: 'manhunt-plus', title: 'Manhunt', group: 'Play together', use: '/manhunt start', why: 'One of you tries to finish the game while the other hunts. An operator starts it.' },
];

const known = new Map();

/** Add the picture, downloads and supported versions Modrinth has for each pick. Offline the picks still show. */
async function withDetails(picks) {
  const unknown = picks.filter((p) => !known.has(p.slug)).map((p) => p.slug);
  if (unknown.length) {
    const found = await modrinth.getProjects(unknown).catch(() => []);
    for (const p of found) known.set(p.slug, p);
  }
  return picks.map((p) => {
    const info = known.get(p.slug) || {};
    return { ...p, id: info.id || p.slug, iconUrl: info.iconUrl || null, downloads: info.downloads || 0, gameVersions: info.gameVersions || [], loaders: info.loaders || [], description: p.why };
  });
}

module.exports = { MODPACKS, SERVER_MODS, PLUGINS, withDetails };
