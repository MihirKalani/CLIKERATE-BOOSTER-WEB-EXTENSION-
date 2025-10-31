let isRunning = false;
let abortController = null;
let keywords = [];
let config = {};
let completedOperations = 0;
let totalOperations = 0;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "start") {
    console.log("Received start message", message.data);
    config = message.data;
    keywords = message.data.keywords;
    isRunning = true;
    abortController = new AbortController();
    totalOperations = keywords.length * config.visitsPerKeyword;
    completedOperations = 0;
    runAutomationLoop();
    sendResponse({ status: "started" });
  } else if (message.action === "stop") {
    console.log("Received stop message");
    isRunning = false;
    if (abortController) {
      abortController.abort();
    }
    log("Automation stopped by user.", "error");
    sendResponse({ status: "stopped" });
  } else if (message.action === "getStatus") {
    sendResponse({
      isRunning,
      completedOperations,
      totalOperations,
      currentKeyword: keywords[config.currentKeywordIndex] || "-",
    });
  } else if (message.action === "getKeywordHistory") {
    chrome.storage.local.get({ keywordHistory: [] }, function (result) {
      sendResponse({ keywordHistory: result.keywordHistory });
    });
    return true; // async
  }
  return true; // Indicates that the response is sent asynchronously
});

async function runAutomationLoop() {
  log("Starting SEO automation...", "success");

  for (let keywordIndex = 0; keywordIndex < keywords.length; keywordIndex++) {
    if (!isRunning) break;

    config.currentKeywordIndex = keywordIndex;
    const keyword = keywords[keywordIndex];
    log(`Processing keyword: "${keyword}"`);
    updatePopup({
      currentKeyword: keyword,
    });

    // --- Add keyword to history in chrome.storage.local ---
    addKeywordToHistory(keyword);
    // ------------------------------------------------------

    for (
      let visitCount = 0;
      visitCount < config.visitsPerKeyword;
      visitCount++
    ) {
      if (!isRunning) break;

      try {
        await processKeyword(keyword);
        completedOperations++;
        log(
          `Completed visit ${visitCount + 1}/${
            config.visitsPerKeyword
          } for "${keyword}"`,
          "success"
        );
      } catch (error) {
        if (error.name !== "AbortError") {
          log(`Failed to process "${keyword}": ${error.message}`, "error");
          // Still increment completed operations to not get stuck
          completedOperations++;
        } else {
          log("Operation aborted.", "info");
        }
      }
      updatePopup({
        completedOperations,
        totalOperations,
      });

      if (!isRunning) break;

      // Delay between visits
      if (
        keywordIndex < keywords.length - 1 ||
        visitCount < config.visitsPerKeyword - 1
      ) {
        const delay = getRandomNumber(config.minDelay, config.maxDelay);
        log(`Waiting ${delay}s before next operation...`);
        await sleep(delay * 1000);
      }
    }
  }

  if (isRunning) {
    log("All keywords processed successfully!", "success");
    isRunning = false;
    updatePopup({ isFinished: true });
  }
}

async function processKeyword(keyword) {
  // 1. Open Google search
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(
    keyword
  )}`;
  log(`Searching Google for: "${keyword}"`);
  const tab = await createTab(searchUrl, true);

  await sleep(getRandomNumber(2000, 4000)); // Wait for search results to load

  // 2. Find the website
  log(`Searching for ${config.targetUrl} in results...`);
  const targetLink = await findLinkInTab(tab.id, config.targetUrl);

  if (!targetLink) {
    await closeTab(tab.id);
    throw new Error(`Website not found for keyword: "${keyword}"`);
  }

  log(`Found website: ${targetLink}`, "success");

  // 3. Click and visit website
  await clickLinkInTab(tab.id, targetLink);

  await sleep(getRandomNumber(3000, 5000)); // wait for page to load

  // 4. Scroll on the page
  const duration = getRandomNumber(config.minDuration, config.maxDuration);
  log(`Staying on site for ${duration}s and scrolling...`);
  await scrollInTab(tab.id, duration, config.scrollDelay);

  log(`Visit completed for ${config.targetUrl}`, "success");
  await closeTab(tab.id);
}

// --- Chrome API Wrappers ---

function createTab(url, active) {
  return new Promise((resolve) => {
    chrome.tabs.create({ url, active }, (tab) => {
      resolve(tab);
    });
  });
}

function closeTab(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.remove(tabId, () => resolve());
  });
}

async function findLinkInTab(tabId, targetUrl) {
  const result = await chrome.scripting.executeScript({
    target: { tabId },
    func: (url) => {
      // Helper to extract the main domain (e.g., xyz.com)
      function extractDomain(inputUrl) {
        try {
          const a = document.createElement("a");
          a.href = inputUrl;
          // Get hostname (e.g., xyz.com)
          const host = a.hostname;
          // Optionally, handle www.
          return host.startsWith("www.") ? host.slice(4) : host;
        } catch {
          return inputUrl;
        }
      }
      const targetDomain = extractDomain(url);
      const links = Array.from(document.querySelectorAll("a"));
      const target = links.find((a) => extractDomain(a.href) === targetDomain);
      return target ? target.href : null;
    },
    args: [targetUrl],
  });
  return result[0].result;
}

async function clickLinkInTab(tabId, linkUrl) {
  return chrome.scripting.executeScript({
    target: { tabId },
    func: (url) => {
      const link = Array.from(document.querySelectorAll("a")).find(
        (a) => a.href === url
      );
      if (link) {
        link.click();
      }
    },
    args: [linkUrl],
  });
}

async function scrollInTab(tabId, duration, scrollDelay) {
  return chrome.scripting.executeScript({
    target: { tabId },
    func: (duration, scrollDelay) => {
      const scrollCount = Math.floor((duration * 1000) / scrollDelay);
      let currentScroll = 0;
      const interval = setInterval(() => {
        window.scrollBy(0, window.innerHeight / 2);
        currentScroll++;
        if (currentScroll >= scrollCount) {
          clearInterval(interval);
        }
      }, scrollDelay);
    },
    args: [duration, scrollDelay],
  });
}

// --- Utility Functions ---
function sleep(ms) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(resolve, ms);
    if (abortController) {
      abortController.signal.addEventListener("abort", () => {
        clearTimeout(timeout);
        reject(new DOMException("Operation aborted", "AbortError"));
      });
    }
  });
}

function log(message, type = "info") {
  console.log(message);
  updatePopup({ log: { message, type } });
}

function updatePopup(data) {
  chrome.runtime.sendMessage(data).catch((e) => {
    if (
      e.message !== "The message port closed before a response was received."
    ) {
      console.error("Error sending message to popup:", e);
    }
  });
}

function getRandomNumber(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// --- Keyword History Logic ---
function addKeywordToHistory(keyword) {
  chrome.storage.local.get({ keywordHistory: [] }, function (result) {
    let history = result.keywordHistory;
    // Avoid duplicates, but keep order (most recent last)
    if (!history.includes(keyword)) {
      history.push(keyword);
      chrome.storage.local.set({ keywordHistory: history });
    }
  });
}
// --------------------------------------------------------
