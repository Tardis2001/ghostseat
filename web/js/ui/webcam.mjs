// Ligar a câmera: a pessoa se vê antes, escolhe qual câmera, e só então confirma.
import { CAMERA_QUALITIES, listCameras, openCamera } from '../camera.mjs';
import { log } from '../log.mjs';
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';

/** O que o campo da câmera mostra quando não há o que escolher. */
const EMPTY = { NotAllowedError: 'Câmera bloqueada', NotFoundError: 'Nenhuma câmera' };

const REASONS = {
  NotAllowedError: 'O acesso à câmera está bloqueado. Libere a câmera nas permissões e tente de novo.',
  NotFoundError: 'Nenhuma câmera encontrada neste aparelho.',
  NotReadableError: 'A câmera está em uso por outro programa.',
  OverconstrainedError: 'Essa câmera não está mais disponível. Escolha outra.',
};

/** Resolve com { stream, quality } ou null. Sem confirmação, a câmera é desligada na hora. `on`: é uma troca. */
export function askCamera({ on = false } = {}) {
  return new Promise((resolve) => {
    const last = store.get('camera') ?? {};
    let stream = null;
    let answer = null;
    let closed = false;
    let turn = 0;
    const video = h('video', { autoplay: true, playsInline: true, muted: true });
    const note = h('p', { role: 'status' }, 'Abrindo a câmera…');
    const frame = h('div.espelho', {}, video, note);
    const which = h('select', { 'aria-label': 'Câmera', onchange: () => open() });
    /** Os dois campos aparecem desde o começo: a janela não muda de tamanho quando a lista chega. */
    const only = (text) => {
      which.replaceChildren(h('option', { value: '' }, text));
      which.disabled = true;
    };
    only('Carregando…');
    const quality = h('select', { 'aria-label': 'Qualidade', onchange: () => open() }, h('option', { value: '480p' }, '480p, mais leve'), h('option', { value: '720p' }, '720p, mais nítida'));
    quality.value = CAMERA_QUALITIES[last.quality] ? last.quality : '480p';
    const go = h('button.botao.principal', { type: 'button', disabled: true, onclick: () => {
      answer = { stream, quality: quality.value };
      store.set('camera', { id: which.value, quality: quality.value });
      box.close();
    } }, icon('video', 18), on ? 'Usar esta' : 'Ligar câmera');

    const release = () => stream?.getTracks().forEach((t) => t.stop());
    async function open() {
      const mine = ++turn;
      go.disabled = true;
      release();
      stream = null;
      note.textContent = 'Abrindo a câmera…';
      note.hidden = false;
      try {
        const s = await openCamera(which.value || last.id, quality.value).catch((e) => {
          // A câmera da última vez pode não estar mais aqui.
          if (e.name === 'OverconstrainedError' && !which.value) return openCamera('', quality.value);
          throw e;
        });
        if (closed || mine !== turn) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.srcObject = s;
        note.hidden = true;
        go.disabled = false;
        // Os nomes das câmeras só aparecem depois da permissão.
        const list = await listCameras();
        const current = s.getVideoTracks()[0].getSettings().deviceId;
        if (closed || mine !== turn) return;
        which.replaceChildren(...list.map((c) => h('option', { value: c.id }, c.name)));
        which.value = current;
        which.disabled = false;
      } catch (e) {
        log('câmera', `não abriu: ${e.name}`);
        if (mine !== turn) return;
        note.textContent = REASONS[e.name] ?? 'Não foi possível abrir a câmera.';
        // Com a lista já na mão, dá para escolher outra câmera.
        if (which.disabled) await fallback(e.name);
      }
    }

    /** A câmera não abriu na primeira vez: mostra as que existem, ou por que não há nenhuma. */
    async function fallback(reason) {
      const list = EMPTY[reason] ? [] : (await listCameras().catch(() => [])).filter((c) => c.id);
      if (closed) return;
      if (!list.length) return only(EMPTY[reason] ?? 'Indisponível');
      which.replaceChildren(h('option', { value: '' }, 'Escolha a câmera'), ...list.map((c) => h('option', { value: c.id }, c.name)));
      which.disabled = false;
    }

    const box = dialog(
      h('h2', {}, on ? 'Trocar a câmera?' : 'Ligar a câmera?'),
      frame,
      h('p.sub', {}, `${on ? 'Os outros veem a câmera atual até você confirmar.' : 'Por enquanto só você está vendo.'} O microfone não é usado.`),
      h('div.duas', {}, which, quality),
      h('div.acoes', {}, h('button.botao', { type: 'button', onclick: () => box.close() }, 'Cancelar'), go),
    );
    box.addEventListener('close', () => {
      closed = true;
      if (!answer) release();
      video.srcObject = null;
      resolve(answer);
    });
    open();
  });
}
