// Bases for the Raidable Bases plugin. The plugin brings none, so without these
// it has nothing to put on the map. Each base is drawn as a small floor plan
// and turned into the file format of the Copy Paste plugin.
//
// Plans are seen from above, the front door is at the bottom. Cells with the
// same letter are one room; walls go between different letters. A dot is empty.
// Doors, windows and things are given as [column, row from the bottom, side].

const CORE = 'assets/prefabs/building core';
const PARTS = {
  foundation: `${CORE}/foundation/foundation.prefab`,
  steps: `${CORE}/foundation.steps/foundation.steps.prefab`,
  wall: `${CORE}/wall/wall.prefab`,
  low: `${CORE}/wall.low/wall.low.prefab`,
  doorway: `${CORE}/wall.doorway/wall.doorway.prefab`,
  window: `${CORE}/wall.window/wall.window.prefab`,
  floor: `${CORE}/floor/floor.prefab`,
  frame: `${CORE}/floor.frame/floor.frame.prefab`,
  hatch: 'assets/prefabs/building/floor.ladder.hatch/floor.ladder.hatch.prefab',
  bars: 'assets/prefabs/building/wall.window.bars/wall.window.bars.metal.prefab',
  wood: 'assets/prefabs/building/door.hinged/door.hinged.wood.prefab',
  metal: 'assets/prefabs/building/door.hinged/door.hinged.metal.prefab',
  armored: 'assets/prefabs/building/door.hinged/door.hinged.toptier.prefab',
};
const THINGS = {
  cupboard: ['assets/prefabs/deployable/tool cupboard/cupboard.tool.deployed.prefab', 0.9],
  box: ['assets/prefabs/deployable/large wood storage/box.wooden.large.prefab', 0.83],
  furnace: ['assets/prefabs/deployable/furnace/furnace.prefab', 0.85],
  bag: ['assets/prefabs/deployable/sleeping bag/sleepingbag_leather_deployed.prefab', 0.3],
  workbench: ['assets/prefabs/deployable/tier 1 workbench/workbench1.deployed.prefab', 0.85],
  lantern: ['assets/prefabs/deployable/lantern/lantern.deployed.prefab', 1.1],
  guntrap: ['assets/prefabs/deployable/single shot trap/guntrap.deployed.prefab', 0.75],
  turret: ['assets/prefabs/npc/autoturret/autoturret_deployed.prefab', 0],
};
// Where a side is, and how far a wall turns to face that way.
const SIDES = { E: [1, 0, 0], N: [0, 1, 270], W: [-1, 0, 180], S: [0, -1, 90] };
// How far a thing turns to look into the room when it stands against that side.
const FACING = { N: 180, S: 0, E: 270, W: 90 };
const GRADES = { wood: 1, stone: 2, metal: 3, armored: 4 };
const CELL = 3;
const FLOOR = 3;
// Foundations and floors are a little higher than the point they are placed by.
const SURFACE = 0.1;

