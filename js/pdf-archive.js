// Arxivament automatic de factures en PDF: carpeta arrel triada un cop (recordada via
// IndexedDB), organitzada com <arrel>/<tipus>/<any>/Q<trimestre>/<data>_<no>.pdf.
// Nomes funciona a Chrome/Edge (File System Access API).

const PDF_ARCHIVE_DB    = 'erp_pdf_archive';
const PDF_ARCHIVE_STORE = 'handles';
const PDF_ARCHIVE_KEY   = 'root';

function _pdfArchiveDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PDF_ARCHIVE_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(PDF_ARCHIVE_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function _getStoredRootHandle() {
  const db = await _pdfArchiveDb();
  return new Promise((resolve) => {
    const tx = db.transaction(PDF_ARCHIVE_STORE, 'readonly');
    const req = tx.objectStore(PDF_ARCHIVE_STORE).get(PDF_ARCHIVE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

async function _storeRootHandle(handle) {
  const db = await _pdfArchiveDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PDF_ARCHIVE_STORE, 'readwrite');
    tx.objectStore(PDF_ARCHIVE_STORE).put(handle, PDF_ARCHIVE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Esborra la carpeta arrel recordada (per si cal triar-ne una altra).
async function resetArchiveRootHandle() {
  const db = await _pdfArchiveDb();
  return new Promise((resolve) => {
    const tx = db.transaction(PDF_ARCHIVE_STORE, 'readwrite');
    tx.objectStore(PDF_ARCHIVE_STORE).delete(PDF_ARCHIVE_KEY);
    tx.oncomplete = () => resolve();
  });
}

// Obre el selector de carpeta i recorda la tria (requereix gest d'usuari — cridar-ho
// com a primera operacio dins el handler del clic, sense await previs).
async function pickAndStoreArchiveRoot() {
  if (!window.showDirectoryPicker) {
    throw new Error("Aquest navegador no suporta triar carpeta (cal Chrome o Edge).");
  }
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
  await _storeRootHandle(handle);
  return handle;
}

// Torna el handle de la carpeta arrel, demanant-lo nomes si cal (requereix gest d'usuari
// —  cridar-ho com a primera operacio dins el handler del clic, sense await previs).
async function getArchiveRootHandle() {
  if (!window.showDirectoryPicker) {
    throw new Error("Aquest navegador no suporta l'arxivament automàtic (cal Chrome o Edge).");
  }
  let handle = await _getStoredRootHandle();
  if (handle) {
    const perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') return handle;
    const req = await handle.requestPermission({ mode: 'readwrite' });
    if (req === 'granted') return handle;
  }
  return pickAndStoreArchiveRoot();
}

async function ensureSubdir(root, ...parts) {
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  return dir;
}

// La File System Access API mai dona el cami real (C:\...) del handle triat, nomes
// un handle abstracte. Per poder obrir la subcarpeta concreta a l'Explorador/navegador,
// es guarda el cami arrel tal com l'escriu l'usuari (text pla, localStorage).
const PDF_ARCHIVE_ROOT_PATH_KEY = 'erp_pdf_archive_root_path';

function getArchiveRootPath() {
  return localStorage.getItem(PDF_ARCHIVE_ROOT_PATH_KEY) || '';
}

function setArchiveRootPath(path) {
  localStorage.setItem(PDF_ARCHIVE_ROOT_PATH_KEY, path);
}

// Construeix una URL file:// cap a <rootPath>/<tipus>/<any>/<q>/
function fileUrlForSubdir(rootPath, tipus, any, q) {
  if (!rootPath) return null;
  const posix = rootPath.replace(/\\/g, '/').replace(/\/+$/, '');
  return 'file:///' + encodeURI(`${posix}/${tipus}/${any}/${q}/`);
}

function quarterOf(dataIso) {
  const mo = parseInt(dataIso.slice(5, 7), 10);
  return 'Q' + Math.ceil(mo / 3);
}

async function writeBlobToDir(dir, filename, blob) {
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(blob);
  await writable.close();
}

// Arxiva un element .page (ja renderitzat a la pagina) com a PDF dins
// <arrel>/<tipus>/<any>/Q<trimestre>/<filename>. Torna la ruta relativa.
async function archivePageAsPdf(pageEl, { tipus, dataIso, filename }) {
  const root = await getArchiveRootHandle();
  // Salvaguarda: si la carpeta arrel recordada sembla ja ser una subcarpeta
  // Emeses/Rebudes/any/trimestre (p.ex. perque es va triar per error en un
  // re-picker de permisos), aturem-nos abans de crear-hi un niu duplicat.
  if (/^(Emeses|Rebudes)$/i.test(root.name) || /^Q[1-4]$/i.test(root.name) || /^\d{4}$/.test(root.name)) {
    throw new Error(`La carpeta arrel sembla incorrecta ("${root.name}"). Cal triar la carpeta de nivell superior (no "Emeses", ni l'any, ni "Q1"..."Q4"). Usa l'enllaç "canviar carpeta d'arxiu".`);
  }
  const any  = dataIso.slice(0, 4);
  const q    = quarterOf(dataIso);
  const dir  = await ensureSubdir(root, tipus, any, q);

  const blob = await html2pdf().set({
    margin: 0,
    filename,
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
  }).from(pageEl).outputPdf('blob');

  await writeBlobToDir(dir, filename, blob);
  return `${tipus}/${any}/${q}/${filename}|${root.name}`;
}
