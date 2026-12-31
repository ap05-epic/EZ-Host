// Vehicles, animals and enemies the app can place in the world, with where Rust keeps them.
const BASE = 'assets/content/vehicles/';
const list = [
  ['minicopter', 'Minicopter', 'Air', 'minicopter/minicopter.entity'],
  ['scrap-heli', 'Scrap transport helicopter', 'Air', 'scrap heli carrier/scraptransporthelicopter'],
  ['attack-heli', 'Attack helicopter (to fly)', 'Air', 'attackhelicopter/attackhelicopter.entity'],
  ['car-2', 'Small car', 'Land', 'modularcar/2module_car_spawned.entity'],
  ['car-3', 'Medium car', 'Land', 'modularcar/3module_car_spawned.entity'],
  ['car-4', 'Large car', 'Land', 'modularcar/4module_car_spawned.entity'],
  ['horse', 'Horse', 'Land', 'horse/ridablehorse'],
  ['motorbike', 'Motorbike', 'Land', 'bikes/motorbike'],
  ['sidecar', 'Motorbike with sidecar', 'Land', 'bikes/motorbike_sidecar'],
  ['pedalbike', 'Bicycle', 'Land', 'bikes/pedalbike'],
  ['pedaltrike', 'Tricycle', 'Land', 'bikes/pedaltrike'],
  ['snowmobile', 'Snowmobile', 'Land', 'snowmobiles/snowmobile'],
  ['magnet-crane', 'Magnet crane', 'Land', 'crane_magnet/magnetcrane.entity'],
  ['rowboat', 'Rowboat', 'Water', 'boats/rowboat/rowboat'],
  ['rhib', 'RHIB (fast boat)', 'Water', 'boats/rhib/rhib'],
  ['tugboat', 'Tugboat (you can live on it)', 'Water', 'boats/tugboat/tugboat'],
  ['pt-boat', 'Patrol torpedo boat', 'Water', 'boats/ptboat/ptboat'],
  ['kayak', 'Kayak', 'Water', 'boats/kayak/kayak'],
  ['sub-solo', 'Submarine for one', 'Water', 'submarine/submarinesolo.entity'],
  ['sub-duo', 'Submarine for two', 'Water', 'submarine/submarineduo.entity'],
  ['catapult', 'Catapult', 'Siege', 'siegeweapons/catapult/catapult.entity'],
  ['ballista', 'Ballista', 'Siege', 'siegeweapons/ballista/ballista.entity'],
  ['ram', 'Battering ram', 'Siege', 'siegeweapons/batteringram/batteringram.entity'],
  ['siege-tower', 'Siege tower', 'Siege', 'siegeweapons/siegetower/siegetower.entity'],
];

const VEHICLES = list.map(([id, name, group, file]) => ({ id, name, group, prefab: `${BASE}${file}.prefab` }));

// Living things come in groups and only on land.
const AGENTS = 'assets/rust.ai/agents/';
const CREATURES = [
  ['chicken', 'Chicken', 'Animals', 'chicken/chicken'],
  ['stag', 'Deer', 'Animals', 'stag/stag'],
  ['boar', 'Boar', 'Animals', 'boar/boar'],
  ['wolf', 'Wolf', 'Animals', 'wolf/wolf2'],
  ['bear', 'Bear', 'Animals', 'bear/bear'],
  ['polar-bear', 'Polar bear', 'Animals', 'bear/polarbear'],
  ['crocodile', 'Crocodile', 'Animals', 'crocodile/crocodile'],
  ['panther', 'Panther', 'Animals', 'panther/panther'],
  ['tiger', 'Tiger', 'Animals', 'tiger/tiger'],
  ['scientist', 'Scientist', 'Enemies', 'npcplayer/humannpc/scientist/scientistnpc_roam'],
  ['scientist-heavy', 'Heavy scientist', 'Enemies', 'npcplayer/humannpc/scientist/scientistnpc_heavy'],
].map(([id, name, group, file]) => ({ id, name, group, prefab: `${AGENTS}${file}.prefab`, alive: true }));

// Others that drive around on their own or belong to a place on the map.
const OTHERS = [
  [/^workcart/, 'Work cart'], [/^locomotive/, 'Locomotive'], [/^trainwagon/, 'Train wagon'], [/^hotairballoon/, 'Hot air balloon'],
  [/^ptboat/, 'Patrol boat'], [/horse/, 'Horse'], [/^\d?module_car/, 'Modular car'], [/^sedan/, 'Old car'],
];
const bare = (name) => name.replace(/\.(entity|deepsea|prefab)$/g, '');
const known = new Map(list.map(([, name, , file]) => [bare(file.split('/').pop()), name.replace(/ \(.*\)$/, '')]));

/** A readable name for what Rust calls "3module_car_spawned.entity". */
function vehicleName(short) {
  const name = bare(String(short || ''));
  if (known.has(name)) return known.get(name);
  const other = OTHERS.find(([re]) => re.test(name));
  if (other) return other[1];
  const words = name.replace(/[._-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Vehicle';
}

module.exports = { VEHICLES, CREATURES, vehicleName };