const BASES = [
  {
    file: 'ezhost-cabin', size: 'small', outside: 'stone', inside: 'wood', door: 'wood',
    floors: [{
      rooms: ['AB', 'CB'],
      doors: [[0, 0, 'S'], [0, 0, 'N'], [1, 0, 'W']],
      windows: [[1, 1, 'E'], [0, 1, 'W']],
      things: [['cupboard', 0, 1, 'N'], ['box', 1, 1, 'N'], ['box', 1, 0, 'S', 0.4], ['furnace', 1, 0, 'E', 0, 0.75], ['lantern', 1, 1, 'E', 0, -0.9]],
    }],
  },
  {
    file: 'ezhost-lodge', size: 'small', outside: 'stone', inside: 'wood', door: 'metal',
    floors: [{
      rooms: ['AAB', 'CDD'],
      doors: [[0, 0, 'S'], [0, 0, 'E'], [2, 0, 'N'], [1, 0, 'N']],
      windows: [[0, 1, 'W'], [2, 0, 'E']],
      things: [['box', 0, 1, 'N'], ['furnace', 1, 1, 'N'], ['cupboard', 2, 1, 'N'], ['box', 2, 0, 'S'], ['bag', 1, 0, 'S'], ['lantern', 0, 1, 'W', 0, -0.9]],
    }],
  },
  {
    file: 'ezhost-workshop', size: 'medium', outside: 'stone', inside: 'stone', door: 'metal', parapet: true,
    floors: [{
      rooms: ['AAB', 'CDB', 'EDF'],
      doors: [[1, 0, 'S'], [1, 1, 'W'], [0, 2, 'S'], [2, 1, 'W'], [2, 0, 'N'], [0, 0, 'N']],
      windows: [[0, 2, 'N'], [2, 1, 'E']],
      things: [['box', 0, 2, 'W', 0, 0.4], ['workbench', 1, 2, 'N'], ['box', 2, 0, 'S'], ['furnace', 0, 0, 'S'], ['guntrap', 1, 1, 'N'], ['lantern', 1, 0, 'E', 0, 0.9]],
    }, {
      rooms: ['GGH', 'IGH', 'IJJ'],
      doors: [[1, 1, 'W'], [2, 1, 'W'], [1, 0, 'N']],
      windows: [[1, 2, 'N'], [2, 2, 'E'], [0, 0, 'W']],
      hatches: [[2, 2]],
      things: [['cupboard', 2, 0, 'E'], ['box', 1, 0, 'S'], ['box', 0, 0, 'S'], ['box', 0, 1, 'N', -0.4], ['bag', 0, 2, 'W']],
    }],
    roof: [['turret', 1, 1, 'S']],
  },
  {
    file: 'ezhost-bunker', size: 'medium', outside: 'metal', inside: 'stone', door: 'metal',
    floors: [{
      rooms: ['AABB', 'CDDB', 'CEFF'],
      doors: [[1, 0, 'S'], [1, 0, 'N'], [1, 1, 'W'], [0, 1, 'N'], [2, 1, 'E'], [3, 1, 'S']],
      windows: [],
      things: [['cupboard', 0, 2, 'W'], ['box', 1, 2, 'N'], ['box', 0, 0, 'S'], ['box', 2, 2, 'N'], ['workbench', 3, 2, 'E'], ['box', 3, 0, 'S'], ['furnace', 2, 0, 'W'], ['guntrap', 2, 1, 'N'], ['lantern', 1, 1, 'N', 0.9]],
    }],
    roof: [['turret', 2, 1, 'S']],
  },
  {
    file: 'ezhost-tower', size: 'large', outside: 'metal', inside: 'stone', door: 'metal', parapet: true,
    floors: [{
      rooms: ['ABB', 'ACB', 'DCE'],
      doors: [[1, 0, 'S'], [1, 1, 'W'], [1, 1, 'E'], [0, 0, 'N'], [2, 0, 'N']],
      windows: [],
      things: [['box', 0, 0, 'S'], ['furnace', 2, 0, 'S'], ['box', 2, 2, 'N'], ['guntrap', 1, 1, 'N'], ['lantern', 1, 0, 'E', 0, 0.9]],
    }, {
      rooms: ['FFG', 'HHG', 'IIG'],
      doors: [[0, 2, 'S'], [1, 1, 'E'], [1, 0, 'N']],
      windows: [[0, 1, 'W'], [2, 1, 'E']],
      hatches: [[0, 2]],
      things: [['workbench', 1, 2, 'N'], ['box', 2, 0, 'S'], ['box', 2, 2, 'N'], ['box', 0, 0, 'S'], ['guntrap', 2, 1, 'E']],
    }, {
      rooms: ['JKK', 'JLK', 'JLL'],
      doors: [[0, 1, 'E'], [1, 1, 'N']],
      windows: [[0, 1, 'W']],
      hatches: [[1, 0]],
      things: [['cupboard', 2, 2, 'E'], ['box', 1, 2, 'N'], ['box', 2, 1, 'S'], ['box', 0, 2, 'N'], ['box', 0, 0, 'S'], ['lantern', 2, 0, 'E']],
    }],
    roof: [['turret', 0, 2, 'N'], ['turret', 2, 0, 'S']],
  },
  {
    file: 'ezhost-fort', size: 'large', outside: 'metal', inside: 'metal', door: 'armored', parapet: true,
    floors: [{
      rooms: ['AAAB', 'CDDB', 'CDDB', 'EEFF'],
      doors: [[1, 0, 'S'], [0, 1, 'S'], [0, 3, 'S'], [2, 0, 'W'], [3, 1, 'S'], [3, 2, 'W']],
      windows: [[0, 2, 'W'], [3, 2, 'E']],
      things: [['box', 0, 3, 'W', 0, 0.4], ['furnace', 1, 3, 'N'], ['box', 3, 3, 'N'], ['cupboard', 1, 1, 'S'], ['box', 1, 2, 'N'], ['box', 2, 1, 'S'], ['guntrap', 0, 2, 'W'], ['guntrap', 3, 0, 'E'], ['lantern', 0, 0, 'W']],
    }, {
      rooms: ['GGGH', 'IJJH', 'IJJH', 'IKKK'],
      doors: [[0, 2, 'N'], [3, 2, 'N'], [3, 0, 'N'], [0, 0, 'E'], [2, 1, 'S']],
      windows: [[0, 3, 'N'], [3, 1, 'E'], [1, 0, 'S']],
      hatches: [[2, 3]],
      things: [['workbench', 0, 3, 'W', 0, 0.4], ['box', 3, 3, 'E'], ['box', 1, 2, 'N'], ['box', 2, 2, 'N'], ['box', 1, 1, 'W'], ['bag', 0, 0, 'W'], ['box', 3, 0, 'E', 0, -0.4], ['guntrap', 3, 1, 'E'], ['lantern', 1, 3, 'N']],
    }],
    roof: [['turret', 0, 3, 'N'], ['turret', 3, 0, 'S']],
  },
];

