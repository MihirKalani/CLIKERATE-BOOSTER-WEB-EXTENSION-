// popup.js

document.addEventListener("DOMContentLoaded", () => {
  const app = new SEOAutomationUI();
  app.initialize();
});

class SEOAutomationUI {
  constructor() {
    this.uploadedFile = null;
    // Bind methods
    this.handleFileSelect = this.handleFileSelect.bind(this);
    this.removeFile = this.removeFile.bind(this);
    this.startAutomation = this.startAutomation.bind(this);
    this.stopAutomation = this.stopAutomation.bind(this);
    this.updateKeywordStats = this.updateKeywordStats.bind(this);
    this.analyzeKeywords = this.analyzeKeywords.bind(this);
  }

  initialize() {
    this.initializeEventListeners();
    this.initializeFileUpload();
    this.restoreState();

    // Listen for updates from background script
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.log) {
        this.log(message.log.message, message.log.type);
      }
      if (message.hasOwnProperty("completedOperations")) {
        this.updateProgress(
          message.completedOperations,
          message.totalOperations
        );
      }
      if (message.currentKeyword) {
        document.getElementById("currentKeyword").textContent =
          message.currentKeyword;
      }
      if (message.isFinished) {
        this.stopAutomation(false); // don't send message to background
        this.log("Automation completed!", "success");
        this.showAlert("Automation finished successfully!", "success");
      }
    });

    // Handle Open in Tab button
    const openInTabBtn = document.getElementById("openInTabBtn");
    if (openInTabBtn) {
      openInTabBtn.addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
      });
    }

    // Fetch and display keyword history
    this.loadKeywordHistory();
  }

  initializeEventListeners() {
    document
      .getElementById("startBtn")
      .addEventListener("click", this.startAutomation);
    document
      .getElementById("stopBtn")
      .addEventListener("click", this.stopAutomation);
    document
      .getElementById("analyzeKeywords")
      .addEventListener("click", this.analyzeKeywords);

    document.querySelectorAll(".method-tab").forEach((tab) => {
      tab.addEventListener("click", (e) =>
        this.switchInputMethod(e.target.dataset.method)
      );
    });

    document
      .getElementById("keywords")
      .addEventListener("input", this.updateKeywordStats);
  }

  initializeFileUpload() {
    const fileUploadArea = document.getElementById("fileUploadArea");
    const fileInput = document.getElementById("fileInput");
    const removeFileBtn = document.getElementById("removeFile");

    fileUploadArea.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) =>
      this.handleFileSelect(e.target.files[0])
    );
    removeFileBtn.addEventListener("click", this.removeFile);

    ["dragover", "dragleave", "drop"].forEach((eventName) => {
      fileUploadArea.addEventListener(
        eventName,
        (e) => {
          e.preventDefault();
          e.stopPropagation();
        },
        false
      );
    });
    fileUploadArea.addEventListener("dragover", () =>
      fileUploadArea.classList.add("dragover")
    );
    fileUploadArea.addEventListener("dragleave", () =>
      fileUploadArea.classList.remove("dragover")
    );
    fileUploadArea.addEventListener("drop", (e) => {
      fileUploadArea.classList.remove("dragover");
      this.handleFileSelect(e.dataTransfer.files[0]);
    });
  }

  async restoreState() {
    chrome.runtime.sendMessage({ action: "getStatus" }, (response) => {
      if (chrome.runtime.lastError) {
        // Could not establish connection. Background script might be inactive.
        this.updateUI(false);
      } else if (response && response.isRunning) {
        this.updateUI(true);
        this.updateProgress(
          response.completedOperations,
          response.totalOperations
        );
        document.getElementById("currentKeyword").textContent =
          response.currentKeyword;
        this.log("Automation is already running.", "info");
      } else {
        this.updateUI(false);
      }
    });
  }

  switchInputMethod(method) {
    document.querySelectorAll(".method-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.method === method);
    });

    document
      .getElementById("textMethod")
      .classList.toggle("hidden", method !== "text");
    document
      .getElementById("fileMethod")
      .classList.toggle("hidden", method !== "file");

    this.updateKeywordStats();
  }

  async handleFileSelect(file) {
    if (!file) return;

    if (typeof XLSX === "undefined") {
      this.log(
        "XLSX library not loaded. Please include it to parse excel files.",
        "error"
      );
      this.showAlert("Cannot parse Excel files. Library not found.", "error");
      // You might want to load it dynamically here if needed
      return;
    }

    const validTypes = [".csv", ".xlsx", ".xls", ".txt"];
    const fileExtension = "." + file.name.split(".").pop().toLowerCase();

    if (!validTypes.includes(fileExtension)) {
      this.showAlert(
        "Invalid file type. Please use CSV, Excel, or TXT.",
        "error"
      );
      return;
    }

    this.uploadedFile = file;
    this.showFileInfo(file);
    const keywords = await this.parseFile(file);
    this.showKeywordPreview(keywords);
    this.updateKeywordStats();
    this.log(`Loaded ${keywords.length} keywords from ${file.name}`, "success");
  }

  async parseFile(file) {
    const fileExtension = "." + file.name.split(".").pop().toLowerCase();
    switch (fileExtension) {
      case ".txt":
      case ".csv":
        return this.parseTextFile(file);
      case ".xlsx":
      case ".xls":
        return this.parseExcelFile(file);
      default:
        throw new Error("Unsupported file type");
    }
  }

  parseTextFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) =>
        resolve(this.extractKeywordsFromText(e.target.result));
      reader.onerror = () => reject(new Error("Failed to read file"));
      reader.readAsText(file);
    });
  }

  parseExcelFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: "array" });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          const json = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
          const keywords = json
            .flat()
            .map((k) => String(k).trim())
            .filter(Boolean);
          resolve([...new Set(keywords)]);
        } catch (error) {
          this.log(`Error parsing Excel file: ${error.message}`, "error");
          reject(new Error("Could not parse Excel file."));
        }
      };
      reader.onerror = () => reject(new Error("Failed to read Excel file"));
      reader.readAsArrayBuffer(file);
    });
  }

  extractKeywordsFromText(content) {
    return [
      ...new Set(
        content
          .split(/[\n,]+/)
          .map((k) => k.trim())
          .filter(Boolean)
      ),
    ];
  }

  showFileInfo(file) {
    const fileInfo = document.getElementById("fileInfo");
    fileInfo.querySelector(".file-name").textContent = file.name;
    fileInfo.querySelector(".file-size").textContent = this.formatFileSize(
      file.size
    );
    fileInfo.classList.remove("hidden");
  }

  showKeywordPreview(keywords) {
    const previewList = document.getElementById("previewList");
    previewList.innerHTML = "";
    const previewKeywords = keywords.slice(0, 20);
    previewKeywords.forEach((keyword) => {
      const item = document.createElement("span");
      item.className = "preview-item";
      item.textContent = keyword;
      previewList.appendChild(item);
    });
    if (keywords.length > 20) {
      const more = document.createElement("span");
      more.className = "preview-item";
      more.textContent = `+${keywords.length - 20} more...`;
      previewList.appendChild(more);
    }
  }

  removeFile() {
    this.uploadedFile = null;
    document.getElementById("fileInfo").classList.add("hidden");
    document.getElementById("fileInput").value = "";
    this.updateKeywordStats();
  }

  formatFileSize(bytes) {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  }

  async getCurrentKeywords() {
    const activeTab = document.querySelector(".method-tab.active");
    if (activeTab.dataset.method === "text") {
      const text = document.getElementById("keywords").value;
      return this.extractKeywordsFromText(text);
    } else if (this.uploadedFile) {
      return await this.parseFile(this.uploadedFile);
    }
    return [];
  }

  async updateKeywordStats() {
    try {
      const keywords = await this.getCurrentKeywords();
      document.getElementById("totalKeywords").textContent = keywords.length;
      document.getElementById("uniqueKeywords").textContent = new Set(
        keywords
      ).size;
    } catch (error) {
      this.log(error.message, "error");
    }
  }

  async analyzeKeywords() {
    try {
      const keywords = await this.getCurrentKeywords();
      if (keywords.length === 0) {
        this.showAlert("No keywords to analyze.", "error");
        return;
      }
      const unique = new Set(keywords);
      const message = `Analysis: ${keywords.length} total, ${unique.size} unique.`;
      this.log(message, "success");
      this.showAlert("Analysis complete! See logs.", "success");
    } catch (error) {
      this.showAlert(`Analysis error: ${error.message}`, "error");
    }
  }

  async startAutomation() {
    const targetUrl = document.getElementById("targetUrl").value.trim();
    if (!targetUrl || !targetUrl.startsWith("http")) {
      this.showAlert("Please enter a valid target URL.", "error");
      return;
    }

    const keywords = await this.getCurrentKeywords();
    if (keywords.length === 0) {
      this.showAlert("Please provide keywords.", "error");
      return;
    }

    const config = {
      targetUrl,
      keywords,
      minDuration: parseInt(document.getElementById("minDuration").value),
      maxDuration: parseInt(document.getElementById("maxDuration").value),
      minDelay: parseInt(document.getElementById("minDelay").value),
      maxDelay: parseInt(document.getElementById("maxDelay").value),
      visitsPerKeyword: parseInt(
        document.getElementById("visitsPerKeyword").value
      ),
      scrollDelay: parseInt(document.getElementById("scrollDelay").value),
    };

    this.log("Starting automation...", "info");
    chrome.runtime.sendMessage(
      { action: "start", data: config },
      (response) => {
        if (chrome.runtime.lastError) {
          this.log(
            `Error starting automation: ${chrome.runtime.lastError.message}`,
            "error"
          );
          this.showAlert("Could not start automation.", "error");
        } else if (response && response.status === "started") {
          this.updateUI(true);
          this.log("Automation started successfully.", "success");
        }
      }
    );
  }

  stopAutomation(sendMessage = true) {
    if (sendMessage) {
      chrome.runtime.sendMessage({ action: "stop" }, (response) => {
        if (response && response.status === "stopped") {
          this.log("Automation stopped by user.", "error");
        }
      });
    }
    this.updateUI(false);
  }

  updateUI(isRunning) {
    document.getElementById("startBtn").disabled = isRunning;
    document.getElementById("stopBtn").disabled = !isRunning;
    document.getElementById("statusDot").classList.toggle("active", isRunning);
    document.getElementById("statusText").textContent = isRunning
      ? "Running"
      : "Stopped";
    if (!isRunning) {
      document.getElementById("currentKeyword").textContent = "-";
      this.updateProgress(0, 0);
    }
  }

  updateProgress(completed, total) {
    const progress = total > 0 ? (completed / total) * 100 : 0;
    document.getElementById("progressBar").style.width = `${progress}%`;
    document.getElementById(
      "progressText"
    ).textContent = `${completed}/${total}`;
  }

  log(message, type = "info") {
    const logs = document.getElementById("logs");
    const entry = document.createElement("div");
    entry.className = `log-entry ${type}`;
    entry.textContent = `${new Date().toLocaleTimeString()}: ${message}`;
    logs.appendChild(entry);
    logs.scrollTop = logs.scrollHeight;
    if (logs.children.length > 100) {
      logs.removeChild(logs.firstChild);
    }
  }

  showAlert(message, type) {
    const alert = document.createElement("div");
    alert.className = `alert ${type} show`;
    alert.textContent = message;
    document.body.appendChild(alert);
    setTimeout(() => {
      alert.classList.remove("show");
      setTimeout(() => document.body.removeChild(alert), 300);
    }, 5000);
  }

  // Add method to load and render keyword history
  loadKeywordHistory() {
    chrome.runtime.sendMessage({ action: "getKeywordHistory" }, (response) => {
      if (response && Array.isArray(response.keywordHistory)) {
        this.renderKeywordHistory(response.keywordHistory);
      }
    });
  }

  renderKeywordHistory(history) {
    const container = document.getElementById("keywordHistory");
    if (!container) return;
    if (!history.length) {
      container.textContent = "No keywords searched yet.";
      return;
    }
    // Show most recent last, as stored, with white background and dark text
    container.innerHTML = history
      .map(
        (k) =>
          `<span style='display:inline-block; background:#fff; color:#23272f; border-radius:4px; padding:2px 8px; margin:2px;'>${k}</span>`
      )
      .join(" ");
  }
}
