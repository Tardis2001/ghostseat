// O nome do aplicativo mora só aqui. Trocar aqui troca na janela, no site e no instalador.
export const BRAND = {
  name: 'Ghostseat',
  slug: 'ghostseat',
  // Atalho que abre o aplicativo pelo navegador: ghostseat://
  scheme: 'ghostseat',
  // Flatpak application id. Changing it makes everyone install again.
  flatpak: 'io.github.wycktor_dev.Ghostseat',
  repo: 'https://github.com/wycktor-dev/ghostseat',
};

const latest = `${BRAND.repo}/releases/latest/download`;
/** Nomes fixos, sem o número da versão: o link de baixar é sempre o mesmo. */
export const DOWNLOADS = {
  windows: `${latest}/${BRAND.name}-Setup.exe`,
  linux: `${latest}/${BRAND.name}-Linux.AppImage`,
};
/** Installs the Flatpak, which updates itself. */
export const INSTALL_LINUX = `flatpak install --user https://wycktor-dev.github.io/ghostseat/${BRAND.slug}.flatpakref`;
