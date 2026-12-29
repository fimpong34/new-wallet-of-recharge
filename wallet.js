/* ======== PAGE NAVIGATION ======== */
function showPage(pageId) {
  ["rewardsPage", "exchangePage", "transferPage", "toolboxPage", "donePage"].forEach((id) => {
    const page = el(id);
    if (!page) return;
    page.classList.remove("hidden");
    page.classList.toggle("active", id === pageId);
  });
}

let selectedExchangeUsd = 5;

function getCurrentRewardBalance() {
  return Math.max(0, parseLooseNumber(settings.availableRewards, 0) - state.totals.out);
}

function updateExchangeSummary() {
  const custom = el('customExchangeField') && !el('customExchangeField').classList.contains('hidden');
  const amount = custom ? Number(el('customExchangeAmount').value) || 0 : selectedExchangeUsd;
  const coins = Math.floor(amount * 100);
  if (el('exchangeUsdSummary')) el('exchangeUsdSummary').textContent = 'USD ' + toMoney(amount);
  if (el('exchangeCoinSummary')) el('exchangeCoinSummary').textContent = coins.toLocaleString('en-US') + ' Coins';
  if (el('exchangeError')) el('exchangeError').textContent = '';
  if (el('confirmExchangeBtn')) el('confirmExchangeBtn').disabled = amount <= 0;
  return { amount, coins };
}

function openExchangePage() {
  const balance = getCurrentRewardBalance();
  if (el('exchangeBalance')) el('exchangeBalance').textContent = toMoney(balance);
  if (el('exchangeSuccess')) el('exchangeSuccess').classList.remove('open');
  updateExchangeSummary();
  showPage('exchangePage');
}

function completeExchange() {
  const result = updateExchangeSummary();
  const balance = getCurrentRewardBalance();
  if (result.amount > balance) {
    el('exchangeError').textContent = 'Your exchange amount is higher than your available rewards.';
    return;
  }
  if (result.amount < 1) {
    el('exchangeError').textContent = 'Enter an amount of at least USD 1.00.';
    return;
  }
  const now = new Date();
  state.transactions.unshift({
    name: 'Exchanged for ' + result.coins.toLocaleString('en-US') + ' Coins',
    date: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    amount: -result.amount
  });
  state.totals.out += result.amount;
  persistWalletRuntimeState();
  if (el('successCoinAmount')) el('successCoinAmount').textContent = result.coins.toLocaleString('en-US') + ' Coins';
  if (el('exchangeSuccess')) el('exchangeSuccess').classList.add('open');
}

/* ======== UPDATE REWARDS DISPLAY ======== */
function updateRewardsDisplay() {
  const avail = parseLooseNumber(settings.availableRewards, 0);
  const upcoming = parseLooseNumber(settings.upcomingRewards, 0);
  const totalOut = state.totals.out;
  const currentBalance = avail - totalOut;

  // Big balance
  const whole = Math.floor(Math.max(0, currentBalance));
  const wholeFormatted = whole.toLocaleString('en-US');
  if (el('balanceWhole')) el('balanceWhole').textContent = wholeFormatted;
  if (el('balanceCents')) el('balanceCents').textContent = '.00';

  // Small cards
  if (el('availRewardSmall')) el('availRewardSmall').textContent = 'USD' + toMoney(Math.max(0, currentBalance));
  if (el('upcomingRewardSmall')) el('upcomingRewardSmall').innerHTML =
    '<span style="display:inline-block;width:8px;height:8px;background:#e53935;border-radius:50%;margin-right:4px;"></span>USD' + toMoney(upcoming);

  // Stats
  if (el('inStat')) el('inStat').textContent = 'USD' + toMoney(avail);
  if (el('outStat')) el('outStat').textContent = 'USD' + toMoney(totalOut);

  // Daily limit
  const remain = Math.max(0, currentBalance);
  const remainM = (remain / 1000000).toFixed(1);
  if (el('dailyLimitText')) el('dailyLimitText').textContent = '$' + remainM + 'M/$10.0M';
  if (el('transferDailyLimit')) el('transferDailyLimit').textContent = remainM + ' / 10.0M';
}

