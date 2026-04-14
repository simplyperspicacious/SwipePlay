/* ============================================
   SwipePlay — Tinder-Style YouTube Playlist Viewer
   No API key required.
   ============================================ */

'use strict';

// ============================================
// STATE
// ============================================

const STORAGE_KEY = 'swipeplay_playlists';

const state = {
  playlists: [],          // { id, playlistId, originalTitle, customTitle, videoIds, videoCount, addedAt }
  activePlaylist: null,
  currentIndex: 0,
  videoMeta: {},          // { videoId: { title, channel } }
  userInteracted: false,
  ytReady: false,
  player: null,
  isDragging: false,
  renamingId: null,
  loopTarget: 0,
  currentLoopCount: 0,
};

// ============================================
// DOM REFERENCES
// ============================================

const dom = {
  homeView:       () => document.getElementById('home-view'),
  playerView:     () => document.getElementById('player-view'),
  playlistGrid:   () => document.getElementById('playlist-grid'),
  emptyState:     () => document.getElementById('empty-state'),
  addForm:        () => document.getElementById('add-playlist-form'),
  urlInput:       () => document.getElementById('playlist-url-input'),
  addBtn:         () => document.getElementById('add-playlist-btn'),
  loadingInd:     () => document.getElementById('loading-indicator'),
  errorMsg:       () => document.getElementById('error-message'),
  cardStack:      () => document.getElementById('card-stack'),
  playerCounter:  () => document.getElementById('player-counter'),
  btnBack:        () => document.getElementById('btn-back'),
  btnPrev:        () => document.getElementById('btn-prev'),
  btnNext:        () => document.getElementById('btn-next'),
  btnBrowse:      () => document.getElementById('btn-browse'),
  videoListModal: () => document.getElementById('video-list-modal'),
  videoListContainer: () => document.getElementById('video-list-container'),
  btnCloseList:   () => document.getElementById('btn-close-list'),
  renameModal:    () => document.getElementById('rename-modal'),
  renameInput:    () => document.getElementById('rename-input'),
  renameCancel:   () => document.getElementById('rename-cancel'),
  renameConfirm:  () => document.getElementById('rename-confirm'),
  toastContainer: () => document.getElementById('toast-container'),
  // App Settings
  btnSettings:    () => document.getElementById('btn-settings'),
  settingsModal:  () => document.getElementById('settings-modal'),
  settingsClose:  () => document.getElementById('settings-close'),
  settingsSave:   () => document.getElementById('settings-save'),
  apiKeyInput:    () => document.getElementById('api-key-input'),
  // AI Overlay
  aiModal:        () => document.getElementById('ai-summary-modal'),
  aiCloseBtn:     () => document.getElementById('ai-close-btn'),
  aiContentBox:   () => document.getElementById('ai-content-box')
};

// ============================================
// STORAGE
// ============================================

function loadPlaylists() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state.playlists = raw ? JSON.parse(raw) : [];
  } catch {
    state.playlists = [];
  }
}

function savePlaylists() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.playlists));
  } catch {
    // Storage full or blocked
  }
}

// ============================================
// YOUTUBE IFRAME API
// ============================================

// Global callback required by the YouTube IFrame API
window.onYouTubeIframeAPIReady = function () {
  state.ytReady = true;
};

// Dynamically inject the YouTube API script to prevent race conditions
(function loadYouTubeAPI() {
  const tag = document.createElement('script');
  tag.src = 'https://www.youtube.com/iframe_api';
  const firstScriptTag = document.getElementsByTagName('script')[0] || document.head.appendChild(document.createElement('script'));
  firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
})();

function waitForYTReady() {
  return new Promise((resolve) => {
    if (state.ytReady) return resolve();
    const check = setInterval(() => {
      if (state.ytReady) { clearInterval(check); resolve(); }
    }, 100);
  });
}

// ============================================
// PLAYLIST URL PARSING
// ============================================

function extractPlaylistId(url) {
  try {
    const parsed = new URL(url);
    // youtube.com/playlist?list=PLxx or youtube.com/watch?v=xx&list=PLxx
    const list = parsed.searchParams.get('list');
    if (list) return list;
  } catch {
    // Not a valid URL
  }
  // Try raw playlist ID
  if (/^PL[a-zA-Z0-9_-]{16,}$/i.test(url)) return url;
  return null;
}

// ============================================
// FETCH PLAYLIST DATA (KEY-FREE)
// ============================================

