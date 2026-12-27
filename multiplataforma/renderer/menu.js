// Barra simple: a la vista solo lo de todos los días (Escuchar, Mi voz, Lo que sé). Lo demás está en «⋯»,
// y si algo de ahí queda encendido se ve como una etiqueta para apagarlo de un toque.
window.addEventListener('DOMContentLoaded', () => {
  const menu = $('moreMenu'), btn = $('moreBtn');
  const show = on => { menu.classList.toggle('hidden', !on); btn.setAttribute('aria-expanded', String(on)); };
  btn.onclick = e => { e.stopPropagation(); show(menu.classList.contains('hidden')); };
  menu.addEventListener('click', e => { if (e.target.closest('button')) show(false); });
  document.addEventListener('click', e => { if (!menu.contains(e.target)) show(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') show(false); });
  $('copilotClose').onclick = () => { copilotRequest++; $('copilotBox').classList.add('hidden'); };

  const modes = ['suggestBtn', 'screenBtn', 'meetingBtn', 'sayBtn'];
  const chips = () => {
    $('modeChips').textContent = '';
    for (const id of modes) {
      const b = $(id);
      if (!b.classList.contains('on') && !b.classList.contains('rec')) continue;
      const c = document.createElement('button');
      c.type = 'button'; c.className = 'chip'; c.textContent = b.textContent; c.title = 'Toca para cambiarlo';
      c.onclick = () => b.click();
      $('modeChips').append(c);
    }
  };
  const watch = new MutationObserver(chips);
  modes.forEach(id => watch.observe($(id), { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true }));
  chips();
});
