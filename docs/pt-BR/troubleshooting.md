# Problemas comuns

[English](../troubleshooting.md) · [Como usar o app](using.md) · [Hospedar um servidor](hosting.md) · [Exemplos](examples.md)

## Ao entrar

| O que aparece | O que fazer |
| --- | --- |
| **Digite a palavra-chave que você recebeu** | O servidor é fechado para um grupo. Peça a palavra-chave a quem o administra, ou [use outro servidor](using.md#o-servidor) |
| **Palavra-chave incorreta** | Maiúsculas, acentos e espaços não fazem diferença, então é outra palavra. Depois de 8 tentativas em um minuto, espere um minuto |
| **Este grupo atingiu o limite de pessoas** | O dono do servidor aumenta o limite do grupo, ou remove alguém que não vem mais |
| **Sala não encontrada** | A sala acabou, ou o código é de outro servidor. Peça o link: ele vai para o certo |
| **Esta sala está cheia** | Cabem 10 pessoas, a não ser que o dono do servidor [tenha mudado](hosting.md#limites) |
| **Você entrou em outra sala com este mesmo acesso** | Cada acesso vale para uma sala por vez |
| **Nenhum servidor do Ghostseat respondeu neste endereço** | Confira o endereço. Um temporário muda sempre que o servidor abre, e leva alguns minutos para funcionar |

## O vídeo não conecta

**Não foi possível conectar** quer dizer que os dois computadores não acharam um caminho entre eles.

1. **Desligue a VPN, dos dois lados.** É o motivo mais comum.
2. Tente outra rede em um dos lados, como a do celular.
3. Se só falha entre duas pessoas, as duas podem estar atrás de CGNAT sem IPv6. O dono do servidor pode [adicionar um servidor TURN](hosting.md#quando-alguém-não-consegue-conectar).

## A imagem trava ou fica ruim

Primeiro descubra quem sente.

- **Só um espectador:** é a conexão dessa pessoa. Ela escolhe uma qualidade menor na engrenagem do vídeo.
- **Todos:** é o computador ou o upload de quem transmite. Multiplique a [taxa de bits](using.md#taxa-de-bits-e-upload) pelo número de espectadores e compare com o seu upload.

| Aviso para quem transmite | O que fazer |
| --- | --- |
| **A GPU está no limite** | Limite os quadros do jogo. Se não bastar, use o botão do aviso |
| **A CPU não acompanha a transmissão** | Reduza a qualidade |
| **GPU indisponível** | A CPU está codificando. Atualize o driver da placa e veja se **Aceleração de hardware** está ligada nas configurações |

Para saber mais, ligue **Estatísticas da transmissão** nas configurações.

## Som

- **Sem som no navegador:** clique em **Ativar som**. O navegador só permite depois de um clique.
- **Uma janela sem som:** só aquele programa é ouvido. Se o som vem de outro, transmita a tela inteira.
- **Os espectadores ouvem a chamada do Discord:** ele está aberto em uma aba do navegador. Use o app do Discord, que sempre fica de fora.
- **Som desativado: não foi possível separar o som do Discord:** a transmissão vai sem som para não vazar a chamada. Inicie de novo.

## Tela e janelas

- **Imagem preta:** a janela está minimizada. Restaure.
- **A janela flutuante vai para trás do jogo, no Linux fora do KDE:** o sistema não deixa um app se colocar por cima. Clique na barra de título com o botão direito e ative "sempre no topo".
- **Nada para escolher no Linux:** a captura precisa de Wayland, PipeWire e do portal de compartilhamento de tela do seu ambiente.

## O servidor

- **Domínio não encontrado** em **Testar:** o registro do domínio ainda não existe, ou está se espalhando.
- **O certificado HTTPS deste endereço não é válido:** o proxy não conseguiu um. As portas 80 e 443 precisam estar abertas para ele.
- **Sem resposta:** o proxy, o firewall ou a porta no roteador.
- **O endereço respondeu, mas não é este servidor:** o proxy aponta para outro lugar.
- **Esqueceu a senha do painel:** veja [a senha do painel](hosting.md#a-senha-do-painel).

## Pedir ajuda

Em **Configurações**, **Suporte**, clique em **Copiar log** logo depois do problema e cole em uma
[issue](https://github.com/wycktor-dev/ghostseat/issues). Ele não tem nomes, senhas, links nem endereços IP, e diz se um travamento
veio do computador ou da rede.

O aplicativo guarda o log em um arquivo só, neste computador, e apaga as sessões mais antigas quando ele passa de 2 MB. **Copiar log**
leva a sessão atual, e **Exportar log** salva todas. Se o aplicativo fechar com erro ou a transmissão falhar, a tela inicial mostra um aviso com o log
da sessão que falhou.
