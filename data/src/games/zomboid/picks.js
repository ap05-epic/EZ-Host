// Steam Workshop mods and collections worth a first look, for the game's current
// version and two people. Each mod was downloaded and read by a real server.
const workshop = require('./workshop');

// "first" is the set for a first time together. "needs" are other Workshop items
// (number/mod) it does not work without.
const MODS = [
  { workshopId: '2544353492', modId: 'P4HasBeenRead', first: true, title: 'Has Been Read', group: 'Comfort', why: 'Marks books, tapes and magazines you have not read yet, so you only carry home what helps.' },
  { workshopId: '2847184718', modId: 'ProximityInventory', first: true, title: 'Proximity Inventory', group: 'Comfort', why: 'Shows everything in nearby boxes and bodies in one list, so looting goes much faster.' },
  { workshopId: '2503622437', modId: 'SkillRecoveryJournal', first: true, title: 'Skill Recovery Journal', group: 'Comfort', needs: ['2896041179/errorMagnifier', '3077900375/ChuckleberryFinnAlertSystem'], why: 'Write your skills in a journal, so dying does not mean starting from zero.' },
  { workshopId: '2313387159', modId: 'BetterSortCC', first: true, title: 'Better Sorting', group: 'Comfort', why: 'Gives items clear categories, so bags and shelves are easier to sort.' },
  { workshopId: '2815560151', modId: 'BLTAnnotations', first: true, title: 'Share Annotations', group: 'Comfort', why: 'Copy your map notes onto paper and hand them to your friend.' },
  { workshopId: '3523472206', modId: 'drivestraight', first: true, title: 'No More Wiggly Vehicle', group: 'Cars', why: 'Keeps your car going straight on long roads, so you do not have to keep correcting it.' },
  { workshopId: '3451167732', modId: 'ModernStatus', title: 'Modern Status', group: 'Comfort', needs: ['3508537032/NeatUI_Framework'], why: 'Shows hunger, thirst, tiredness and more as small bars you can place anywhere.' },
];

const COLLECTIONS = [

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
