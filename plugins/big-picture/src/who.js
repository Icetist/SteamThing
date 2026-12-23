// Who's playing: the Steam accounts that have signed in on this PC.
const whoPage = (atStart) => {
  const page = {}, others = account.others, walk = walker();
  const faces = others.map((u) => h('.face.f', { press: () => pick(u) }, h('.faceart', null, u.avatar ? art([u.avatar]) : mat(0xe853), h('.ring')), h('b', { textContent: u.name }), h('small', { textContent: u.mine ? 'Signed in' : `Last here ${agoIn(u.at)}` })));
  const add = h('.face.f', { press: () => ask(0xe77b, 'Use another account?', 'Steam closes and opens on its sign-in page.', 'Restart Steam', () => SteamClient.User.RestartToUserChooser()) }, h('.faceart.plus', null, mat(0xe145), h('.ring')), h('b', { textContent: 'Another account' }), h('small', { textContent: 'Sign in' }));
  const pick = (u) => {
    if (u.mine) { sound('Success'); close(page, 400); return; }
    ask(0xe77b, `Switch to ${u.name}?`, 'Steam restarts and signs in with that account.', 'Switch', () => SteamClient.User.RestartAsUser(u.login));
  };
  page.key = (b, repeat) => { if (b === 'B' && !atStart) back(); else walk.key(b, repeat); };
  withMouse(page, walk);
  page.el = h('.who', null, h('.wallcopy'), h('.whocolumn', null, steamMark(), text('whotitle', "Who's playing?"), h('.faces', null, faces, add)), prompts(atStart ? [] : [prompt('B', 'Back')], [prompt('A', 'Select')], '.overprompts'));
  [...faces, add].forEach((f, i) => rise(f, 120 + i * 60, 20, 420));
  walk.set([[...faces, add]]);
  walk.go(0, Math.max(0, others.findIndex((u) => u.mine)), true);
  return page;
};