async function fetchPlaylistData(playlistId) {
  await waitForYTReady();

  return new Promise((resolve, reject) => {
    // Create a temporary hidden div for the loader player
    const tmpDiv = document.createElement('div');
    tmpDiv.id = 'tmp-loader-' + Date.now();
    tmpDiv.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;';
    document.body.appendChild(tmpDiv);

    let timeoutId;
    let resolved = false;

    const loaderPlayer = new YT.Player(tmpDiv.id, {
      height: '1',
      width: '1',
      playerVars: {
        listType: 'playlist',
        list: playlistId,
        autoplay: 0,
        controls: 0,
        mute: 1,
      },
      events: {
        onReady: function (event) {
          // Cue the playlist — the player will load it
          event.target.cuePlaylist({ list: playlistId, listType: 'playlist' });

          // Poll for the playlist to load
          let pollCount = 0;
          const poll = setInterval(() => {
            pollCount++;
            const videoIds = event.target.getPlaylist();
            if (videoIds && videoIds.length > 0) {
              clearInterval(poll);
              clearTimeout(timeoutId);
              if (!resolved) {
                resolved = true;
                cleanup();
                resolve({ videoIds });
              }
            } else if (pollCount > 60) {
              clearInterval(poll);
              clearTimeout(timeoutId);
              if (!resolved) {
                resolved = true;
                cleanup();
                reject(new Error('Could not load playlist. It may be private or empty.'));
              }
            }
          }, 250);
        },
        onError: function (event) {
          clearTimeout(timeoutId);
          if (!resolved) {
            resolved = true;
            cleanup();
            reject(new Error('Failed to load playlist. Check the URL and try again.'));
          }
        }
      }
    });

    function cleanup() {
      try {
        if (loaderPlayer && loaderPlayer.destroy) loaderPlayer.destroy();
      } catch { /* ignore */ }
      const el = document.getElementById(tmpDiv.id);
      if (el) el.remove();
    }

    timeoutId = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        cleanup();
        reject(new Error('Timed out loading playlist. Try again.'));
      }
    }, 20000);
  });
}

// ============================================
// FETCH VIDEO METADATA VIA NOEMBED
// ============================================

async function fetchVideoMeta(videoId) {
  if (state.videoMeta[videoId]) return state.videoMeta[videoId];

  try {
    const res = await fetch(
      `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
    );
    if (!res.ok) throw new Error('Noembed error');
    const data = await res.json();
    const meta = {
      title: data.title || 'Untitled Video',
      channel: data.author_name || '',
    };
    state.videoMeta[videoId] = meta;
    return meta;
  } catch {
    return { title: 'Video', channel: '' };
  }
}

// Batch-fetch metadata for visible videos
async function prefetchVideoMeta(videoIds) {
  const promises = videoIds.map((id) => fetchVideoMeta(id));
  await Promise.allSettled(promises);
}

// ============================================
// THUMBNAIL HELPER
// ============================================

function getThumbnailUrl(videoId) {
  return `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
}

// ============================================
// TOAST NOTIFICATIONS
// ============================================

function showToast(message, duration = 2500) {
  const container = dom.toastContainer();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('exit');
    toast.addEventListener('animationend', () => toast.remove());
  }, duration);
}

// ============================================
// UI — HOME VIEW
// ============================================

function renderHome() {
  const grid = dom.playlistGrid();
  const empty = dom.emptyState();

  if (state.playlists.length === 0) {
    empty.style.display = 'flex';
    grid.innerHTML = '';
    return;
  }

  empty.style.display = 'none';
  grid.innerHTML = '';

  state.playlists.forEach((pl, index) => {
    const card = document.createElement('div');
    card.className = 'playlist-card';
    card.style.animationDelay = `${index * 60}ms`;
    card.setAttribute('data-id', pl.id);

    const thumbVideoId = pl.videoIds && pl.videoIds[0] ? pl.videoIds[0] : '';
    const thumbUrl = thumbVideoId ? getThumbnailUrl(thumbVideoId) : '';
    const displayTitle = pl.customTitle || pl.originalTitle || 'Untitled Playlist';
    const videoCount = pl.videoCount || (pl.videoIds ? pl.videoIds.length : 0);
    const resumeText = pl.currentIndex > 0 ? `Resumes at ${pl.currentIndex + 1} / ${videoCount}` : `${videoCount} video${videoCount !== 1 ? 's' : ''}`;

    card.innerHTML = `
      <div class="playlist-card-thumb">
        ${thumbUrl ? `<img src="${thumbUrl}" alt="${sanitize(displayTitle)}" loading="lazy">` : ''}
        <span class="video-count-badge">${resumeText}</span>
      </div>
      <div class="playlist-card-info">
        <div class="playlist-card-title">${sanitize(displayTitle)}</div>
        <div class="playlist-card-meta">${pl.originalTitle && pl.customTitle ? sanitize(pl.originalTitle) : ''}</div>
      </div>
      <div class="playlist-card-actions">
        <button class="btn-rename" data-id="${pl.id}" aria-label="Rename playlist">Rename</button>
        <button class="btn-delete" data-id="${pl.id}" aria-label="Delete playlist">Remove</button>
      </div>
    `;

    // Click on card (not on buttons) to open player
    card.addEventListener('click', (e) => {
      if (e.target.closest('.playlist-card-actions')) return;
      openPlayer(pl.id);
    });

    grid.appendChild(card);
  });

  // Bind action buttons
  grid.querySelectorAll('.btn-rename').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openRenameModal(btn.dataset.id);
    });
  });

  grid.querySelectorAll('.btn-delete').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removePlaylist(btn.dataset.id);
    });
  });
}

