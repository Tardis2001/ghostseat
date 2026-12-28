// Keeps Portuguese out of the code: names, comments and documents. What the person reads on screen stays in
// Portuguese, so strings are not looked at, except in the engine and the server, which show nothing.
// Usage: node scripts/check-english.mjs   (part of npm test)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { literals } from '../tests/texts.mjs';

/** Words that are Portuguese and nothing else, common in code and comments. Not a dictionary: a net. */
const WORDS = `abre abrir ajuda ajuste alguem alguma ainda altura antes ao aos apagar apenas aplicativo aqui arquivo arquivos as assim
assistindo assistir ate aviso baixar barra botao botoes busca cada caminho camera caiu chave chega codigo com como computador
conexao conferir configuracoes contem copiar cor criar dados daqui dela dele depois desligar deste dois ela ele eles em endereco
enquanto entrar entre envia enviar erro escolha esconder espera esta estado este fecha fechar feito fica foi fonte fora funciona
grande guarda imagem inicio isso isto janela janelas janelinha largura lento ligado ligar limite linha lista lugar maior mais
mas melhor menor mensagem mesma mesmo mostra mostrar motor muda mudar muito nada nao nas nenhum nenhuma ninguem nome nomes nos
nova novo nunca onde outra outro outros ouvir painel para parar pasta pega pegar pela pelo pequeno perfil pergunta pessoa
pessoas placa ponto porque pouco previa primeira primeiro processador programa programas pronto qual qualidade qualquer quando
quanto quem quadro quadros rede registro resposta retorna roda sair sala salas segredo segundo sem senha ser servidor seu
sistema sobre som sons sua sumir tamanho taxa tela telas tempo tenta teste testes tipo tirar toda todas todo todos tocar trocar
transmissao transmitir tudo uma usar usuario vai valor vazio vem ver versao vez video volta voltar`.split(/\s+/);
/** Also English, or names of things. */
const FINE = new Set(['as', 'camera', 'video', 'motor', 'ponto', 'usuario', 'nos', 'com', 'fora', 'ate', 'em', 'ser', 'ver', 'ao', 'for', 'placa', 'entre', 'cor']);
const net = new Set(WORDS.filter((w) => !FINE.has(w)));
const plain = (w) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Files where Portuguese is the point: texts for people, and names kept for versions still in use. */
const SKIP = /^\.gitignore$|package-lock\.json$|go\.sum$|^LICENSE$|\.(?:png|jpg|ico|woff2|ogg|h264)$|^docs\/ui-writing\.md$|^README\.pt-BR\.md$|^docs\/pt-BR\/|^scripts\/check-english\.mjs$|^server\/src\/config\.mjs$|^packaging\/flatpak\/app\./;
/** `english-ok` at the end of a line lets it through, for words older versions still use. */
const ALLOWED = 'english-ok';

const STRINGS = /(?<=[(,=:[!&|?{};\n] *)\/(?![/*])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
const problems = [];
const blank = (t) => t.replace(/[^\n]/g, ' ');
/** The texts of the interface have others inside (`${tr`…`}`), which a regular expression does not follow. */
const unquoted = (file, text) => (file.startsWith('web/js/') ? literals(text).reduce((t, l) => t.slice(0, l.s) + blank(t.slice(l.s, l.e)) + t.slice(l.e), text) : text);
for (const file of execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)) {
  if (SKIP.test(file)) continue;
  for (const part of file.split(/[/._-]/)) if (net.has(plain(part))) problems.push(`${file}: the file name`);
  const quiet = /^(?:engine|server)\//.test(file);
  // So do regular expressions, which often look for a text on screen. A string may cross lines. Blanked in place, the line numbers stay right.
  const text = readFileSync(file, 'utf8');
  // In a guide, bold is the name of something as it is on screen.
  const code = file.endsWith('.md') ? text.replace(/\*\*[^*]+\*\*/g, (s) => s.replace(/[^\n]/g, ' ')) : quiet || !/\.(?:mjs|cjs)$/.test(file) ? text : unquoted(file, text).replace(STRINGS, (s) => s.replace(/[^\n]/g, ' '));
  code.split('\n').forEach((line, i) => {
    if (text.split('\n')[i].includes(ALLOWED)) return;
    const words = line.match(/[A-Z]?[a-zà-ÿ]+|[A-Z]+(?![a-z])/g) ?? [];
    const found = words.filter((w) => net.has(plain(w)));
    if (found.length) problems.push(`${file}:${i + 1}: ${[...new Set(found)].join(', ')}`);
  });
}
if (problems.length) {
  console.error(`Portuguese in the code:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
