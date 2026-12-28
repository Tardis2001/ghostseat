// Turning the camera on: the person sees themselves first, picks which camera, and only then confirms.
import { CAMERA_QUALITIES, listCameras, openCamera } from '../camera.mjs';
import { log } from '../log.mjs';
import { dialog, h, store } from './dom.mjs';
import { icon } from './icons.mjs';
import { tr } from '../i18n.mjs';

/** What the camera field shows when there is nothing to pick. */
const EMPTY = { NotAllowedError: tr`Câmera bloqueada`, NotFoundError: tr`Nenhuma câmera` };

const REASONS = {
  NotAllowedError: tr`Acesso à câmera bloqueado. Permita o acesso e tente novamente.`,
  NotFoundError: tr`Nenhuma câmera encontrada.`,
  NotReadableError: tr`A câmera está em uso por outro aplicativo.`,
  OverconstrainedError: tr`Câmera indisponível. Selecione outra.`,
};

/** Resolves with { stream, quality } or null. Without confirming, the camera is turned off at once. `on`: it is a swap. */
export function askCamera({ on = false } = {}) {
  return new Promise((resolve) => {
    const last = store.get('camera') ?? {};
    let stream = null;
    let answer = null;
    let closed = false;
    let turn = 0;
    const video = h('video', { autoplay: true, playsInline: true, muted: true });
    const note = h('p', { role: 'status' }, tr`Carregando câmera…`);
    const frame = h('div.mirror', {}, video, note);
    const which = h('select', { 'aria-label': tr`Câmera`, onchange: () => open() });
    /** Both fields are there from the start: the dialog does not change size when the list arrives. */
    const only = (text) => {
      which.replaceChildren(h('option', { value: '' }, text));
      which.disabled = true;
    };
    only(tr`Carregando…`);
    const quality = h('select', { 'aria-label': tr`Qualidade`, onchange: () => open() }, h('option', { value: '480p' }, '480p 30 FPS'), h('option', { value: '720p' }, '720p 30 FPS'));
    quality.value = CAMERA_QUALITIES[last.quality] ? last.quality : '480p';
    const go = h('button.btn.primary', { type: 'button', disabled: true, onclick: () => {
      answer = { stream, quality: quality.value };
      store.set('camera', { id: which.value, quality: quality.value });
      box.close();
    } }, icon('video', 18), on ? tr`Aplicar` : tr`Ligar câmera`);

    const release = () => stream?.getTracks().forEach((t) => t.stop());
    async function open() {
      const mine = ++turn;
      go.disabled = true;
      release();
      stream = null;
      note.textContent = tr`Carregando câmera…`;
      note.hidden = false;
      try {
        const s = await openCamera(which.value || last.id, quality.value).catch((e) => {
          // The last camera used may not be here anymore.
          if (e.name === 'OverconstrainedError' && !which.value) return openCamera('', quality.value);
          throw e;
        });
        if (closed || mine !== turn) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.srcObject = s;
        note.hidden = true;
        go.disabled = false;
        // The names of the cameras only show after the permission.
        const list = await listCameras();
        const current = s.getVideoTracks()[0].getSettings().deviceId;
        if (closed || mine !== turn) return;
        which.replaceChildren(...list.map((c) => h('option', { value: c.id }, c.name)));
        which.value = current;
        which.disabled = false;
      } catch (e) {
        log('camera', `did not open: ${e.name}`);
        if (mine !== turn) return;
        note.textContent = REASONS[e.name] ?? tr`Não foi possível abrir a câmera.`;
        // With the list already in hand, another camera can be picked.
        if (which.disabled) await fallback(e.name);
      }
    }

    /** The camera did not open the first time: show the ones that exist, or why there are none. */
    async function fallback(reason) {
      const list = EMPTY[reason] ? [] : (await listCameras().catch(() => [])).filter((c) => c.id);
      if (closed) return;
      if (!list.length) return only(EMPTY[reason] ?? tr`Indisponível`);
      which.replaceChildren(h('option', { value: '' }, tr`Selecione uma câmera`), ...list.map((c) => h('option', { value: c.id }, c.name)));
      which.disabled = false;
    }

    const box = dialog(
      h('h2', {}, on ? tr`Trocar câmera` : tr`Ligar câmera`),
      frame,
      h('p.sub', {}, `${on ? tr`A câmera atual continua ligada até você aplicar.` : tr`Só você vê esta prévia.`} ${tr`O microfone não é usado.`}`),
      h('div.two', {}, which, quality),
      h('div.actions', {}, h('button.btn', { type: 'button', onclick: () => box.close() }, tr`Cancelar`), go),
    );
    box.addEventListener('close', () => {
      closed = true;
      if (!answer) release();
      resolve(answer);
    });
    open();
  });
}