function sanitize(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ============================================
// PLAYLIST MANAGEMENT
// ============================================

async function addPlaylist(url) {
  const playlistId = extractPlaylistId(url);
  if (!playlistId) {
    showError('Invalid YouTube playlist URL.');
    return;
  }

  // Check duplicate
  if (state.playlists.some((p) => p.playlistId === playlistId)) {
    showError('This playlist is already added.');
    return;
  }

  showLoading(true);
  clearError();

  try {
    const data = await fetchPlaylistData(playlistId);
    const videoIds = data.videoIds;

    // Fetch first video title for playlist naming
    let originalTitle = 'YouTube Playlist';
    try {
      const meta = await fetchVideoMeta(videoIds[0]);
      originalTitle = meta.channel ? `Playlist by ${meta.channel}` : 'YouTube Playlist';
    } catch { /* use default */ }

    const playlist = {
      id: generateId(),
      playlistId,
      originalTitle,
      customTitle: '',
      videoIds,
      videoCount: videoIds.length,
      addedAt: Date.now(),
    };

    state.playlists.unshift(playlist);
    savePlaylists();
    renderHome();
    showToast(`Playlist added — ${videoIds.length} videos`);
    dom.urlInput().value = '';

    // Prefetch metadata for first few videos in background
    prefetchVideoMeta(videoIds.slice(0, 5));
  } catch (err) {
    showError(err.message || 'Failed to load playlist.');
  } finally {
    showLoading(false);
  }
}

function removePlaylist(id) {
  state.playlists = state.playlists.filter((p) => p.id !== id);
  savePlaylists();
  renderHome();
  showToast('Playlist removed');
}

function renamePlaylist(id, newName) {
  const pl = state.playlists.find((p) => p.id === id);
  if (pl) {
    pl.customTitle = newName.trim();
    savePlaylists();
    renderHome();
    showToast('Playlist renamed');
  }
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ============================================
// UI HELPERS
// ============================================

function showLoading(show) {
  dom.loadingInd().classList.toggle('visible', show);
  dom.addBtn().disabled = show;
}

function showError(msg) {
  const el = dom.errorMsg();
  el.textContent = msg;
  el.classList.add('visible');
}

function clearError() {
  const el = dom.errorMsg();
  el.textContent = '';
  el.classList.remove('visible');
}

// ============================================
// RENAME MODAL
// ============================================

function openRenameModal(id) {
  state.renamingId = id;
  const pl = state.playlists.find((p) => p.id === id);
  const input = dom.renameInput();
  input.value = pl.customTitle || pl.originalTitle || '';
  dom.renameModal().classList.add('active');
  setTimeout(() => input.focus(), 100);
}

function closeRenameModal() {
  state.renamingId = null;
  dom.renameModal().classList.remove('active');
}

// ============================================
// PLAYER VIEW
// ============================================

function switchView(showPlayer) {
  const home = dom.homeView();
  const player = dom.playerView();

  if (showPlayer) {
    home.classList.remove('active');
    player.classList.add('active');
    document.body.classList.add('no-scroll');
  } else {
    player.classList.remove('active');
    home.classList.add('active');
    document.body.classList.remove('no-scroll');
  }
}

async function openPlayer(playlistId) {
  const pl = state.playlists.find((p) => p.id === playlistId);
  if (!pl || !pl.videoIds || pl.videoIds.length === 0) return;

  state.activePlaylist = pl;
  state.currentIndex = pl.currentIndex || 0;
  state.userInteracted = false;
  state.loopTarget = 0;
  state.currentLoopCount = 0;

  switchView(true);
  updateCounter();
  await buildCardStack();
}

function closePlayer() {
  evaluateWatchThreshold();
  destroyPlayer();
  state.activePlaylist = null;
  state.currentIndex = 0;
  state.loopTarget = 0;
  state.currentLoopCount = 0;
  dom.cardStack().innerHTML = '';
  renderHome(); // Re-render to update resume badges
  switchView(false);
}

function updateCounter() {
  if (!state.activePlaylist) return;
  const total = state.activePlaylist.videoIds.length;
  dom.playerCounter().textContent = `${state.currentIndex + 1} / ${total}`;
  updateNavButtons();
}

function updateNavButtons() {
  if (!state.activePlaylist) return;
  const total = state.activePlaylist.videoIds.length;
  const prevBtn = dom.btnPrev();
  const nextBtn = dom.btnNext();

  if (prevBtn) {
    prevBtn.style.visibility = state.currentIndex === 0 ? 'hidden' : 'visible';
    prevBtn.style.opacity = state.currentIndex === 0 ? '0' : '1';
  }
  if (nextBtn) {
    nextBtn.style.visibility = state.currentIndex >= total - 1 ? 'hidden' : 'visible';
    nextBtn.style.opacity = state.currentIndex >= total - 1 ? '0' : '1';
  }
}

// ============================================
// CARD STACK
// ============================================

async function buildCardStack() {
  const stack = dom.cardStack();
  stack.innerHTML = '';

  const pl = state.activePlaylist;
  if (!pl) return;

  const total = pl.videoIds.length;
  const indicesToShow = [];

  // Show current, next, and one behind
  for (let offset = 2; offset >= 0; offset--) {
    const idx = state.currentIndex + offset;
    if (idx < total) indicesToShow.push(idx);
  }

  // Prefetch meta for current + next few
  const metaIds = pl.videoIds.slice(state.currentIndex, state.currentIndex + 5);
  prefetchVideoMeta(metaIds);

  for (const idx of indicesToShow) {
    const videoId = pl.videoIds[idx];
    const card = createCard(videoId, idx);

    if (idx === state.currentIndex) {
      card.classList.add('active');
      setupSwipeHandlers(card);
    } else if (idx === state.currentIndex + 1) {
      card.classList.add('next');
    } else {
      card.classList.add('behind');
    }

    stack.appendChild(card);
  }

  // Load player for active card
  await loadPlayerForCard(state.currentIndex);
}

function createCard(videoId, index) {
  const card = document.createElement('div');
  card.className = 'swipe-card';
  card.setAttribute('data-index', index);
  card.setAttribute('data-video-id', videoId);

  card.innerHTML = `
    <div class="video-player-container">
      <div class="video-iframe-wrap" id="player-wrap-${index}">
        <img src="${getThumbnailUrl(videoId)}" alt="" style="width:100%;height:100%;object-fit:cover;">
      </div>
    </div>
    <div class="swipe-overlay" aria-label="Swipe to change video">
      <div class="video-info-overlay">
        <div class="video-info-title" id="video-title-${index}">Loading…</div>
        <div class="video-info-channel" id="video-channel-${index}"></div>
        <div class="action-row" style="display:flex; gap:8px; align-items:center; margin-top:8px;">
          <button class="btn-insights" onclick="openAISummary('${videoId}')">✨ Insights</button>
          <div class="loop-inline-container" id="loop-container-${index}" style="display:flex; gap:6px; z-index:20; align-items:center;">
            <button class="btn-loop-inline" onclick="toggleLoop()" id="loop-btn-${index}" aria-label="Repeat this video">
              <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/>
              </svg>
              <span class="loop-btn-label" id="loop-label-${index}">Repeat</span>
            </button>
            <div class="loop-counter-pill" id="loop-pill-${index}" style="display:none;">
              <button class="loop-stepper-btn" onclick="decrementLoop(event)" aria-label="Decrease">−</button>
              <div class="stepper-value-wrap" onclick="focusLoopInput(event)">
                <span class="loop-display" id="loop-display-${index}">2</span>
                <input type="number" id="loop-input-${index}" class="loop-stepper-input" min="1" value="2"
                  style="display:none;" onblur="commitLoopInput(this)" 
                  onkeydown="if(event.key==='Enter'){this.blur();}">
              </div>
              <button class="loop-stepper-btn" onclick="incrementLoop(event)" aria-label="Increase">+</button>
            </div>
          </div>
        </div>
        <div class="drag-handle-container">
          <div class="drag-handle"></div>
        </div>
      </div>
    </div>
    <div class="swipe-indicator left">Prev</div>
    <div class="swipe-indicator right">Next</div>
  `;

  // Load title async
  fetchVideoMeta(videoId).then((meta) => {
    const titleEl = card.querySelector(`#video-title-${index}`);
    const chanEl = card.querySelector(`#video-channel-${index}`);
    if (titleEl) titleEl.textContent = meta.title;
    if (chanEl) chanEl.textContent = meta.channel;
  });

  return card;
}

// loopTarget: 0 = off, -1 = infinite, >0 = custom count
// Loop states: 'off' | 'infinite' | 'custom'
// currentLoopCount = which play # we are currently on (1-indexed)
window.toggleLoop = function() {
  if (state.loopTarget === 0) {
    // OFF → INFINITE: just highlight the icon, loop forever
    state.loopTarget = -1;
    state.currentLoopCount = 0;
  } else if (state.loopTarget === -1) {
    // INFINITE → CUSTOM: show the pill, default to 2 reps
    // The video is already playing right now = that's play #1
    state.loopTarget = 2;
    state.currentLoopCount = 1;
  } else {
    // CUSTOM → OFF: turn everything off
    state.loopTarget = 0;
    state.currentLoopCount = 0;
  }
  updateLoopUI();
};

window.incrementLoop = function(e) {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  if (state.loopTarget > 0) {
    state.loopTarget++;
    updateLoopUI();
  }
};

window.decrementLoop = function(e) {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  if (state.loopTarget > 1 && state.loopTarget > state.currentLoopCount) {
    // Only allow decrement if new target won't be below current play
    state.loopTarget--;
    updateLoopUI();
  }
};

window.focusLoopInput = function(e) {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  const display = document.getElementById(`loop-display-${state.currentIndex}`);
  const input = document.getElementById(`loop-input-${state.currentIndex}`);
  if (!display || !input) return;
  display.style.display = 'none';
  input.style.display = 'block';
  input.value = state.loopTarget > 0 ? state.loopTarget : '';
  input.focus();
  input.select();
};

window.commitLoopInput = function(el) {
  const parsed = parseInt(el.value, 10);
  if (!isNaN(parsed) && parsed >= 1) {
    // Don't allow setting target below current play count
    state.loopTarget = Math.max(parsed, state.currentLoopCount);
  }
  el.style.display = 'none';
  const display = document.getElementById(`loop-display-${state.currentIndex}`);
  if (display) display.style.display = '';
  updateLoopUI();
};

function updateLoopUI() {
  const btn = document.getElementById(`loop-btn-${state.currentIndex}`);
  const pill = document.getElementById(`loop-pill-${state.currentIndex}`);
  const display = document.getElementById(`loop-display-${state.currentIndex}`);
  const label = document.getElementById(`loop-label-${state.currentIndex}`);
  if (!btn || !pill) return;

  if (state.loopTarget === 0) {
    // OFF
    btn.classList.remove('active');
    pill.style.display = 'none';
    if (label) label.textContent = 'Repeat';
  } else if (state.loopTarget === -1) {
    // INFINITE — icon highlighted, no pill, label says "On"
    btn.classList.add('active');
    pill.style.display = 'none';
    if (label) label.textContent = 'Repeating';
  } else {
    // CUSTOM — icon highlighted, pill visible with counter
    btn.classList.add('active');
    if (pill.style.display === 'none') {
      pill.style.display = 'flex';
      pill.classList.remove('pop');
      void pill.offsetWidth;
      pill.classList.add('pop');
    }
    // Show human-readable progress on the button label
    if (label) {
      label.textContent = `Playing ${state.currentLoopCount} of ${state.loopTarget}`;
    }
    // Show just the target number in the stepper pill
    if (display) {
      display.textContent = state.loopTarget;
    }
  }
}

// ============================================
// YOUTUBE PLAYER MANAGEMENT
// ============================================

async function loadPlayerForCard(index) {
  await waitForYTReady();
  destroyPlayer();

  const pl = state.activePlaylist;
  if (!pl || index >= pl.videoIds.length) return;

  const videoId = pl.videoIds[index];
  const wrapId = `player-wrap-${index}`;
  const wrap = document.getElementById(wrapId);
  if (!wrap) return;

  // Clear thumbnail
  wrap.innerHTML = '';

  // Create player div
  const playerDiv = document.createElement('div');
  playerDiv.id = `yt-player-${index}`;
  wrap.appendChild(playerDiv);

  state.player = new YT.Player(playerDiv.id, {
    videoId: videoId,
    width: '100%',
    height: '100%',
    playerVars: {
      autoplay: 1,
      mute: state.userInteracted ? 0 : 1,
      controls: 1,
      modestbranding: 1,
      rel: 0,
      fs: 1,
      playsinline: 1,
      iv_load_policy: 3,   // hide annotations
      cc_load_policy: 0,
    },
    events: {
      onReady: (event) => {
        event.target.playVideo();
      },
      onStateChange: (event) => {
        // When video ends, handle loop logic or auto-advance
        if (event.data === YT.PlayerState.ENDED) {
          markVideoWatched(state.currentIndex);

          if (state.loopTarget !== 0) {
            if (state.loopTarget === -1) {
              // Infinite: just replay silently
              state.player.seekTo(0);
              state.player.playVideo();
              return;
            } else {
              // Custom count: check if we've completed all plays
              if (state.currentLoopCount < state.loopTarget) {
                // Not done yet — move to next play
                state.currentLoopCount++;
                updateLoopUI();
                state.player.seekTo(0);
                state.player.playVideo();
                return;
              } else {
                // All plays completed, reset and advance
                state.loopTarget = 0;
                state.currentLoopCount = 0;
                updateLoopUI();
              }
            }
          }

          navigateNext();
        }
      },
      onError: (event) => {
        // Skip errored videos
        console.warn('Player error for video', videoId, 'code:', event.data);
        if (state.currentIndex < pl.videoIds.length - 1) {
          setTimeout(() => navigateNext(), 500);
        }
      }
    }
  });
}

function destroyPlayer() {
  if (state.player) {
    try {
      state.player.stopVideo();
      state.player.destroy();
    } catch { /* ignore */ }
    state.player = null;
  }
}

// ============================================
// SWIPE HANDLING
// ============================================

function setupSwipeHandlers(card) {
  const overlay = card.querySelector('.swipe-overlay');
  if (!overlay) return;

  let startX = 0;
  let startY = 0;
  let currentX = 0;
  let isDragging = false;
  let hasMoved = false;

  const SWIPE_THRESHOLD = card.offsetWidth * 0.28;

  function onStart(e) {
    // Abort if targeting interactive buttons/pills to prevent interference
    if (e.target.closest('button') || e.target.closest('.loop-counter-pill')) {
      return;
    }
    
    const touch = e.touches ? e.touches[0] : e;
    startX = touch.clientX;
    startY = touch.clientY;
    currentX = 0;
    isDragging = true;
    hasMoved = false;
    card.classList.add('swiping');

    // Mark user interaction for unmuting
    if (!state.userInteracted) {
      state.userInteracted = true;
      if (state.player && state.player.unMute) {
        try {
          state.player.unMute();
          state.player.setVolume(100);
        } catch { /* ignore */ }
      }
    }
  }

  function onMove(e) {
    if (!isDragging) return;
    const touch = e.touches ? e.touches[0] : e;
    currentX = touch.clientX - startX;
    const currentY = touch.clientY - startY;

    // If vertical movement is dominant, don't hijack scroll
    if (!hasMoved && Math.abs(currentY) > Math.abs(currentX)) {
      isDragging = false;
      card.classList.remove('swiping');
      return;
    }

    hasMoved = true;
    if (e.cancelable) e.preventDefault();

    // Check boundaries for strict lock
    const pl = state.activePlaylist;
    let effectiveX = currentX;
    
    if (pl) {
      if (currentX > 0 && state.currentIndex === 0) {
        effectiveX = 0; // STRICT lock right on first video
      } else if (currentX < 0 && state.currentIndex === pl.videoIds.length - 1) {
        effectiveX = 0; // STRICT lock left on last video
      }
    }

    const rotation = effectiveX * 0.06;
    card.style.transform = `translateX(${effectiveX}px) rotate(${rotation}deg)`;

    // Show swipe indicators
    const leftInd = card.querySelector('.swipe-indicator.left');
    const rightInd = card.querySelector('.swipe-indicator.right');
    if (leftInd) leftInd.style.opacity = currentX < -40 && state.currentIndex < (pl ? pl.videoIds.length - 1 : 0) ? Math.min(1, (Math.abs(currentX) - 40) / 80) : 0;
    if (rightInd) rightInd.style.opacity = currentX > 40 && state.currentIndex > 0 ? Math.min(1, (currentX - 40) / 80) : 0;
  }

  function onEnd(e) {
    if (!isDragging && !hasMoved) return;
    isDragging = false;
    card.classList.remove('swiping');

    // Reset indicators
    const leftInd = card.querySelector('.swipe-indicator.left');
    const rightInd = card.querySelector('.swipe-indicator.right');
    if (leftInd) leftInd.style.opacity = 0;
    if (rightInd) rightInd.style.opacity = 0;

    if (Math.abs(currentX) > SWIPE_THRESHOLD) {
      const pl = state.activePlaylist;
      // Complete the swipe
      if (currentX > 0) { // Dragged Right
        if (pl && state.currentIndex === 0) {
          card.style.transform = ''; // Spring back
          return;
        }
        card.classList.add('exit-right');
        navigatePrev(); // Right means Previous (Like Tinder's Like / Back)
      } else { // Dragged Left
        if (pl && state.currentIndex === pl.videoIds.length - 1) {
          card.style.transform = ''; // Spring back
          return;
        }
        card.classList.add('exit-left');
        navigateNext(); // Left means Next
      }
    } else {
      // Spring back
      card.style.transform = '';
    }
  }

  overlay.addEventListener('mousedown', onStart, { passive: true });
  overlay.addEventListener('touchstart', onStart, { passive: true });
  window.addEventListener('mousemove', onMove, { passive: false });
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('mouseup', onEnd, { passive: true });
  window.addEventListener('touchend', onEnd, { passive: true });

  // Store cleanup ref
  card._swipeCleanup = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('mouseup', onEnd);
    window.removeEventListener('touchend', onEnd);
  };
}

// ============================================
// PROGRESS TRACKING
// ============================================

function markVideoWatched(index) {
  const pl = state.activePlaylist;
  if (!pl || index >= pl.videoIds.length) return;
  
  if (!pl.watchedVideoIds) pl.watchedVideoIds = [];
  
  const videoId = pl.videoIds[index];
  if (!pl.watchedVideoIds.includes(videoId)) {
    pl.watchedVideoIds.push(videoId);
    savePlaylists();
  }
}

function evaluateWatchThreshold() {
  if (state.player && state.player.getCurrentTime && state.player.getDuration) {
    try {
      const current = state.player.getCurrentTime();
      const total = state.player.getDuration();
      // Mark watched if they watched more than 85%
      if (total > 0 && (current / total) > 0.85) {
        markVideoWatched(state.currentIndex);
      }
    } catch { /* ignore if player not ready */ }
  }
}

// ============================================
// NAVIGATION
// ============================================

function saveCurrentIndex() {
  if (state.activePlaylist) {
    state.activePlaylist.currentIndex = state.currentIndex;
    savePlaylists();
  }
}

function navigateNext() {
  evaluateWatchThreshold();
  const pl = state.activePlaylist;
  if (!pl) return;

  if (state.currentIndex < pl.videoIds.length - 1) {
    state.currentIndex++;
    state.loopTarget = 0;
    state.currentLoopCount = 0;
    saveCurrentIndex();
    updateCounter();
    rebuildCards();
  } else {
    showToast('End of playlist');
  }
}

function navigatePrev() {
  evaluateWatchThreshold();
  if (state.currentIndex > 0) {
    state.currentIndex--;
    state.loopTarget = 0;
    state.currentLoopCount = 0;
    saveCurrentIndex();
    updateCounter();
    rebuildCards();
  } else {
    showToast('Beginning of playlist');
  }
}

function rebuildCards() {
  // Clean up old swipe handlers
  const oldCards = dom.cardStack().querySelectorAll('.swipe-card');
  oldCards.forEach((c) => {
    if (c._swipeCleanup) c._swipeCleanup();
  });

  buildCardStack();
}

// ============================================
// VIDEO LIST BROWSER WITH LAZY LOADING
// ============================================

let listObserver = null;

function openVideoList() {
  const modal = dom.videoListModal();
  const container = dom.videoListContainer();
  const pl = state.activePlaylist;
  
  if (!pl) return;

  container.innerHTML = '';
  
  // Setup IntersectionObserver for throttling metadata fetching
  if (listObserver) listObserver.disconnect();
  listObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const item = entry.target;
        const videoId = item.dataset.videoId;
        
        fetchVideoMeta(videoId).then(meta => {
          const titleEl = item.querySelector('.list-video-title');
          const channelEl = item.querySelector('.list-video-channel');
          if (titleEl) {
            titleEl.textContent = meta.title;
            titleEl.classList.remove('skeleton');
          }
          if (channelEl) {
            channelEl.textContent = meta.channel;
            channelEl.classList.remove('skeleton');
          }
        });
        
        // Stop tracking once fetched
        listObserver.unobserve(item);
      }
    });
  }, { root: container, rootMargin: '300px' });
  
  pl.videoIds.forEach((id, i) => {
    const item = document.createElement('div');
    item.className = 'list-video-item';
    item.dataset.videoId = id;
    
    const isWatched = pl.watchedVideoIds && pl.watchedVideoIds.includes(id);
    if (i === state.currentIndex) item.classList.add('playing-now');
    if (isWatched) item.classList.add('watched');
    
    const watchedBadge = isWatched ? `<div class="watched-badge"><svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>Watched</div>` : '';
    
    item.innerHTML = `
      <div class="list-video-thumb" style="background-image: url('https://img.youtube.com/vi/${id}/mqdefault.jpg')">
        ${watchedBadge}
        <div class="list-video-index">${i + 1}</div>
      </div>
      <div class="list-video-info">
        <div class="list-video-title skeleton">Loading Title...</div>
        <div class="list-video-channel skeleton">Channel</div>
      </div>
    `;
    
    item.addEventListener('click', () => {
      closeVideoList();
      if (state.currentIndex !== i) {
        state.currentIndex = i;
        state.loopTarget = 0;
        state.currentLoopCount = 0;
        saveCurrentIndex();
        updateCounter();
        rebuildCards();
      }
    });
    
    container.appendChild(item);
    listObserver.observe(item);
  });
  
  modal.classList.add('active');
  
  // Auto-scroll to the currently playing video
  setTimeout(() => {
    const activeItem = container.querySelector('.playing-now');
    if (activeItem) activeItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 50);
}

