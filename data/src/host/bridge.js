// The list of everything the screens may call (`window.api`), read from the
// Windows app's own preload script, so both always offer exactly the same.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/** { calls: { name: channel }, events: { name: channel } } */
function readBridge(file = path.join(__dirname, '..', 'main', 'preload.js')) {
  const calls = {};
  const events = {};
  let asked = null;
  const electron = {
    contextBridge: {
      exposeInMainWorld(world, api) {
        if (world !== 'api') return;
        for (const [name, fn] of Object.entries(api)) {
          asked = null;
          fn(() => {});
          if (!asked) throw new Error(`preload.js: ${name} does nothing`);
          // Connecting on to yet another computer is for the Windows app only.
          if (asked.channel.startsWith('remote:')) continue;
          (asked.event ? events : calls)[name] = asked.channel;
        }
      },
    },
    ipcRenderer: {
      invoke: (channel) => { asked = { channel }; },
      on: (channel) => { asked = { channel, event: true }; },
      removeListener() {},
    },
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { require: (name) => (name === 'electron' ? electron : {}) }, { filename: file });
  return { calls, events };
}

module.exports = { readBridge };