/* ======== TRANSACTIONS ======== */
function renderTransactions() {
  const list = el("txList");
  if (!list) return;
  list.innerHTML = "";
  state.transactions.forEach((tx) => {
    const row = document.createElement("div");
    row.className = "tx-row";
    row.innerHTML =
      '<div><div class="tx-name">' + tx.name + '</div><div class="tx-date">' + tx.date + '</div></div>' +
      '<div class="tx-amount">-USD' + toMoney(Math.abs(tx.amount)) + '</div>';
    list.appendChild(row);
  });
  updateRewardsDisplay();
}

/* ======== TRANSFER AMOUNT ======== */
function updateTransferCalc() {
  let raw = String(el('transferAmount').value).replace(/[^0-9.]/g, '');
  // Remove leading zeros (keep '0' if empty)
  raw = raw.replace(/^0+(\d)/, '$1');
  if (el('transferAmount') && el('transferAmount').value !== raw) el('transferAmount').value = raw || '0';
  const amount = Number(raw) || 0;
  const available = Math.max(0, parseLooseNumber(settings.availableRewards, 0) - state.totals.out);
  if (el('transferAvailableBalance')) el('transferAvailableBalance').textContent = 'USD ' + toMoney(available);
  const fee = state.serviceFee;
  const estimated = Math.max(0, amount - fee);
  if (el('estimatedAmount')) el('estimatedAmount').textContent = 'USD ' + toMoney(estimated);
  if (el('serviceFeeText')) el('serviceFeeText').textContent = 'USD ' + toMoney(fee);
  // Enable button only if profile found and amount > 0
  if (el('openTransferDetailBtn')) {
    el('openTransferDetailBtn').disabled = !(state.transferProfile && amount > 0);
  }
}

/* ======== TRANSFER SHEET ======== */
function openSheet() {
  el("sheetOverlay").style.display = "block";
  requestAnimationFrame(() => el("transferSheet").classList.add("open"));
}
function closeSheet() {
  el("transferSheet").classList.remove("open");
  setTimeout(() => { el("sheetOverlay").style.display = "none"; }, 350);
}

/* ======== LOADING ======== */
function createSpinner(type) {
  if (type === 'gif') return '<img class="payment-loader-gif" src="/assets/payment-loader.gif" alt="" aria-hidden="true">';
  if (type === 'dots') return '<span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>';
  if (type === 'squares') return '<span></span><span></span><span></span><span></span>';
  if (type === 'tiktok') return '<span></span><span></span>';
  return '';
}

function showLoading() {
  const container = el('paymentSpinnerContainer');
  const type = settings.paymentAnimationType;
  applySpinnerTheme('payment', settings.paymentLoadingColor);
  container.className = 'payment-spinner-' + type;
  if (type === 'dots' || type === 'squares' || type === 'tiktok' || type === 'gif') {
    container.innerHTML = createSpinner(type);
  } else {
    container.innerHTML = '';
  }
  el("loadingOverlay").style.display = "flex";
}
function hideLoading() {
  el("loadingOverlay").style.display = "none";
}

function getColorTheme(name) {
  const themes = {
    pink: { main: '#ff2d55', alt: '#25f4ee' },
    cyan: { main: '#25f4ee', alt: '#ff2d55' },
    green: { main: '#16a34a', alt: '#86efac' },
    purple: { main: '#8b5cf6', alt: '#c4b5fd' },
    gold: { main: '#f59e0b', alt: '#fde68a' }
  };
  return themes[name] || themes.pink;
}

function applySpinnerTheme(kind, colorName) {
  const theme = getColorTheme(colorName);
  document.documentElement.style.setProperty('--' + kind + '-color-main', theme.main);
  document.documentElement.style.setProperty('--' + kind + '-color-alt', theme.alt);
}


function getUsernameBorderTheme(color) {
  const themes = {
    pink: '#ff2d55',
    blue: '#3b82f6',
    green: '#22c55e',
    cyan: '#06b6d4',
    yellow: '#facc15',
    white: '#ffffff',
    none: 'transparent'
  };
  return themes[color] || '#ff2d55';
}