function closeVideoList() {
  dom.videoListModal().classList.remove('active');
  if (listObserver) {
    listObserver.disconnect();
    listObserver = null;
  }
}

// ============================================
// EVENT LISTENERS
// ============================================

function init() {
  loadPlaylists();
  renderHome();

  // Add playlist form
  dom.addForm().addEventListener('submit', (e) => {
    e.preventDefault();
    const url = dom.urlInput().value.trim();
    if (url) addPlaylist(url);
  });

  // Back button
  dom.btnBack().addEventListener('click', closePlayer);

  // Swipe nav buttons
  dom.btnPrev().addEventListener('click', navigatePrev);
  dom.btnNext().addEventListener('click', navigateNext);
  
  // Video List buttons
  dom.btnBrowse().addEventListener('click', openVideoList);
  dom.btnCloseList().addEventListener('click', closeVideoList);
  dom.videoListModal().addEventListener('click', (e) => {
    if (e.target === dom.videoListModal()) closeVideoList();
  });

  // Settings modal
  dom.btnSettings().addEventListener('click', () => {
    dom.apiKeyInput().value = localStorage.getItem('gemini_api_key') || '';
    dom.settingsModal().classList.add('active');
  });
  dom.settingsClose().addEventListener('click', () => {
    dom.settingsModal().classList.remove('active');
  });
  dom.settingsSave().addEventListener('click', () => {
    const key = dom.apiKeyInput().value.trim();
    if (key) {
      localStorage.setItem('gemini_api_key', key);
      showToast('API Key saved securely to device offline.');
    } else {
      localStorage.removeItem('gemini_api_key');
      showToast('API Key removed.');
    }
    dom.settingsModal().classList.remove('active');
  });

  // AI Modal
  dom.aiCloseBtn().addEventListener('click', () => {
    dom.aiModal().classList.remove('active');
  });

  // Rename modal
  dom.renameCancel().addEventListener('click', closeRenameModal);
  dom.renameConfirm().addEventListener('click', () => {
    if (state.renamingId) {
      renamePlaylist(state.renamingId, dom.renameInput().value);
    }
    closeRenameModal();
  });
  dom.renameInput().addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      dom.renameConfirm().click();
    }
  });

  // Close modal on overlay click
  dom.renameModal().addEventListener('click', (e) => {
    if (e.target === dom.renameModal()) closeRenameModal();
  });

  // Keyboard navigation in player
  document.addEventListener('keydown', (e) => {
    if (!state.activePlaylist) return;
    if (e.key === 'ArrowRight') navigateNext();
    else if (e.key === 'ArrowLeft') navigatePrev();
    else if (e.key === 'Escape') closePlayer();
  });

  // Track user interaction globally
  document.addEventListener('click', () => {
    state.userInteracted = true;
  }, { once: true });
}

