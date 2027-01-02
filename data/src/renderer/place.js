// Where the game servers run: on this PC (the Windows app), or on another
// computer whose page this is (the Linux host). Texts use these words, so they
// are right in both.
const REMOTE = document.documentElement.dataset.host === 'on';
const PLACE = REMOTE ? window.EZHOST.name : 'this PC';
const PLACE_START = REMOTE ? PLACE : 'This PC';
