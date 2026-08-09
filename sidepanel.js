document.addEventListener('DOMContentLoaded', () => {
    // 1. Localize HTML elements
    localizeHtml();

    const statusDiv = document.getElementById('status');
    const urlList = document.getElementById('urlList');
    const scanBtn = document.getElementById('scanBtn');
    const clearBtn = document.getElementById('clearBtn');
    const notebookBtn = document.getElementById('notebookBtn');
    const copyBtn = document.getElementById('copyBtn');
    const selectAllBtn = document.getElementById('selectAllBtn');
    const deselectAllBtn = document.getElementById('deselectAllBtn');
    const addThisBtn = document.getElementById('addThisBtn');
    const scrollExtractBtn = document.getElementById('scrollExtractBtn');
    const stopBtn = document.getElementById('stopBtn');
    const maxCountInput = document.getElementById('maxCountInput');
    const countBadge = document.getElementById('countBadge');
    const progressWrap = document.getElementById('progressWrap');
    const progressBar = document.getElementById('progressBar');

    // How long we tolerate silence from the content script during a scroll run
    const SCROLL_SILENCE_TIMEOUT = 30000;

    let savedVideos = [];
    let isScanning = false;
    let pendingClear = false;
    let scrollWatchdog = null;

    // Load saved videos from storage on startup
    chrome.storage.local.get(['videos'], (result) => {
        if (result.videos) {
            savedVideos = result.videos;
            renderList();
        } else {
            renderList();
        }
    });

    function localizeHtml() {
        const items = document.querySelectorAll('[data-i18n]');
        items.forEach(item => {
            const key = item.getAttribute('data-i18n');
            const message = chrome.i18n.getMessage(key);
            if (message) {
                item.textContent = message;
            }

            // Also localize titles/tooltips if data-i18n-title exists
            const titleKey = item.getAttribute('data-i18n-title');
            if (titleKey) {
                const titleMessage = chrome.i18n.getMessage(titleKey);
                if (titleMessage) {
                    item.title = titleMessage;
                }
            }
        });
    }

    function saveVideos() {
        chrome.storage.local.set({ videos: savedVideos });
        updateButtonState();
    }

    function renderList() {
        urlList.innerHTML = '';
        if (savedVideos.length === 0) {
            urlList.innerHTML = `<li class="empty-message">${chrome.i18n.getMessage('statusEmptyList')}</li>`;
            updateButtonState();
            return;
        }

        savedVideos.forEach((video, index) => {
            const li = document.createElement('li');
            li.className = 'video-item';

            // Checkbox
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'video-checkbox';
            checkbox.checked = video.selected !== false; // Default to true unless explicitly false
            checkbox.dataset.index = index;
            checkbox.addEventListener('change', () => {
                video.selected = checkbox.checked;
                saveVideos();
            });

            // Thumbnail
            const img = document.createElement('img');
            img.className = 'video-thumb';
            img.src = video.thumbnail;
            img.onerror = () => { img.src = 'images/icon48.png'; };

            // Info
            const infoDiv = document.createElement('div');
            infoDiv.className = 'video-info';

            const titleDiv = document.createElement('div');
            titleDiv.className = 'video-title';
            titleDiv.textContent = video.title;
            titleDiv.title = video.title;

            const urlDiv = document.createElement('div');
            urlDiv.className = 'video-url';
            urlDiv.textContent = video.url;

            infoDiv.appendChild(titleDiv);
            infoDiv.appendChild(urlDiv);

            li.appendChild(checkbox);
            li.appendChild(img);
            li.appendChild(infoDiv);

            li.addEventListener('click', (e) => {
                if (e.target !== checkbox) {
                    checkbox.checked = !checkbox.checked;
                    video.selected = checkbox.checked;
                    saveVideos();
                }
            });

            urlList.appendChild(li);
        });
        updateButtonState();
    }

    function updateButtonState() {
        const selectedCount = savedVideos.filter(v => v.selected !== false).length;
        if (savedVideos.length === 0) {
            copyBtn.textContent = chrome.i18n.getMessage('copyBtn');
            copyBtn.disabled = true;
        } else {
            copyBtn.textContent = chrome.i18n.getMessage('copyBtnCount', [selectedCount.toString()]);
            copyBtn.disabled = selectedCount === 0;
        }
        // The badge carries the list count now, so the status line stays free
        // for whatever actually just happened.
        countBadge.textContent = savedVideos.length.toString();
        countBadge.title = chrome.i18n.getMessage('statusListCount', [savedVideos.length.toString()]);
    }

    function showProgress(maxCount) {
        progressWrap.hidden = false;
        // Without a limit we have no total to measure against, so the bar
        // animates instead of filling.
        progressWrap.classList.toggle('indeterminate', maxCount <= 0);
        progressBar.style.width = maxCount > 0 ? '0%' : '';
    }

    function updateProgress(count, maxCount) {
        if (maxCount <= 0) return;
        progressBar.style.width = Math.min(100, Math.round((count / maxCount) * 100)) + '%';
    }

    function hideProgress() {
        progressWrap.hidden = true;
        progressWrap.classList.remove('indeterminate');
        progressBar.style.width = '0%';
    }

    // Helper to send message with timeout, better error handling, and AUTO-INJECTION
    async function sendMessageWithRetry(tabId, message, timeoutMs = 5000) {
        const trySend = () => new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => {
                reject(new Error(chrome.i18n.getMessage('timeoutMessage'))); // Localized Timeout
            }, timeoutMs);

            chrome.tabs.sendMessage(tabId, message, (response) => {
                clearTimeout(timeoutId);
                if (chrome.runtime.lastError) {
                    const msg = chrome.runtime.lastError.message;
                    // Standard connection errors
                    if (msg && (msg.includes('Receiving end does not exist') || msg.includes('The message port closed before a response was received') || msg.includes('Could not establish connection'))) {
                        reject(new Error('CONNECTION_LOST'));
                    } else {
                        reject(new Error('Error: ' + (msg || 'Unknown error')));
                    }
                } else {
                    resolve(response);
                }
            });
        });

        try {
            return await trySend();
        } catch (error) {
            if (error.message === 'CONNECTION_LOST') {
                console.log(chrome.i18n.getMessage('connectionLostMessage'));
                // Auto-fix: Inject content script
                try {
                    await chrome.scripting.executeScript({
                        target: { tabId: tabId },
                        files: ['content.js']
                    });

                    // Wait for script to initialize
                    await new Promise(r => setTimeout(r, 200));

                    console.log('Re-injection successful. Retrying message...');
                    return await trySend();
                } catch (injectError) {
                    console.error('Auto-injection failed:', injectError);
                    throw new Error(chrome.i18n.getMessage('connectionFailedMessage'));
                }
            }
            throw error;
        }
    }

    // Scan Logic
    scanBtn.addEventListener('click', async () => {
        if (isScanning) return;
        isScanning = true;
        pendingClear = false;
        scanBtn.disabled = true;
        statusDiv.textContent = chrome.i18n.getMessage('statusScanning');

        try {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tabs[0]?.id) {
                throw new Error(chrome.i18n.getMessage('statusNoTab'));
            }

            // Optional: Check if we are on YouTube (prevent injection on irrelevant pages)
            if (tabs[0].url && !tabs[0].url.includes('youtube.com')) {
                throw new Error(chrome.i18n.getMessage('statusNotYouTube'));
            }

            const response = await sendMessageWithRetry(tabs[0].id, { action: "getURLs" });

            if (pendingClear) {
                statusDiv.textContent = chrome.i18n.getMessage('statusScanCancelled');
                return;
            }

            if (response && response.urls) {
                const newVideos = response.urls;
                let addedCount = 0;

                const normalized = (newVideos.length > 0 && typeof newVideos[0] === 'string')
                    ? newVideos.map(url => ({ url, title: 'Unknown', thumbnail: '' }))
                    : newVideos;

                const knownUrls = new Set(savedVideos.map(sv => sv.url));
                normalized.forEach(v => {
                    if (!knownUrls.has(v.url)) {
                        knownUrls.add(v.url);
                        savedVideos.push({ ...v, selected: true });
                        addedCount++;
                    }
                });

                saveVideos();
                renderList();
                statusDiv.textContent = chrome.i18n.getMessage('statusAddedCount', [addedCount.toString(), savedVideos.length.toString()]);
            } else {
                statusDiv.textContent = chrome.i18n.getMessage('statusNoVideos');
            }

        } catch (error) {
            console.error('Scan failed:', error);
            statusDiv.textContent = error.message;
        } finally {
            isScanning = false;
            scanBtn.disabled = false;
        }
    });

    // Add Single Video Logic
    addThisBtn.addEventListener('click', async () => {
        if (isScanning) return;
        addThisBtn.disabled = true;
        statusDiv.textContent = chrome.i18n.getMessage('statusGettingVideo');

        try {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tabs[0]?.id) return;

            // Use retry logic here too!
            const response = await sendMessageWithRetry(tabs[0].id, { action: "getThisVideo" });

            if (response && response.video) {
                const v = response.video;
                if (!savedVideos.some(sv => sv.url === v.url)) {
                    savedVideos.push({ ...v, selected: true });
                    saveVideos();
                    renderList();
                    statusDiv.textContent = chrome.i18n.getMessage('statusAddedCurVideo');
                } else {
                    statusDiv.textContent = chrome.i18n.getMessage('statusVideoExists');
                }
            } else {
                statusDiv.textContent = chrome.i18n.getMessage('statusNotYouTube');
            }
        } catch (error) {
            console.error('Get video failed:', error);
            statusDiv.textContent = error.message;
        } finally {
            addThisBtn.disabled = false;
        }
    });

    clearBtn.addEventListener('click', () => {
        if (confirm(chrome.i18n.getMessage('confirmClear'))) {
            savedVideos = [];
            if (isScanning) {
                pendingClear = true;
            }
            saveVideos();
            renderList();
        }
    });

    notebookBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: 'https://notebooklm.google.com/' });
    });

    selectAllBtn.addEventListener('click', () => {
        savedVideos.forEach(v => v.selected = true);
        saveVideos();
        renderList();
    });

    deselectAllBtn.addEventListener('click', () => {
        savedVideos.forEach(v => v.selected = false);
        saveVideos();
        renderList();
    });

    copyBtn.addEventListener('click', () => {
        const selectedUrls = savedVideos.filter(v => v.selected !== false).map(v => v.url);
        if (selectedUrls.length === 0) return;

        const textToCopy = selectedUrls.join('\n');
        navigator.clipboard.writeText(textToCopy).then(() => {
            copyBtn.textContent = chrome.i18n.getMessage('copyBtnCopied');
            copyBtn.classList.add('btn-copied');
            setTimeout(() => {
                updateButtonState();
                copyBtn.classList.remove('btn-copied');
            }, 2000);
        }).catch(error => {
            console.error('Copy failed:', error);
            statusDiv.textContent = chrome.i18n.getMessage('statusCopyFailed');
        });
    });

    function formatLimitSuffix(maxCount) {
        return maxCount > 0
            ? chrome.i18n.getMessage('limitSuffixMax', [maxCount.toString()])
            : chrome.i18n.getMessage('limitSuffixUnlimited');
    }

    function clearScrollWatchdog() {
        if (scrollWatchdog !== null) {
            clearTimeout(scrollWatchdog);
            scrollWatchdog = null;
        }
    }

    // The content script reports progress at least once per scroll step. If it
    // goes silent for this long, the tab was navigated away or reloaded and no
    // "scrollComplete" will ever arrive.
    function armScrollWatchdog() {
        clearScrollWatchdog();
        scrollWatchdog = setTimeout(() => {
            finishScrollRun(null, chrome.i18n.getMessage('statusScanInterrupted'));
        }, SCROLL_SILENCE_TIMEOUT);
    }

    // Single exit point for an auto-scroll run: restores the UI and merges the
    // result. Safe to call twice (the watchdog and the result can race).
    function finishScrollRun(result, errorMessage) {
        if (!isScanning) return;

        isScanning = false;
        clearScrollWatchdog();
        hideProgress();
        scrollExtractBtn.style.display = 'inline-block';
        stopBtn.style.display = 'none';
        scanBtn.disabled = false;

        if (errorMessage) {
            statusDiv.textContent = errorMessage;
            renderList();
            return;
        }

        if (pendingClear) {
            statusDiv.textContent = chrome.i18n.getMessage('statusScanCancelled');
            renderList();
            return;
        }

        const foundVideos = (result && result.urls) || [];
        const knownUrls = new Set(savedVideos.map(v => v.url));
        let addedCount = 0;

        foundVideos.forEach(v => {
            if (!knownUrls.has(v.url)) {
                knownUrls.add(v.url);
                savedVideos.push({ ...v, selected: true });
                addedCount++;
            }
        });

        saveVideos();
        renderList();

        if (foundVideos.length === 0) {
            statusDiv.textContent = chrome.i18n.getMessage('statusNoVideos');
            return;
        }

        // Say WHY we stopped: hitting the end of a short page with 10 of the
        // requested 100 videos is a success, not a failure.
        const reasonKey = result.reason === 'limit' ? 'statusScanCompleteLimit'
            : result.reason === 'stopped' ? 'statusScanCompleteStopped'
                : 'statusScanCompleteEnd';

        statusDiv.textContent = chrome.i18n.getMessage(reasonKey, [
            foundVideos.length.toString(),
            addedCount.toString()
        ]);
    }

    // Auto-scroll and extract logic
    scrollExtractBtn.addEventListener('click', async () => {
        if (isScanning) return;
        isScanning = true;
        pendingClear = false;

        // UI toggle: show stop button, hide extract button
        scrollExtractBtn.style.display = 'none';
        stopBtn.style.display = 'inline-block';
        scanBtn.disabled = true;

        const maxCount = parseInt(maxCountInput.value, 10) || 0;
        statusDiv.textContent = chrome.i18n.getMessage('statusScanningStarted', [formatLimitSuffix(maxCount)]);
        showProgress(maxCount);
        urlList.innerHTML = `<li class="empty-message">${chrome.i18n.getMessage('statusScanningWaiting')}</li>`;

        try {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tabs[0]?.id) {
                throw new Error(chrome.i18n.getMessage('statusNoTab'));
            }

            // Optional: Check if we are on YouTube
            if (tabs[0].url && !tabs[0].url.includes('youtube.com')) {
                throw new Error(chrome.i18n.getMessage('statusNotYouTube'));
            }

            armScrollWatchdog();

            // This only acknowledges the request. Scrolling a page to its end
            // takes far longer than any sane message timeout, so the videos
            // arrive later as a "scrollComplete" push.
            const ack = await sendMessageWithRetry(tabs[0].id, {
                action: "startAutoScroll",
                maxCount: maxCount
            });

            if (!ack || (ack.status !== 'started' && ack.status !== 'busy')) {
                throw new Error(chrome.i18n.getMessage('statusScanInterrupted'));
            }
        } catch (error) {
            console.error('Auto-scan failed:', error);
            finishScrollRun(null, error.message);
        }
    });

    // Stop button listener
    stopBtn.addEventListener('click', async () => {
        try {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tabs[0]?.id) {
                chrome.tabs.sendMessage(tabs[0].id, { action: "stopAutoScroll" });
            }
        } catch (e) {
            console.error('Stop failed:', e);
        }
    });

    // Listen for progress and completion messages from the content script
    chrome.runtime.onMessage.addListener((request) => {
        if (request.action === "scrollProgress") {
            if (!isScanning) return;
            armScrollWatchdog();
            const maxCount = parseInt(maxCountInput.value, 10) || 0;
            const limitText = maxCount > 0 ? ` / ${maxCount}` : '';
            statusDiv.textContent = chrome.i18n.getMessage('statusScanningProgress', [request.count.toString(), limitText]);
            updateProgress(request.count, maxCount);
        } else if (request.action === "scrollPaused") {
            if (!isScanning) return;
            armScrollWatchdog();
            statusDiv.textContent = chrome.i18n.getMessage('statusScanningPaused');
        } else if (request.action === "scrollComplete") {
            finishScrollRun(request, null);
        }
    });
});