// ============================================
// EXECUTIVE SECRETARY AI PIPELINE
// ============================================

window.openAISummary = async function(videoId) {
  const apiKey = localStorage.getItem('gemini_api_key');
  if (!apiKey) {
    showToast('Please enter your Gemini API Key in Settings first.');
    dom.settingsModal().classList.add('active');
    return;
  }

  const aiBox = dom.aiContentBox();
  dom.aiModal().classList.add('active');

  // ── Transcript fetch: own Vercel API first, CORS-proxy fallback for local dev ──
  async function fetchTranscript(vid) {

    // 1. Try our own Vercel serverless endpoint first (production path — zero rate limits)
    try {
      const res = await fetch(`/api/transcript?id=${vid}`, { signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const data = await res.json();
        if (data.text?.length > 80) {
          console.log('[SwipePlay] Transcript via Vercel proxy, length:', data.text.length);
          return data.text;
        }
      }
    } catch (e) {
      console.warn('[SwipePlay] Vercel proxy unreachable:', e.message);
    }

    // 2. Fallback: scrape YouTube page via public CORS proxies
    console.log('[SwipePlay] Attempting CORS proxy fallback...');
    const ytPageUrl = `https://www.youtube.com/watch?v=${vid}`;
    const proxies = [
      { url: `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(ytPageUrl)}`, raw: true },
      { url: `https://api.allorigins.win/get?url=${encodeURIComponent(ytPageUrl)}`, raw: false },
    ];

    let pageHtml = null;
    for (const proxy of proxies) {
      try {
        const res = await fetch(proxy.url, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) continue;
        pageHtml = proxy.raw ? await res.text() : (await res.json()).contents;
        if (pageHtml?.length > 5000) break;
      } catch (_) {}
    }
    if (!pageHtml) return null;

    // Parse ytInitialPlayerResponse
    const marker = 'ytInitialPlayerResponse = ';
    const markerIdx = pageHtml.indexOf(marker);
    if (markerIdx === -1) return null;
    const jsonStart = markerIdx + marker.length;
    let jsonEnd = -1;
    for (const end of ['};var ', '};\n\nvar ', '};(function', '};\n\n//']) {
      const idx = pageHtml.indexOf(end, jsonStart);
      if (idx !== -1 && (jsonEnd === -1 || idx < jsonEnd)) jsonEnd = idx + 1;
    }
    if (jsonEnd === -1) jsonEnd = pageHtml.indexOf(';</script>', jsonStart);
    if (jsonEnd === -1) return null;

    try {
      const playerResponse = JSON.parse(pageHtml.substring(jsonStart, jsonEnd));
      const captionTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!captionTracks?.length) return null;

      const track = captionTracks.find(t => t.languageCode === 'en' && !t.kind) ||
                    captionTracks.find(t => t.languageCode?.startsWith('en')) ||
                    captionTracks[0];

      const captionUrl = track.baseUrl + '&fmt=json3';
      for (const proxy of proxies) {
        try {
          const capUrl = proxy.raw
            ? `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(captionUrl)}`
            : `https://api.allorigins.win/get?url=${encodeURIComponent(captionUrl)}`;
          const res = await fetch(capUrl, { signal: AbortSignal.timeout(10000) });
          if (!res.ok) continue;
          const captionData = proxy.raw ? await res.json() : JSON.parse((await res.json()).contents);
          const text = captionData.events?.filter(e => e.segs)
            .map(e => e.segs.map(s => s.utf8 ?? '').join('')).join(' ')
            .replace(/\n/g, ' ').trim();
          if (text?.length > 80) return text;
        } catch (_) {}
      }
    } catch (e) { return null; }
    return null;
  }

  try {
    aiBox.innerHTML = '<div class="spinner" style="margin:20px auto;"></div><p style="text-align:center;">Fetching captions...</p>';
    const transcript = await fetchTranscript(videoId);

    if (!transcript) {
      aiBox.innerHTML = `
        <div style="text-align:center;">
          <p style="font-size:2rem; margin-bottom:12px;">🔇</p>
          <p style="color:var(--text-primary); font-weight:bold; margin-bottom:8px;">No Captions Available</p>
          <p style="color:var(--text-secondary); font-size:14px;">The Secretary refuses to speculate without a transcript.</p>
        </div>
      `;
      return;
    }

    const prompt = `You are the ruthless Chief of Staff to a billionaire whose time is worth $10,000/hour. Your job: analyze the EXACT transcript below and extract ROI.

CRITICAL RULES:
- Base your entire analysis ONLY on the transcript provided below. Do NOT use any prior knowledge or training data.
- If the topic is not directly actionable for a high-performance executive, rate it Low ROI.
- Do not hallucinate insights not present in the text.

If the content is educational, technical, or business-related, output EXACTLY this format:
**VERDICT:** [High/Medium/Low ROI — one sentence based solely on transcript content].
\u2022 [Key insight #1 — verbatim from transcript, no invention]
\u2022 [Key insight #2 — verbatim from transcript, no invention]
\u2022 [Key insight #3 — verbatim from transcript, no invention]

If it is music, ASMR, or entertainment, output EXACTLY:
**VERDICT:** Entertainment.
\u2022 Enjoy the break.

Start immediately with **VERDICT:**. Zero preamble.

Transcript:
${transcript.substring(0, 14000)}`;

    aiBox.innerHTML = '<div class="spinner" style="margin:20px auto;"></div><p style="text-align:center;">Synthesizing Executive Summary...</p>';

    // Fast text-only Gemini call (transcript already embedded in prompt)
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
    const geminiRes = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 512
        },
        // Disable 2.5 Flash's built-in thinking mode — it adds 30+ seconds for no benefit here
        thinkingConfig: { thinkingBudget: 0 }
      })
    });

    if (!geminiRes.ok) {
        const errorData = await geminiRes.json().catch(() => ({}));
        throw new Error(`Gemini API Error: ${errorData?.error?.message || 'Invalid API Key or Rate Limit'}`);
    }
    const geminiData = await geminiRes.json();
    let resultText = geminiData.candidates[0].content.parts[0].text;

    // Fast Markdown Parser string transform
    resultText = resultText.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    const lines = resultText.split('\n');
    let htmlContent = '';
    let inList = false;

    lines.forEach(line => {
      line = line.trim();
      if (!line) return;
      if (line.startsWith('•') || line.startsWith('-') || line.startsWith('*')) {
        if (!inList) { htmlContent += '<ul>'; inList = true; }
        htmlContent += `<li>${line.substring(1).trim()}</li>`;
      } else {
        if (inList) { htmlContent += '</ul>'; inList = false; }
        htmlContent += `<p>${line}</p>`;
      }
    });
    if (inList) htmlContent += '</ul>';

    aiBox.innerHTML = htmlContent;

  } catch (err) {
    console.error('Billionaire Secretary Pipeline Failure:', err);
    aiBox.innerHTML = `
      <div style="text-align:center;">
        <svg viewBox="0 0 24 24" width="48" height="48" fill="var(--destructive)" style="margin-bottom:12px;"><path d="M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z"/></svg>
        <p style="color:var(--text-primary); font-weight:bold; margin-bottom:8px;">Chief of Staff Offline</p>
        <p style="color:var(--text-secondary); font-size:14px;">${err.message}</p>
        <p style="color:var(--text-secondary); font-size:12px; margin-top:20px;">Open browser console for full stack trace.</p>
      </div>
    `;
  }
};

// ============================================
// BOOT
// ============================================

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
