# Tharlyan Player — PWA

Versão web instalável do Tharlyan Player, preparada para GitHub Pages.

## Publicar no GitHub Pages
1. Extraia todo o conteúdo deste ZIP.
2. Envie os arquivos e pastas para a raiz do repositório GitHub.
3. No GitHub, abra **Settings → Pages**.
4. Em **Build and deployment**, selecione **Deploy from a branch**.
5. Selecione `main` e `/ (root)` e salve.
6. Aguarde a publicação e abra o endereço HTTPS do GitHub Pages.
7. No iPhone, abra no Safari, toque em **Compartilhar → Adicionar à Tela de Início**.

## Recursos incluídos
- Interface escura com detalhes dourados inspirada no app original.
- Player, barra de progresso, master em dB, VU meters.
- Biblioteca local, importação de músicas e pastas, playlists e favoritos. Leitura de título/artista/álbum/capa incorporada em MP3 com tags ID3.
- Reprodução aleatória, repetir, anterior/próxima.
- Equalizador com HP, LP, quatro bandas paramétricas, ganho, Q, gráfico, BYPASS e RESET.
- Analisador de espectro, fade, configurações de crossfade armazenadas, persistência local.
- PWA com cache offline e armazenamento de músicas no IndexedDB.

## Limitações importantes do navegador
- A PWA precisa ser aberta uma vez online para instalar e armazenar os arquivos do app.
- Os arquivos de música são guardados no armazenamento do navegador; não são enviados ao GitHub.
- O suporte a formatos depende do navegador e do iOS.
- iOS pode suspender a execução em segundo plano e limita algumas funções de tela bloqueada/AirPlay.
- H (HP) corta graves abaixo da frequência definida; L (LP) corta agudos acima da frequência definida. Os filtros inativos usam bypass real (allpass), e a inclinação HP/LP de 12/24 dB é aplicada por um ou dois estágios de filtro em cascata. A curva é uma representação matemática e pode diferir ligeiramente da resposta do AVAudioUnitEQ original. O controle de crossfade permanece salvo na configuração, mas a transição sobreposta entre duas faixas ainda precisa de uma implementação dedicada.
- Teste com seus arquivos reais no Safari antes de depender dele em eventos.

## Estrutura
- `index.html` — telas e interface
- `style.css` — visual responsivo
- `app.js` — player, biblioteca, equalizador e analisador
- `manifest.webmanifest` — instalação PWA
- `sw.js` — cache offline
- `assets/icon.png` — ícone
