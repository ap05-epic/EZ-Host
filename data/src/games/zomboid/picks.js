// Steam Workshop mods and collections worth a first look, for the game's current
// version and two people. Each mod was downloaded and read by a real server.
const workshop = require('./workshop');

// "first" is the set for a first time together. "needs" are other Workshop items
// (number/mod) it does not work without.
const MODS = [
  { workshopId: '2544353492', modId: 'P4HasBeenRead', first: true, title: 'Has Been Read', group: 'Comfort', why: 'Marks books, tapes and magazines you have not read yet, so you only carry home what helps.' },
  { workshopId: '2847184718', modId: 'ProximityInventory', first: true, title: 'Proximity Inventory', group: 'Comfort', why: 'Shows everything in nearby boxes and bodies in one list, so looting goes much faster.' },
  { workshopId: '2503622437', modId: 'SkillRecoveryJournal', first: true, title: 'Skill Recovery Journal', group: 'Comfort', needs: ['3077900375/ChuckleberryFinnAlertSystem', '2896041179/errorMagnifier'], why: 'Write your skills in a journal, so dying does not mean starting from zero.' },
  { workshopId: '2313387159', modId: 'BetterSortCC', first: true, title: 'Better Sorting', group: 'Comfort', why: 'Gives items clear categories, so bags and shelves are easier to sort.' },
  { workshopId: '2815560151', modId: 'BLTAnnotations', first: true, title: 'Share Annotations', group: 'Comfort', why: 'Copy your map notes onto paper and hand them to your friend.' },
  { workshopId: '3576056135', modId: 'BetterGeneratorInfo', first: true, title: 'Better Generator Info', group: 'Comfort', why: 'Shows how many days of fuel your generator has left and how far its power reaches.' },
  { workshopId: '3814073243', modId: 'ZombieVisibilityFix', first: true, title: 'Zombie Visibility Fix', group: 'Comfort', why: 'Shows zombies your character should already be able to see, so fewer bites come from nowhere.' },
  { workshopId: '3523472206', modId: 'drivestraight', first: true, title: 'No More Wiggly Vehicle', group: 'Cars', why: 'Keeps your car going straight on long roads, so you do not have to keep correcting it.' },
  { workshopId: '3041122351', modId: '63Type2Van', first: true, title: '\'63 Volkswagen Type 2 Van', group: 'Cars', needs: ['3171167894/damnlib'], why: 'Adds the classic VW van, with room for both of you and a lot of loot.' },
  { workshopId: '2845952197', modId: 'SimpleReadWhileWalking41', title: 'Read While Walking', group: 'Comfort', why: 'Lets you read skill books while you walk, instead of sitting still.' },
  { workshopId: '2650547917', modId: 'manageContainers', title: 'Manage Containers', group: 'Comfort', why: 'Choose what each box is for, then put your loot away with one click.' },
  { workshopId: '3461263912', modId: 'CleanHotBar', title: 'Clean HotBar', group: 'Comfort', why: 'Shows the condition, ammo and battery of the items on your belt at a glance.' },
  { workshopId: '3451167732', modId: 'ModernStatus', title: 'Modern Status', group: 'Comfort', needs: ['3508537032/NeatUI_Framework'], why: 'Shows hunger, thirst, tiredness and more as small bars you can place anywhere.' },
  { workshopId: '3502080466', modId: 'Neat_Crafting', title: 'Neat Crafting', group: 'Comfort', needs: ['3508537032/NeatUI_Framework'], why: 'A clearer crafting window where you can search for things and queue up several.' },
  { workshopId: '3734639991', modId: 'SeedSeasonIndicator', title: 'Seed Season Indicator', group: 'Comfort', why: 'Marks seeds you can plant this month, so your first garden does not fail.' },
  { workshopId: '3740052292', modId: 'CompanionDogs', title: 'Companion Dogs', group: 'Things to do', why: 'Adopt a stray dog that follows you, warns you about zombies and helps you fight. Each of you turns it on once in the main menu of the game and restarts it.' },
  { workshopId: '3461415167', modId: 'BicycleMod', title: 'Bicycle!', group: 'Things to do', why: 'Adds bicycles, skateboards and scooters, for quiet trips without fuel. Each of you turns it on once in the main menu of the game and restarts it.' },
  { workshopId: '3490188370', modId: 'Project_Cook', title: 'Project Cook', group: 'Things to do', needs: ['3508537032/NeatUI_Framework'], why: 'Makes cooking together easier with one window for ingredients, pans and ovens.' },
  { workshopId: '3596827035', modId: 'ShelterHold_Beehive', title: 'ShelterHold: Beehive', group: 'Things to do', needs: ['3508537032/NeatUI_Framework'], why: 'Find wild bees, build hives and make honey, food and medicine.' },
  { workshopId: '2757712197', modId: 'VehicleRepairOverhaul', title: 'Vehicle Repair Overhaul', group: 'Cars', why: 'Lets you repair many more car parts, so a good car is worth keeping.' },
  { workshopId: '3414634809', modId: 'SPNCC', title: 'Spongie\'s Character Customisation', group: 'Looks', why: 'Adds faces, freckles, scars and more when you make your character.' },
  { workshopId: '3589548354', modId: 'improvedhairmenubuild42', title: 'Improved Hair Menu', group: 'Looks', why: 'Lets you pick hair and beards from pictures instead of a list of names.' },
  { workshopId: '3772052709', modId: 'SpawnSelector', title: 'Spawn Selector', group: 'Map', why: 'Pick your starting spot on the map, so you can both begin in the same place.' },
  { workshopId: '3420478458', modId: 'BetterFlashlightsFixed', title: 'Better Flashlights', group: 'Comfort', why: 'Adds many kinds of flashlights and a miner\'s helmet, so dark houses are easier to search.' },
  { workshopId: '3627539752', modId: 'twistmapimprovements', title: 'Map Improvements', group: 'Map', why: 'Lets you draw on the world map and use more colours and sizes for your marks.' },
];