function applyRuntimeThemeSettings() {
  applySpinnerTheme('payment', settings.paymentLoadingColor);
  applySpinnerTheme('search', settings.searchLoadingColor);
  const inputCard = el('usernameInputCard');
  const borderColor = getUsernameBorderTheme(settings.usernameBorderColor || 'pink');
  if (inputCard) {
    inputCard.style.setProperty('--username-border-color', borderColor);
  }
}

/* ======== SEARCH SPINNER ======== */
function setSearchSpinner(type) {
  const card = el('searchLoaderCard');
  const spinner = el('searchSpinner');
  applySpinnerTheme('search', settings.searchLoadingColor);
  if (!card || !spinner) return;
  spinner.className = 'search-spinner-' + type;
  if (type === 'dots' || type === 'squares') {
    spinner.innerHTML = '<span></span><span></span><span></span>';
  } else {
    spinner.innerHTML = '';
  }
}

/* ======== SUCCESS TOAST ======== */
function showSuccessToast(amount, username) {
  const toast = el("successToast");
  if (el('successToastText')) el('successToastText').textContent = toMoney(amount) + ' USD sent to @' + username;
  toast.classList.add("show");
  // Click to dismiss immediately
  const dismiss = () => { toast.classList.remove("show"); toast.removeEventListener('click', dismiss); };
  toast.addEventListener('click', dismiss);
  setTimeout(() => { toast.classList.remove("show"); toast.removeEventListener('click', dismiss); }, 3500);
}

/* ======== TIKTOK PROFILE LOOKUP ======== */
function setTransferLookupStatus(message, tone) {
  const statusEl = el('transferLookupStatus');
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.className = 'mt-2 text-xs ' + (tone || 'text-gray-500');
}

