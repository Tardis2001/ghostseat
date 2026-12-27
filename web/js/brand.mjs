// The name of the app lives only here. Changing it here changes the window, the site and the installer.
export const BRAND = {
  name: 'Ghostseat',
  slug: 'ghostseat',
  // Link that opens the app from the browser: ghostseat://
  scheme: 'ghostseat',
  // Flatpak application id. Changing it makes everyone install again.
  flatpak: 'io.github.wycktor_dev.Ghostseat',
  repo: 'https://github.com/wycktor-dev/ghostseat',
};

/** The program that hosts a signaling server (host/). */
export const SERVER_APP = {
  name: `${BRAND.name} Server`,
  slug: `${BRAND.slug}-server`,
  file: `${BRAND.name}-Server`,
  flatpak: `${BRAND.flatpak}Server`,
};

const latest = `${BRAND.repo}/releases/latest/download`;
/** Fixed names, without the version number: the download link is always the same. */
export const DOWNLOADS = {
  windows: `${latest}/${BRAND.name}-Setup.exe`,
  linux: `${latest}/${BRAND.name}-Linux.AppImage`,
};
/** Installs the Flatpak, which updates itself. */
export const INSTALL_LINUX = `flatpak install --user https://wycktor-dev.github.io/ghostseat/${BRAND.slug}.flatpakref`;