const COLLECTIONS = [
  { id: '3762901252', title: 'Companion Dogs Collection', why: 'The dog mod with all its extra breeds, plus cats, put together by its author.', note: 'Each of you turns the dog mods on once in the main menu of the game and restarts it, or the dogs look crumpled.' },
  { id: '3698158718', title: 'Neat UI', why: 'Cleaner windows for bags, crafting, building and cooking, all in the same style.', note: 'Does not work together with the mod "What Can I Craft".' },
  { id: '3437646774', title: 'TwisTonFire\'s own list', why: 'The mods a well-known mod maker plays with: a better map, animal traps, resting and more.', note: 'It has its own version of Proximity Inventory, so keep only one of the two on.' },
  { id: '3652192243', title: 'KI5\'s cars', why: 'About 100 detailed cars, trucks and trailers that the author lists as fully working in multiplayer.', note: 'A 2 GB download for each of you, so only if you want a lot of cars.' },
];

let known = null;

/** Add pictures and sizes from Steam. Offline the suggestions still show. */
async function withDetails() {
  if (!known) {
    const [details, children] = await Promise.all([
      workshop.itemDetails([...MODS.map((m) => m.workshopId), ...COLLECTIONS.map((c) => c.id)]),
      COLLECTIONS.length ? workshop.collectionChildren(COLLECTIONS.map((c) => c.id)) : new Map(),
    ]).catch(() => [null, null]);
    if (details) known = { details, children };
  }
  const info = (id) => (known && known.details.get(id)) || {};
  return {
    mods: MODS.map((m) => ({ ...m, slug: m.workshopId, iconUrl: info(m.workshopId).preview || null })),
    // A collection its maker has taken down is left out.
    collections: COLLECTIONS.filter((c) => !known || known.children.has(c.id)).map((c) => ({ ...c, preview: info(c.id).preview || null, items: known ? known.children.get(c.id).length : null })),
  };
}

module.exports = { MODS, COLLECTIONS, withDetails };
