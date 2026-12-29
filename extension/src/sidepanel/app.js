const HEALTH_URL = "http://127.0.0.1:8000/health";

const checkBtn = document.getElementById("check-btn");
const statusBadge = document.getElementById("status-badge");
const connValue = document.getElementById("conn-value");
const dbValue = document.getElementById("db-value");
const ffmpegValue = document.getElementById("ffmpeg-value");
const errorMsg = document.getElementById("error-msg");

function setBadge(label, className) {
  statusBadge.textContent = label;
  statusBadge.className = `badge ${className}`;
}

async function checkBackend() {
  checkBtn.disabled = true;
  errorMsg.classList.add("hidden");
  errorMsg.textContent = "";
  setBadge("Checking...", "badge-idle");

  try {
    const response = await fetch(HEALTH_URL, { method: "GET" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();

    setBadge("Connected", "badge-ok");
    connValue.textContent = `Connected (v${data.version || "?"})`;
    dbValue.textContent = data.db || "unknown";
    ffmpegValue.textContent = data.ffmpeg ? "Available" : "Missing";
  } catch (err) {
    setBadge("Offline", "badge-offline");
    connValue.textContent = "Offline";
    dbValue.textContent = "—";
    ffmpegValue.textContent = "—";
    errorMsg.textContent = `Backend unreachable (${err.message}). Start FastAPI on 127.0.0.1:8000.`;
    errorMsg.classList.remove("hidden");
  } finally {
    checkBtn.disabled = false;
  }
}

checkBtn.addEventListener("click", checkBackend);
