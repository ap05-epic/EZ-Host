const $ = (id) => document.getElementById(id);

async function signIn(body) {
  const res = await fetch('/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-EZ-Host': '1' }, body: JSON.stringify(body) });
  const answer = await res.json().catch(() => ({}));
  if (!answer.ok) throw new Error(answer.error || 'The server did not answer. Try again.');
  location.replace('/');
}

fetch('/api/hello').then((r) => r.json()).then(({ name }) => { $('where').textContent = name; }).catch(() => {});

$('form').onsubmit = async (event) => {
  event.preventDefault();
  $('error').textContent = '';
  try {
    await signIn({ password: $('password').value, username: $('username').value, authenticator: $('authenticator').value });
  } catch (err) {
    $('error').textContent = err.message;
    $('password').select();
  }
};

// A link from the Windows app or from "ez-host link" carries a code that works
// once. It is after the #, so it never lands in a log.
function useCode() {
  const code = location.hash.slice(1);
  if (!code) return false;
  history.replaceState(null, '', '/enter');
  $('form').hidden = true;
  $('busy').hidden = false;
  signIn({ code }).catch((err) => {
    $('form').hidden = false;
    $('busy').hidden = true;
    $('error').textContent = err.message;
  });
  return true;
}

window.addEventListener('hashchange', useCode);
if (!useCode()) $('password').focus();