async function lookupProfile(username) {
  const autoRemove = settings.autoRemoveAt;
  const startedAt = Date.now();
  let clean = String(username || "").trim();
  if (autoRemove) clean = clean.replace(/^@+/, "");
  else if (clean.startsWith('@')) clean = clean.substring(1);
  clean = clean.trim();

  if (clean.length < 2) {
    state.transferProfile = null;
    if (el("profilePreview")) el("profilePreview").classList.add('hidden');
    if (el("searchLoaderCard")) el("searchLoaderCard").classList.add('hidden');
    setTransferLookupStatus('Enter at least 2 characters to search for a TikTok profile.', 'text-gray-500');
    updateTransferCalc();
    return;
  }

  if (settings.searchLoadingEnabled && el("searchLoaderCard")) {
    setSearchSpinner(settings.searchAnimationType);
    el("searchLoaderCard").classList.remove('hidden');
  }
  setTransferLookupStatus('Searching for @' + clean.replace(/^@+/, '') + '...', 'text-pink-600');

  try {
    const response = await fetch("/api/tiktok/profile/" + encodeURIComponent(clean), { credentials: "include" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || data.message || 'Profile lookup failed');
    const profile = data.data || {};
    const exact = String(profile.username || '').replace(/^@+/, '').toLowerCase();
    if (!exact || exact !== clean.replace(/^@+/, '').toLowerCase()) {
      throw new Error('No exact TikTok username match found');
    }
    const avatarUrl = profile.avatar || profile.avatarUrl || profile.avatar_url || '';
    state.transferProfile = {
      username: profile.username || clean.replace(/^@+/, '').toLowerCase(),
      nickname: profile.nickname || profile.displayName || profile.uniqueId || clean,
      followers: profile.followers ?? profile.followerCountText ?? null,
      avatar: avatarUrl || ('/api/tiktok/avatar?seed=' + encodeURIComponent(exact))
    };
    if (el("profileHandle")) el("profileHandle").textContent = "@" + state.transferProfile.username;
    if (el("profileName")) el("profileName").textContent = state.transferProfile.nickname;
    if (el("profileFollowers")) {
      el("profileFollowers").textContent = state.transferProfile.followers === null
        ? 'Follower count unavailable'
        : state.transferProfile.followers + " followers";
      const sizes = ['0.75rem', '0.875rem', '1rem', '1.125rem', '1.25rem', '1.5rem'];
      el("profileFollowers").style.fontSize = sizes[settings.followerSize - 1] || '0.875rem';
    }
    if (el("profileAvatar")) {
      el("profileAvatar").src = state.transferProfile.avatar;
      el("profileAvatar").onerror = function() { this.onerror = null; this.src = '/api/tiktok/avatar?seed=' + encodeURIComponent(state.transferProfile.username); };
    }
    if (el("profilePreview")) el("profilePreview").classList.remove('hidden');
    setTransferLookupStatus('Found @' + state.transferProfile.username + '. Enter an amount to enable transfer.', 'text-green-600');
    updateTransferCalc();
  } catch (e) {
    state.transferProfile = null;
    if (el("profilePreview")) el("profilePreview").classList.add('hidden');
    if (el("profileAvatar")) el("profileAvatar").src = '/api/tiktok/avatar?seed=' + encodeURIComponent(clean.replace(/^@+/, ''));
    setTransferLookupStatus(e && e.message ? e.message : 'Could not load that TikTok profile. Please try another username.', 'text-red-500');
    updateTransferCalc();
  } finally {
    const minDelay = settings.searchLoadingEnabled ? (Number(settings.searchAnimationDuration || 1) * 1000) : 0;
    const wait = Math.max(0, minDelay - (Date.now() - startedAt));
    setTimeout(() => {
      if (el("searchLoaderCard")) el("searchLoaderCard").classList.add('hidden');
    }, wait);
  }
}

/* ======== TRANSFER FLOW ======== */
function submitTransfer() {
  const raw = String(el('transferAmount').value).replace(/[^0-9.]/g, '');
  const amount = Number(raw) || 0;
  const handle = state.transferProfile ? state.transferProfile.username : '';
  if (!handle || !(amount > 0)) return;

  const fee = state.serviceFee;
  const estimated = Math.max(0, amount - fee);

  // Fill sheet
  if (el('sheetTitle')) el('sheetTitle').textContent = settings.withdrawalName;
  if (el('detailUser')) el('detailUser').textContent = 'TikTok (@' + handle + ')';
  if (el('detailAmount')) el('detailAmount').textContent = toMoney(amount) + ' USD';
  if (el('detailFee')) el('detailFee').textContent = toMoney(fee) + ' USD';
  if (el('detailEstimated')) el('detailEstimated').textContent = toMoney(estimated) + ' USD';

  openSheet();
}

function confirmTransfer() {
  closeSheet();

  const raw = String(el('transferAmount').value).replace(/[^0-9.]/g, '');
  const amount = Number(raw) || 0;
  const handle = state.transferProfile ? state.transferProfile.username : '';
  const fee = state.serviceFee;
  const estimated = Math.max(0, amount - fee);
  const now = formatDate();
  const txId = String(Date.now());

  if (settings.paymentLoadingEnabled) {
    showLoading();
    const duration = (settings.paymentAnimationDuration || 1) * 1000;
    setTimeout(() => {
      hideLoading();
      finishTransfer(amount, handle, fee, estimated, now, txId);
    }, duration);
  } else {
    finishTransfer(amount, handle, fee, estimated, now, txId);
  }
}

function finishTransfer(amount, handle, fee, estimated, now, txId) {
  // Add to transactions
  state.transactions.unshift({
    name: 'Transfer to @' + handle,
    date: now,
    amount: -amount
  });
  state.totals.out += amount;
  persistWalletRuntimeState();

  // Fill done page
  if (el('donePageTitle')) el('donePageTitle').textContent = settings.transferDetailsTitle;
  if (el('doneTransferLabel')) el('doneTransferLabel').textContent = settings.transferLabel;
  if (el('doneAmountBig')) el('doneAmountBig').textContent = toMoney(amount);
  if (el('doneRecipientName')) el('doneRecipientName').textContent = state.transferProfile ? state.transferProfile.nickname : 'TikTok recipient';
  if (el('doneRecipientHandle')) el('doneRecipientHandle').textContent = '@' + handle;
  if (el('doneRecipientFollowers')) {
    const followers = state.transferProfile && state.transferProfile.followers;
    el('doneRecipientFollowers').textContent = followers === null || followers === undefined
      ? 'Follower count unavailable'
      : followers + ' followers';
  }
  if (el('doneAvatar')) {
    el('doneAvatar').src = state.transferProfile && state.transferProfile.avatar ? state.transferProfile.avatar : '/tiktokicon.png';
    el('doneAvatar').onerror = function() { this.onerror = null; this.src = '/api/tiktok/avatar?seed=' + encodeURIComponent(handle); };
  }
  if (el('donePaymentMethod')) el('donePaymentMethod').textContent = 'TikTok(@' + handle + ')';
  if (el('doneServiceFee')) el('doneServiceFee').textContent = toMoney(fee) + ' USD';
  if (el('doneEstimated')) el('doneEstimated').textContent = toMoney(estimated) + ' USD';
  if (el('doneTransferTime')) el('doneTransferTime').textContent = now;
  if (el('doneTransactionId')) el('doneTransactionId').textContent = txId;

  showPage('donePage');
}

/* ======== TOOLBOX SETTINGS ======== */
function initToolboxSettings() {
  if (el('settingAvailableRewards')) el('settingAvailableRewards').value = settings.availableRewards;
  if (el('settingUpcomingRewards')) el('settingUpcomingRewards').value = settings.upcomingRewards;
  if (el('autoRemoveAt')) el('autoRemoveAt').checked = settings.autoRemoveAt;
  if (el('settingWithdrawalName')) el('settingWithdrawalName').value = settings.withdrawalName;
  if (el('settingTransferDetailsTitle')) el('settingTransferDetailsTitle').value = settings.transferDetailsTitle;
  if (el('settingTransferLabel')) el('settingTransferLabel').value = settings.transferLabel;

  // Follower size
  initSelectorGroup('followerSizeSelector', 'size', settings.followerSize);
  // Payment animation
  initSelectorGroup('paymentAnimationType', 'type', settings.paymentAnimationType);
  initSelectorGroup('paymentAnimationDuration', 'duration', settings.paymentAnimationDuration);
  if (el('paymentLoadingToggle')) el('paymentLoadingToggle').checked = settings.paymentLoadingEnabled;
  initSelectorGroup('paymentLoadingColor', 'color', settings.paymentLoadingColor || 'pink');
  // Search animation
  initSelectorGroup('searchAnimationType', 'type', settings.searchAnimationType);
  initSelectorGroup('searchAnimationDuration', 'duration', settings.searchAnimationDuration);
  if (el('searchLoadingToggle')) el('searchLoadingToggle').checked = settings.searchLoadingEnabled;
  initSelectorGroup('searchLoadingColor', 'color', settings.searchLoadingColor || 'pink');
  initSelectorGroup('usernameBorderColor', 'color', settings.usernameBorderColor || 'pink');
}

function initSelectorGroup(containerId, dataAttr, activeValue) {
  const container = el(containerId);
  if (!container) return;
  const buttons = container.querySelectorAll('button[data-' + dataAttr + ']');
  buttons.forEach(btn => {
    const val = btn.getAttribute('data-' + dataAttr);
    const isActive = String(val) === String(activeValue);
    btn.classList.remove('bg-red-500');
    btn.classList.toggle('bg-black', isActive);
    btn.classList.toggle('text-white', isActive);
    btn.addEventListener('click', () => {
      container.querySelectorAll('button[data-' + dataAttr + ']').forEach(b => {
        b.classList.remove('bg-black', 'bg-red-500', 'text-white');
      });
      btn.classList.add('bg-black', 'text-white');
    });
  });
}

function getSelectedValue(containerId, dataAttr) {
  const container = el(containerId);
  if (!container) return null;
  const active = container.querySelector('button.bg-black[data-' + dataAttr + '], button.text-white[data-' + dataAttr + ']');
  return active ? active.getAttribute('data-' + dataAttr) : null;
}

function saveToolboxSettings() {
  settings.availableRewards = parseLooseNumber(el('settingAvailableRewards')?.value, 0);
  settings.upcomingRewards = parseLooseNumber(el('settingUpcomingRewards')?.value, 0);
  settings.autoRemoveAt = el('autoRemoveAt')?.checked || false;
  settings.withdrawalName = el('settingWithdrawalName')?.value || 'Transfer details';
  settings.transferDetailsTitle = el('settingTransferDetailsTitle')?.value || 'Transfer details';
  settings.transferLabel = el('settingTransferLabel')?.value || 'LIVE rewards transfer to TikTok';
  settings.followerSize = Number(getSelectedValue('followerSizeSelector', 'size')) || 2;
  settings.paymentLoadingEnabled = el('paymentLoadingToggle')?.checked || false;
  settings.paymentAnimationType = getSelectedValue('paymentAnimationType', 'type') || 'gif';
  settings.paymentAnimationDuration = Number(getSelectedValue('paymentAnimationDuration', 'duration')) || 1;
  settings.paymentLoadingColor = getSelectedValue('paymentLoadingColor', 'color') || 'pink';
  settings.searchLoadingEnabled = el('searchLoadingToggle')?.checked || false;
  settings.searchAnimationType = getSelectedValue('searchAnimationType', 'type') || 'classic';
  settings.searchAnimationDuration = Number(getSelectedValue('searchAnimationDuration', 'duration')) || 1;
  settings.searchLoadingColor = getSelectedValue('searchLoadingColor', 'color') || 'pink';
  settings.usernameBorderColor = getSelectedValue('usernameBorderColor', 'color') || 'pink';

  saveSettings(settings);
  applyRuntimeThemeSettings();
  updateRewardsDisplay();
  alert('Settings saved!');
}

/* ======== PREVIEW ANIMATIONS ======== */
function previewPaymentAnimation() {
  const type = getSelectedValue('paymentAnimationType', 'type') || 'gif';
  const dur = Number(getSelectedValue('paymentAnimationDuration', 'duration')) || 1;
  const oldType = settings.paymentAnimationType;
  const oldDur = settings.paymentAnimationDuration;
  settings.paymentAnimationType = type;
  settings.paymentAnimationDuration = dur;
  showLoading();
  setTimeout(() => {
    hideLoading();
    settings.paymentAnimationType = oldType;
    settings.paymentAnimationDuration = oldDur;
  }, dur * 1000);
}

function previewSearchAnimation() {
  const type = getSelectedValue('searchAnimationType', 'type') || 'classic';
  // Briefly show a search spinner overlay
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(255,255,255,0.85);display:flex;align-items:center;justify-content:center;z-index:100;';
  const spinner = document.createElement('div');
  spinner.className = 'search-spinner-' + type;
  if (type === 'dots' || type === 'squares') {
    spinner.innerHTML = '<span></span><span></span><span></span>';
  }
  overlay.appendChild(spinner);
  document.body.appendChild(overlay);
  const dur = Number(getSelectedValue('searchAnimationDuration', 'duration')) || 1;
  setTimeout(() => overlay.remove(), dur * 1000);
}

/* ======== EVENT BINDINGS ======== */
function bindEvents() {
  // Page navigation
  if (el('goTransferBtn')) el('goTransferBtn').addEventListener('click', () => {
    if (!state.user) { showLoginModal(); return; }
    // Reset transfer page
    if (el('transferUsername')) el('transferUsername').value = '';
    if (el('transferAmount')) el('transferAmount').value = '0';
    if (el('transferNote')) el('transferNote').value = '';
    state.transferProfile = null;
    if (el('profilePreview')) el('profilePreview').classList.add('hidden');
    if (el('searchLoaderCard')) el('searchLoaderCard').classList.add('hidden');
    setTransferLookupStatus('Enter a TikTok username to load the profile.', 'text-gray-500');
    updateTransferCalc();
    showPage('transferPage');
  });
  if (el('backToRewardsBtn')) el('backToRewardsBtn').addEventListener('click', () => showPage('rewardsPage'));
  if (el('openToolboxBtn')) el('openToolboxBtn').addEventListener('click', () => {
    if (!state.user) { showLoginModal(); return; }
    initToolboxSettings();
    showPage('toolboxPage');
  });
  if (el('toolboxBackBtn')) el('toolboxBackBtn').addEventListener('click', () => showPage('rewardsPage'));
  if (el('openLoginBtn')) el('openLoginBtn').addEventListener('click', showLoginModal);
  if (el('toolboxLogoutBtn')) el('toolboxLogoutBtn').addEventListener('click', () => { if (confirm('Logout?')) logout(); });
  if (el('openAdminPanelBtn')) el('openAdminPanelBtn').addEventListener('click', showAdminPanel);

  // Transfer flow
  if (el('openTransferDetailBtn')) el('openTransferDetailBtn').addEventListener('click', submitTransfer);
  if (el('cancelTransferBtn')) el('cancelTransferBtn').addEventListener('click', closeSheet);
  if (el('sheetOverlay')) el('sheetOverlay').addEventListener('click', closeSheet);
  if (el('confirmTransferBtn')) el('confirmTransferBtn').addEventListener('click', confirmTransfer);

  // Done page back
  if (el('backToRewardsAfterDoneBtn')) el('backToRewardsAfterDoneBtn').addEventListener('click', () => {
    const lastTx = state.transactions[0];
    renderTransactions();
    showPage('rewardsPage');
    if (lastTx) {
      const handle = lastTx.name.replace('Transfer to @', '');
      showSuccessToast(Math.abs(lastTx.amount), handle);
    }
  });
  if (el('doneBackBtn')) el('doneBackBtn').addEventListener('click', () => {
    renderTransactions();
    showPage('rewardsPage');
  });
  if (el('copyTransactionBtn')) el('copyTransactionBtn').addEventListener('click', async () => {
    const id = el('doneTransactionId')?.textContent || '';
    try { await navigator.clipboard.writeText(id); if (el('copyTransactionBtnLabel')) el('copyTransactionBtnLabel').textContent = 'Copied'; }
    catch (_) { if (el('copyTransactionBtnLabel')) el('copyTransactionBtnLabel').textContent = 'Copy ID'; }
  });
  if (el('shareReceiptBtn')) el('shareReceiptBtn').addEventListener('click', async () => {
    const text = 'TikTok transfer receipt · ' + (el('doneAmountBig')?.textContent || '') + ' USD · ID ' + (el('doneTransactionId')?.textContent || '');
    if (navigator.share) { try { await navigator.share({ title: 'Transfer receipt', text }); } catch (_) {} }
    else { try { await navigator.clipboard.writeText(text); } catch (_) {} }
  });
  if (el('printReceiptBtn')) el('printReceiptBtn').addEventListener('click', () => window.print());

  // Profile lookup with debounce
  if (el('transferUsername')) el('transferUsername').addEventListener('input', (e) => {
    clearTimeout(profileTimer);
    profileTimer = setTimeout(() => lookupProfile(e.target.value), 450);
  });

  // Transfer amount calculation
  if (el('transferAmount')) el('transferAmount').addEventListener('input', () => {
    document.querySelectorAll('[data-transfer-amount]').forEach((button) => button.classList.remove('selected'));
    updateTransferCalc();
  });

  document.querySelectorAll('[data-transfer-amount]').forEach((button) => {
    button.addEventListener('click', () => {
      if (el('transferAmount')) el('transferAmount').value = button.dataset.transferAmount;
      document.querySelectorAll('[data-transfer-amount]').forEach((item) => item.classList.toggle('selected', item === button));
      updateTransferCalc();
    });
  });

  // All button
  if (el('allAmountBtn')) el('allAmountBtn').addEventListener('click', () => {
    const avail = parseLooseNumber(settings.availableRewards, 0) - state.totals.out;
    if (el('transferAmount')) el('transferAmount').value = String(Math.max(0, Math.floor(avail)));
    updateTransferCalc();
  });

  // Exchange flow
  if (el('exchangeBtn')) el('exchangeBtn').addEventListener('click', () => {
    if (!state.user) { showLoginModal(); return; }
    openExchangePage();
  });
  if (el('backFromExchangeBtn')) el('backFromExchangeBtn').addEventListener('click', () => showPage('rewardsPage'));
  if (el('exchangeHelpBtn')) el('exchangeHelpBtn').addEventListener('click', () => {
    const terms = document.querySelector('.exchange-terms');
    if (terms) terms.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  document.querySelectorAll('.coin-option').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.coin-option').forEach((option) => {
        option.classList.toggle('selected', option === button);
        option.setAttribute('aria-checked', option === button ? 'true' : 'false');
      });
      const isCustom = button.dataset.usd === 'custom';
      el('customExchangeField').classList.toggle('hidden', !isCustom);
      if (isCustom) {
        el('customExchangeAmount').focus();
      } else {
        selectedExchangeUsd = Number(button.dataset.usd);
      }
      updateExchangeSummary();
    });
  });
  if (el('customExchangeAmount')) el('customExchangeAmount').addEventListener('input', updateExchangeSummary);
  if (el('confirmExchangeBtn')) el('confirmExchangeBtn').addEventListener('click', completeExchange);
  if (el('finishExchangeBtn')) el('finishExchangeBtn').addEventListener('click', () => {
    el('exchangeSuccess').classList.remove('open');
    renderTransactions();
    showPage('rewardsPage');
  });

  // Toolbox save
  if (el('saveToolboxSettings')) el('saveToolboxSettings').addEventListener('click', saveToolboxSettings);
  if (el('previewPaymentAnimation')) el('previewPaymentAnimation').addEventListener('click', previewPaymentAnimation);
  if (el('previewSearchAnimation')) el('previewSearchAnimation').addEventListener('click', previewSearchAnimation);

  // Login form
  if (el('loginForm')) el('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = el('loginUsername').value.trim();
    const password = el('loginPassword').value;
    await login(username, password);
  });

  if (el('contactBtn')) el('contactBtn').addEventListener('click', () => {
    el('contactInfo').classList.toggle('hidden');
  });

  // Admin panel
  if (el('createUserForm')) el('createUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = el('newUsername').value.trim();
    const password = el('newPassword').value;
    if (await createUser(username, password)) {
      el('newUsername').value = '';
      el('newPassword').value = '';
      el('userDurationPreset').value = '1440';
      el('userDurationDays').value = '1';
      el('userDurationHours').value = '0';
      el('userDurationMinutes').value = '0';
      alert('User created successfully');
    }
  });

  // Duration preset sync
  if (el('userDurationPreset')) el('userDurationPreset').addEventListener('change', function() {
    var val = this.value;
    if (val === 'custom') return;
    var mins = parseInt(val);
    var d = Math.floor(mins / 1440);
    var h = Math.floor((mins % 1440) / 60);
    var m = mins % 60;
    el('userDurationDays').value = d;
    el('userDurationHours').value = h;
    el('userDurationMinutes').value = m;
  });
  ['userDurationDays','userDurationHours','userDurationMinutes'].forEach(function(id) {
    if (el(id)) el(id).addEventListener('input', function() {
      el('userDurationPreset').value = 'custom';
    });
  });

  if (el('editUserForm')) el('editUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const userId = el('editUserId').value;
    const password = el('editPassword').value;
    if (!password || password.trim().length < 6) { alert('Min 6 characters'); return; }
    await editUser(userId, password);
  });

  if (el('cancelEditUser')) el('cancelEditUser').addEventListener('click', closeEditUserModal);
  if (el('deleteAllExpiredBtn')) el('deleteAllExpiredBtn').addEventListener('click', deleteAllExpiredUsers);
  if (el('adminLogout')) el('adminLogout').addEventListener('click', logout);
  if (el('adminBackToLogin')) el('adminBackToLogin').addEventListener('click', () => {
    hideAdminPanel();
    showLoginModal();
  });

  // Password toggles
  initPasswordToggles(['loginPassword', 'newPassword', 'editPassword']);
}

/* ======== INIT ======== */
bindEvents();
applyRuntimeThemeSettings();
updateRewardsDisplay();
renderTransactions();
setTransferLookupStatus('Enter a TikTok username to load the profile.', 'text-gray-500');
checkAuthStatus();
