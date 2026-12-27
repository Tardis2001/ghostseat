// The page of the owner of the signaling server: how many rooms are open and how many people are in them. Only the
// two numbers. The key comes after the # of the address, which the browser never sends to the server by itself.
import { h } from './ui/dom.mjs';

const EVERY_MS = 10_000;
const rooms = h('strong', {}, '–');
const people = h('strong', {}, '–');
const note = h('p.sub', { role: 'status' }, 'Abrindo…');
document.getElementById('app').append(h('div.inicio', {}, h('main.cartao', {},
  h('div.marca', {}, h('img', { src: '/imagens/icone-192.png', alt: '', width: 72, height: 72 }), h('h1', {}, 'Agora')),
  h('div.numeros', {}, h('div', {}, rooms, h('span.sub', {}, 'salas abertas')), h('div', {}, people, h('span.sub', {}, 'pessoas conectadas'))),
  note)));

const PROBLEMS = { 403: 'A chave deste endereço não vale. Confira se copiou o link inteiro.', 404: 'Esta página está desligada neste servidor.', 429: 'Muitas tentativas. Espere um minuto.' };

async function load() {
  const key = decodeURIComponent(location.hash.slice(1));
  if (!key) return void (note.textContent = 'Falta a chave no fim do endereço, depois do #.');
  try {
    const r = await fetch('/api/usage', { method: 'POST', body: JSON.stringify({ key }), headers: { 'content-type': 'application/json' } });
    if (!r.ok) return void (note.textContent = PROBLEMS[r.status] ?? 'O servidor não respondeu direito.');
    const now = await r.json();
    rooms.textContent = now.rooms;
    people.textContent = now.people;
    note.textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}. Nada fica gravado.`;
  } catch {
    note.textContent = 'Sem conexão com o servidor. Tentando de novo…';
  }
}
addEventListener('hashchange', load);
load();
setInterval(() => document.hidden || load(), EVERY_MS);
