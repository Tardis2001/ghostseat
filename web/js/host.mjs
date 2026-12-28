// The part of the panel that only shows inside the server app (host/main.mjs): the address, the port, starting with
// the computer and updates.
import { row, toggle } from './ui/controls.mjs';
import { copyText } from './ui/copylog.mjs';
import { confirm, field, h, toast } from './ui/dom.mjs';
import { icon } from './ui/icons.mjs';
import { spoken, updateControl } from './ui/updates.mjs';
import { tr } from './i18n.mjs';

const host = globalThis.ghostseatHost;

const ERRORS = {
  bad_port: tr`A porta precisa estar entre 1024 e 65535.`,
  bad_address: tr`Endereço inválido. Ele precisa começar com https://.`,
};
const MODES = {
  here: [tr`Desativado`, tr`Só este computador usa o servidor.`],
  temporary: [tr`Endereço temporário`, tr`Funciona sem domínio e sem configurar o roteador. Muda sempre que o servidor abre.`],
  domain: [tr`Domínio próprio`, tr`Para um endereço fixo, com um proxy HTTPS apontando para este computador.`],
};
const TESTED = {
  ok: tr`Endereço acessível pela internet.`,
  other: tr`O endereço respondeu, mas não é este servidor. Confira para onde o proxy aponta.`,
  dns: tr`Domínio não encontrado. Confira o endereço e o DNS.`,
  certificate: tr`O certificado HTTPS deste endereço não é válido.`,
  closed: tr`Sem resposta. Confira o proxy, o firewall e a porta aberta no roteador.`,
};

/** `ask` opens a dialog with fields (admin.mjs). */
export function hostSection(ask) {
  const modes = h('div.options.three', { role: 'radiogroup', 'aria-label': tr`Acesso pela internet` });
  const choices = Object.entries(MODES).map(([id, [name, text]]) => {
    const input = h('input', { type: 'radio', name: 'access', value: id, onchange: () => pick(id) });
    modes.append(h('label.option', {}, input, h('strong', {}, name), h('span.sub', {}, text)));
    return input;
  });
  const address = h('span');
  const copy = h('button.keyword', { type: 'button', title: tr`Copiar endereço`, onclick: () => copyText(host.get().address, tr`Endereço copiado`) }, address, icon('clipboard-list', 16));
  const note = h('p.sub.held', { role: 'status' });
  const test = h('button.btn', { type: 'button', onclick: async () => {
    test.disabled = true;
    note.textContent = tr`Testando…`;
    await host.test();
    test.disabled = false;
    show();
  } }, tr`Testar`);
  const change = h('button.btn', { type: 'button', onclick: () => askDomain() }, tr`Alterar`);
  const place = h('div.address', {}, copy, test, change);

  const port = h('button.btn', { type: 'button', onclick: askPort }, tr`Alterar`);
  const portRow = row(tr`Porta`, ' ', port);
  const auto = toggle({ onchange: () => host.setAutostart(auto.checked) });
  const update = updateControl((text) => version.note(text));
  const version = row(tr`Versão ${spoken(host.get().version)}`, tr`Atualizações automáticas.`, update.button);
  version.el.classList.add('reserved');

  const el = h('section.group-card', {},
    h('header', {}, h('h2', {}, tr`Acesso pela internet`), h('div.actions', {}, h('button.btn.plain', { type: 'button', onclick: () => host.guide() }, tr`Ver guia`))),
    modes, place, note,
    h('div.rows', {}, portRow.el, row(tr`Iniciar com o computador`, tr`O servidor abre sem mostrar a janela.`, auto).el, version.el));

  function show(s = host.get()) {
    for (const c of choices) c.checked = c.value === s.access;
    const { status, percent } = s.tunnel;
    const link = s.address || `http://localhost:${s.port}`;
    if (address.textContent !== link) address.textContent = link;
    copy.disabled = !s.address;
    test.hidden = s.access === 'here';
    if (!test.textContent.startsWith('…')) test.disabled = !s.address;
    change.hidden = s.access !== 'domain';
    const notYet = s.access === 'temporary' && s.tested === 'dns';
    note.textContent = s.access === 'here' ? tr`Outras pessoas ainda não conseguem entrar.`
      : notYet ? tr`O endereço ainda não abre. A Cloudflare pode levar alguns minutos.`
      : s.access === 'temporary' && s.tested === 'ok' ? tr`Endereço acessível pela internet. Envie para quem vai usar o servidor. Para limitar quem entra, ative Exigir palavra-chave.`
      : TESTED[s.tested] ?? (s.access === 'domain' ? tr`Clique em Testar para conferir o endereço.`
        : { downloading: tr`Baixando o programa da Cloudflare… ${percent ?? 0}%`, starting: tr`Criando o endereço…`, on: tr`Endereço criado. Ele pode levar alguns minutos para abrir, e este aviso muda quando estiver pronto.`, failed: tr`Não foi possível criar o endereço. Tentando novamente…`, off: '' }[status]);
    note.classList.toggle('bad', !!s.tested && s.tested !== 'ok');
    portRow.note(s.moved ? tr`A porta ${s.wanted} está em uso por outro programa. Usando a ${s.port}.` : tr`${s.port}. Só é preciso abri-la no roteador para usar um domínio próprio.`);
    auto.checked = s.autostart;
  }

  async function pick(mode) {
    show(); // Only changes on the screen after it changed for real.
    const { tunnel } = host.get();
    if (mode === 'domain') return askDomain();
    if (mode === 'temporary' && tunnel.missing) {
      const ok = await confirm({
        title: tr`Criar endereço temporário?`, yes: tr`Baixar e criar`, danger: false,
        text: tr`O servidor vai baixar o cloudflared, um programa da Cloudflare (${tunnel.missing} MB), e usar a rede dela para receber as conexões. O vídeo não passa por lá. A Cloudflare indica esse tipo de endereço para testes, sem garantia de funcionamento.`,
      });
      if (!ok) return;
    }
    await host.setAccess(mode);
  }

  function askDomain() {
    const domain = field(tr`Endereço`, { value: host.get().domain, placeholder: tr`Ex.: https://ghostseat.exemplo.com`, autocomplete: 'off', spellcheck: false });
    ask({
      title: tr`Domínio próprio`, button: tr`Salvar`, errors: ERRORS,
      children: [domain.el, h('p.sub', {}, tr`O domínio precisa ter HTTPS e apontar para este servidor. O guia mostra como fazer.`)],
      async run() {
        const code = await host.setAccess('domain', domain.input.value);
        if (code) throw { code };
        test.click();
      },
    });
  }

  function askPort() {
    const input = field(tr`Porta`, { type: 'number', value: String(host.get().wanted), min: 1024, max: 65535, inputMode: 'numeric' });
    ask({
      title: tr`Alterar porta`, button: tr`Salvar`, errors: ERRORS,
      children: [input.el, h('p.sub', {}, tr`As salas abertas voltam sozinhas em alguns segundos.`)],
      async run() {
        const code = await host.setPort(Number(input.input.value));
        if (code === 'port_taken') toast(tr`Porta em uso por outro programa. Usando a ${host.get().port}.`);
        else if (code) throw { code };
      },
    });
  }

  host.listen(show);
  show();
  return el;
}

export const stopButton = () => h('button.btn', { type: 'button', onclick: () => host.stop() }, tr`Encerrar servidor`);