const turn = (degrees) => (degrees * Math.PI) / 180;
const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };

/** Everything in a base: [{ part, prefab, x, y, z, turn, grade? }], in metres from its middle. */
function layOut(plan) {
  const out = [];
  const depth = plan.floors[0].rooms.length;
  const width = plan.floors[0].rooms[0].length;
  const at = (floor, x, z) => {
    const row = floor.rooms[depth - 1 - z];
    const cell = row && row[x];
    return !cell || cell === '.' ? null : cell;
  };
  const put = (part, prefab, x, y, z, degrees = 0, grade) => out.push({ part, prefab, x: x * CELL - ((width - 1) * CELL) / 2, y, z: z * CELL - ((depth - 1) * CELL) / 2, turn: degrees, grade: grade && GRADES[grade] });
  const has = (list, x, z, side) => (list || []).some(([a, b, s]) => (a === x && b === z && s === side) || (a + SIDES[s][0] === x && b + SIDES[s][1] === z && OPPOSITE[s] === side));
  const thing = (floor, y) => ([name, x, z, side, alongX = 0, alongZ = 0]) => {
    const [prefab, away] = THINGS[name];
    const [dx, dz] = SIDES[side];
    put(name, prefab, x + (dx * away + alongX) / CELL, y + SURFACE, z + (dz * away + alongZ) / CELL, name === 'turret' ? FACING[OPPOSITE[side]] : FACING[side]);
  };

  plan.floors.forEach((floor, level) => {
    const y = level * FLOOR;
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const room = at(floor, x, z);
        if (!room) continue;
        const hatch = (floor.hatches || []).some(([a, b]) => a === x && b === z);
        if (level === 0) put('foundation', PARTS.foundation, x, 0, z, 0, plan.outside);
        else if (!hatch) put('floor', PARTS.floor, x, y, z, 0, plan.inside);
        else {
          put('frame', PARTS.frame, x, y, z, 0, plan.inside);
          put('hatch', PARTS.hatch, x, y, z);
        }
        for (const [side, [dx, dz, degrees]] of Object.entries(SIDES)) {
          const next = at(floor, x + dx, z + dz);
          // Each wall once: from the east and north side inside, from every side outside.
          if (next === room || (next && side !== 'E' && side !== 'N')) continue;
          const grade = next ? plan.inside : plan.outside;
          const [wx, wz] = [x + dx / 2, z + dz / 2];
          if (has(floor.doors, x, z, side)) {
            put('doorway', PARTS.doorway, wx, y, wz, degrees, grade);
            put('door', PARTS[plan.door], wx, y, wz, degrees);
            // Steps climb towards the door from 3 m outside and half a storey down.
            if (!next && level === 0) put('steps', PARTS.steps, wx + dx, -1.4, wz + dz, (degrees + 180) % 360, plan.outside);
          } else if (!next && has(floor.windows, x, z, side)) {
            put('window', PARTS.window, wx, y, wz, degrees, grade);
            put('bars', PARTS.bars, wx, y + 1, wz, degrees);
          } else put('wall', PARTS.wall, wx, y, wz, degrees, grade);
        }
      }
    }
    (floor.things || []).forEach(thing(floor, y));
  });

  const top = plan.floors[plan.floors.length - 1];
  const y = plan.floors.length * FLOOR;
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      if (!at(top, x, z)) continue;
      put('roof', PARTS.floor, x, y, z, 0, plan.outside);
      if (plan.parapet) for (const [dx, dz, degrees] of Object.values(SIDES)) if (!at(top, x + dx, z + dz)) put('low', PARTS.low, x + dx / 2, y, z + dz / 2, degrees, plan.outside);
    }
  }
  (plan.roof || []).forEach(thing(top, y));
  return out;
}

const text = (n) => String(Math.round(n * 10000) / 10000);

/** A base as a Copy Paste file. */
function toCopyPaste(plan) {
  const entities = layOut(plan).map((e) => ({
    prefabname: e.prefab,
    skinid: 0,
    flags: {},
    pos: { x: text(e.x), y: text(e.y), z: text(e.z) },
    rot: { x: '0', y: text(turn(e.turn)), z: '0' },
    ownerid: 0,
    ...(e.grade ? { grade: e.grade } : {}),
    ...(['box', 'cupboard', 'furnace', 'workbench', 'guntrap', 'turret'].includes(e.part) ? { items: [] } : {}),
  }));
  return {
    default: { position: { x: '0', y: '0', z: '0' }, rotationy: '0', rotationdiff: '0' },
    entities,
    protocol: { items: 2, version: { Major: 4, Minor: 3, Patch: 3 } },
  };
}

module.exports = { BASES, layOut, toCopyPaste };
