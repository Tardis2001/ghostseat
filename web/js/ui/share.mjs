// Escolher o que transmitir. A lista de janelas quem mostra é o próprio sistema.
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';

const option = (group, value, checked, ...content) => h('label.opcao', {}, h('input', { type: 'radio', name: group, value, checked }), ...content);

/** Resolve com a escolha, ou null se a pessoa desistiu. */
export function askShare({ capture }) {
  return new Promise((resolve) => {
    let answer = null;
    const last = store.get('transmitir') ?? {};
    const finish = (v) => {
      answer = v;
      box.close();
    };
    const box = capture ? choose(last, finish) : testOnly(finish);
    box.classList.add('larga');
    box.addEventListener('close', () => resolve(answer));
  });
}

function testOnly(finish) {
  return dialog(
    h('h2', {}, 'Transmitir a tela ainda não funciona neste sistema'),
    h('p.sub', {}, 'A captura no Windows chega na próxima etapa. Por enquanto, dá para mandar o vídeo de teste.'),
    h('div.acoes', {}, h('button.botao', { type: 'button', onclick: () => finish(null) }, 'Cancelar'), h('button.botao.principal', { type: 'button', onclick: () => finish({ source: 'test' }) }, 'Mandar o vídeo de teste')),
  );
}

function choose(last, finish) {
  const source = last.source === 'screen' ? 'screen' : 'window';
  const picked = ['720p60', '1080p60', '720p30'].includes(last.quality) ? last.quality : '720p60';
  const sound = h('input', { type: 'checkbox', checked: last.audio !== false });
  const tip = h('div.dica', {}, icon('triangle-alert', 16), h('span', {}, 'O som do aplicativo do Discord nunca vai junto. Mas, se ele estiver aberto numa aba do navegador, feche a aba: não dá para separar o som dela.'));
  const form = h('form', { style: { display: 'contents' } },
    h('h2', {}, 'O que você quer transmitir?'),
    h('div.opcoes', { role: 'radiogroup', 'aria-label': 'O que transmitir' },
      option('source', 'window', source === 'window', icon('app-window', 28), h('strong', {}, 'Janela'), h('span.sub', {}, 'Um jogo ou programa, só com o som dele.')),
      option('source', 'screen', source === 'screen', icon('monitor', 28), h('strong', {}, 'Tela inteira'), h('span.sub', {}, 'Tudo o que aparece, com o som do PC, menos o Discord.'))),
    h('div.opcoes.tres', { role: 'radiogroup', 'aria-label': 'Qualidade' },
      option('quality', '720p60', picked === '720p60', h('strong', {}, '720p'), h('span.sub', {}, '60 quadros. O ideal para a maioria.')),
      option('quality', '1080p60', picked === '1080p60', h('strong', {}, '1080p'), h('span.sub', {}, '60 quadros. Pede o dobro de internet.')),
      option('quality', '720p30', picked === '720p30', h('strong', {}, 'Leve'), h('span.sub', {}, '720p a 30 quadros. Para PC ou internet fracos.'))),
    h('label.chave', {}, 'Transmitir o som', sound),
    tip,
    h('div.acoes', {}, h('button.botao', { type: 'button', onclick: () => finish(null) }, 'Cancelar'), h('button.botao.principal', { type: 'submit' }, icon('monitor-up', 18), 'Transmitir')),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const choice = { source: data.get('source'), quality: data.get('quality'), audio: sound.checked };
    store.set('transmitir', choice);
    finish(choice);
  });
  return dialog(form);
}
