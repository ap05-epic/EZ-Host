// What would make this server run better, in plain words.

const GAME_NEEDS_MB = 10 * 1024; // what Rust itself uses on the PC of someone who plays
const CALM_FPS = 60;
const NORMAL_FPS = 240; // what Rust does by itself
const QUIET_FPS = 15; // nobody online; measured on an empty 1500 island: 24 % of a core at 60, 10 % at 15, no less below that
const gb = (mb) => `${(mb / 1024).toFixed(mb < 10240 ? 1 : 0)} GB`;

/**
 * The checks behind "Make it run smoothly".
 * Each is { id, state: 'good' | 'better' | 'bad', title, text, action? } where action is what the app offers to do.
 */
function rustAdvice({ totalMb, freeMb = null, running = false, serverMb, worldSize, players, fpsLimit, fps = null, entities = null, uptimeSeconds = 0, freeDiskGb = null, dailyRestart = false }) {
  const checks = [];
  const add = (id, state, title, text, action = null) => checks.push({ id, state, title, text, ...(action ? { action } : {}) });

  const canShrink = worldSize > 2000;
  const spare = totalMb - serverMb;
  if (freeMb !== null) {
    const enough = running ? freeMb >= 1024 : freeMb >= serverMb + 512;
    if (!enough) add('memory', 'bad', running ? 'Memory is nearly used up' : 'Not enough free memory for this map', `The server needs about ${gb(serverMb)}, and ${gb(freeMb)} is free right now. Stop another server${canShrink ? ', or start a smaller map' : ''}.`, canShrink ? 'map' : null);
    else add('memory', 'good', 'Enough memory', `The server uses about ${gb(serverMb)}, and ${gb(freeMb)} is ${running ? 'still ' : ''}free right now.`);
  } else if (spare < 3 * 1024) add('memory', 'bad', 'Not enough memory for this map', `The server needs about ${gb(serverMb)} and this PC has ${gb(totalMb)}. ${canShrink ? 'Start a smaller map.' : 'Close everything else, or host on a PC with more memory.'}`, canShrink ? 'map' : null);
  else if (spare < GAME_NEEDS_MB + 2048) add('memory', 'better', 'Memory is tight if you also play on this PC', `The server uses about ${gb(serverMb)} of your ${gb(totalMb)}, and the game itself wants about ${gb(GAME_NEEDS_MB)}. Close other programs while you play${canShrink ? ', or start a smaller map' : ''}.`, canShrink ? 'map' : null);
  else add('memory', 'good', 'Enough memory', `The server uses about ${gb(serverMb)} of your ${gb(totalMb)}. That leaves enough to play on this PC too.`);

  if (worldSize > 3500 && players <= 10) add('map', 'better', 'The map is big for a small group', `Size ${worldSize} is made for dozens of players. With up to ${players}, 2000 to 3000 loads faster, uses less memory and you meet more often.`, 'map');
  else add('map', 'good', 'The map size fits', `Size ${worldSize} for up to ${players} ${players === 1 ? 'player' : 'players'}.`);

  if (fpsLimit > CALM_FPS || fpsLimit <= 0) add('fps', 'better', 'The server works harder than it needs to', `It may run up to ${fpsLimit > 0 ? fpsLimit : 'any number of'} times a second. ${CALM_FPS} feels the same for a few friends and leaves more of your processor for everything else.`, 'fps');
  else add('fps', 'good', 'Calm on your processor', `The server is limited to ${fpsLimit} rounds a second.`);

  if (fps !== null) {
    if (fps < 20) add('speed', 'bad', 'The server is struggling right now', `It manages ${fps} rounds a second. Below 20, doors and shots lag. Close other programs, or restart the server.`);
    else add('speed', 'good', 'Running smoothly right now', `${fps} rounds a second. Anything above 20 feels normal.`);
  }
  if (entities !== null && entities > 150000) add('world', 'better', 'The world is getting full', `There are ${entities.toLocaleString('en')} things in it, mostly building parts. A new map starts fresh.`, 'map');

  if (!dailyRestart) {
    add('restart', uptimeSeconds > 36 * 3600 ? 'bad' : 'better', uptimeSeconds > 36 * 3600 ? `Running for ${Math.round(uptimeSeconds / 3600)} hours without a break` : 'Restart once a day', 'Rust slowly uses more memory the longer it runs. A restart takes a few minutes, keeps everything, warns players first and installs updates.', 'restart');
  } else add('restart', 'good', 'Restarts by itself', 'A scheduled task restarts the server regularly.');

  if (freeDiskGb !== null && freeDiskGb < 10) add('disk', freeDiskGb < 4 ? 'bad' : 'better', 'The drive is almost full', `${freeDiskGb.toFixed(1)} GB left. Rust needs room for updates, saves and backups.`);
  return checks;
}

module.exports = { rustAdvice, CALM_FPS, NORMAL_FPS, QUIET_FPS };
