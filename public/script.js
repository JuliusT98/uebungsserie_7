const uploadForm = document.getElementById("uploadForm");
const filesInput = document.getElementById("files");
const uploadButton = document.getElementById("uploadButton");
const refreshButton = document.getElementById("refreshButton");
const statusEl = document.getElementById("status");
const filesTableBody = document.getElementById("filesTableBody");

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(2)} ${units[i]}`;
}

function formatDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  return date.toLocaleString("de-AT");
}

function renderFiles(files) {
  filesTableBody.innerHTML = "";
  if (!files.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="5">Keine Dateien vorhanden.</td>';
    filesTableBody.appendChild(row);
    return;
  }

  for (const file of files) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td class="key">${file.key}</td>
      <td>${formatBytes(Number(file.size || 0))}</td>
      <td>${formatDate(file.lastModified)}</td>
      <td>${file.downloadCount || 0}</td>
      <td><a href="${file.downloadPath}" target="_blank" rel="noopener">Download</a></td>
    `;
    filesTableBody.appendChild(row);
  }
}

async function refreshFiles() {
  const response = await fetch("/api/files");
  if (!response.ok) {
    throw new Error("Dateiliste konnte nicht geladen werden");
  }
  const data = await response.json();
  renderFiles(data.files || []);
}

uploadForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!filesInput.files.length) {
    statusEl.textContent = "Bitte mindestens eine Datei waehlen.";
    return;
  }

  const formData = new FormData();
  for (const file of filesInput.files) {
    formData.append("files", file);
  }

  statusEl.textContent = "Upload laeuft...";
  uploadButton.disabled = true;
  try {
    const response = await fetch("/api/upload", {
      method: "POST",
      body: formData
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || "Upload fehlgeschlagen");
    }
    const result = await response.json();
    statusEl.textContent = `${result.uploaded.length} Datei(en) erfolgreich hochgeladen.`;
    uploadForm.reset();
    await refreshFiles();
  } catch (error) {
    statusEl.textContent = `Fehler: ${error.message}`;
  } finally {
    uploadButton.disabled = false;
  }
});

refreshButton.addEventListener("click", async () => {
  statusEl.textContent = "Aktualisiere Dateiliste...";
  try {
    await refreshFiles();
    statusEl.textContent = "Dateiliste aktualisiert.";
  } catch (error) {
    statusEl.textContent = `Fehler: ${error.message}`;
  }
});

refreshFiles().catch((error) => {
  statusEl.textContent = `Fehler beim initialen Laden: ${error.message}`;
});
