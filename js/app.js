/**
 * @fileoverview Application Entry Point & State Orchestrator
 *
 * Purpose:
 * Connects all modules together:
 * - Loads persisted configuration from `localStorage` (`storage.js`)
 * - Initializes the Frankfurter API async/await flows & Module 3 state screens (`api.js`)
 * - Initializes Form Submission & Constraint Validation (`formValidation.js`)
 * - Initializes Expense History Ledger with Broad Event Delegation (`ledger.js`)
 * - Initializes Visual Calculated Summary Matrices (`summary.js`)
 * - Manages accessible theme toggling, undoable deletions, and live toast notifications
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const { loadLedgerConfig, saveLedgerConfig, clearStoredExpenses, generateExpenseId } =
    EDP.storage;
  const { EVENTS, publish, subscribe } = EDP.pubsub;
  const {
    fetchSupportedCurrencies,
    fetchLiveExchangeRates,
    resolveConversionRate,
    FALLBACK_CURRENCIES
  } = EDP.api;
  const { initExpenseForm } = EDP.formValidation;
  const { initLedger } = EDP.ledger;
  const { initSummaryMatrices } = EDP.summary;

  const THEME_STORAGE_KEY = 'edp_group1_theme_v1';
  const THEME_COLORS = {
    light: '#f5f4f0',
    dark: '#10100e'
  };

  /**
   * Central in-memory application state synchronized with localStorage.
   */
  const appState = {
    ...loadLedgerConfig(),
    rates: {},
    lastRateDate: null,
    usingFallbackCurrencies: false,
    highlightedExpenseId: null
  };

  /**
   * Returns a read-only snapshot of current state for subscriber modules.
   */
  function getState() {
    return {
      targetCurrency: appState.targetCurrency,
      expenses: appState.expenses,
      rates: appState.rates
    };
  }

  /**
   * Collects unique participant names from current expenses (most recent first).
   * @returns {string[]}
   */
  function getRecentParticipantNodes() {
    const seen = new Set();
    const list = [];

    for (let i = appState.expenses.length - 1; i >= 0; i--) {
      for (const node of appState.expenses[i].splitAssignments || []) {
        const key = node.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          list.push(node);
        }
      }
    }

    return list;
  }

  /**
   * Displays a non-intrusive toast notification, optionally with an Undo action.
   * @param {string} message
   * @param {{ actionLabel?: string, onAction?: () => void, durationMs?: number }} [options]
   */
  function showToast(message, options = {}) {
    const region = document.getElementById('toastRegion');
    if (!region) return;

    const { actionLabel, onAction, durationMs = actionLabel ? 4600 : 2600 } = options;

    const toast = document.createElement('div');
    toast.className = 'toast';

    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      toast.classList.add('is-leaving');
      setTimeout(() => {
        toast.remove();
      }, 170);
    };

    if (actionLabel && typeof onAction === 'function') {
      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'toast-undo';
      actionBtn.textContent = actionLabel;
      actionBtn.addEventListener('click', () => {
        onAction();
        dismiss();
      });
      toast.appendChild(actionBtn);
    }

    region.appendChild(toast);
    setTimeout(dismiss, durationMs);
  }

  /**
   * Initializes light/dark theme persistence respecting `prefers-color-scheme`.
   */
  function initThemeToggle() {
    const toggleBtn = document.getElementById('themeToggleBtn');
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (!toggleBtn) return;

    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const prefersDark = global.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const initialTheme = savedTheme || (prefersDark ? 'dark' : 'light');

    function applyTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      toggleBtn.setAttribute('aria-pressed', String(theme === 'dark'));
      toggleBtn.setAttribute(
        'aria-label',
        theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
      );
      if (themeMeta) {
        themeMeta.setAttribute('content', THEME_COLORS[theme] || THEME_COLORS.light);
      }
      try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch (_) {
        // Ignore storage restrictions
      }
    }

    applyTheme(initialTheme);

    toggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });
  }

  /**
   * Populates currency <select> dropdowns with supported Frankfurter currencies.
   * @param {Record<string, string>} currenciesMap
   * @param {HTMLSelectElement} targetSelect
   * @param {HTMLSelectElement} originSelect
   */
  function populateCurrencyDropdowns(currenciesMap, targetSelect, originSelect) {
    const entries = Object.entries(currenciesMap).sort(([a], [b]) => a.localeCompare(b));
    const previousOrigin = originSelect.value;

    const optionsHtml = entries
      .map(([code, name]) => `<option value="${code}">${code} — ${name}</option>`)
      .join('');

    targetSelect.innerHTML = optionsHtml;
    targetSelect.value = currenciesMap[appState.targetCurrency] ? appState.targetCurrency : 'USD';
    appState.targetCurrency = targetSelect.value;

    originSelect.innerHTML = `<option value="">Select currency…</option>${optionsHtml}`;
    if (previousOrigin && currenciesMap[previousOrigin]) {
      originSelect.value = previousOrigin;
    }
  }

  /**
   * Wires up Module 3 user-facing state screens ("Loading Data", "Network Connection Error", "Retry Action").
   */
  function initApiStateScreenUI(targetSelect, originSelect) {
    const screenEl = document.getElementById('apiStateScreen');
    const loadingEl = document.getElementById('stateLoading');
    const errorEl = document.getElementById('stateError');
    const errorTextEl = document.getElementById('errorMessageText');
    const rateTimestampEl = document.getElementById('rateTimestamp');
    const retryBtn = document.getElementById('retryActionBtn');
    const refreshBtn = document.getElementById('refreshRatesBtn');
    const liveBadge = document.getElementById('liveApiBadge');
    const liveBadgeText = document.getElementById('liveApiBadgeText');

    subscribe(EVENTS.API_STATUS_CHANGED, (detail) => {
      if (detail.status === 'loading') {
        screenEl.classList.remove('hidden');
        loadingEl.classList.remove('hidden');
        errorEl.classList.add('hidden');
        if (refreshBtn) {
          refreshBtn.setAttribute('data-loading', 'true');
          refreshBtn.disabled = true;
        }
        if (liveBadge && liveBadgeText) {
          liveBadge.className = 'status-pill is-loading';
          liveBadgeText.textContent = 'Syncing';
        }
      } else if (detail.status === 'error') {
        screenEl.classList.remove('hidden');
        loadingEl.classList.add('hidden');
        errorEl.classList.remove('hidden');
        errorTextEl.textContent = detail.message || 'Network Connection Error';
        rateTimestampEl.textContent = `Offline / fallback mode · Base: ${detail.targetCurrency}`;
        if (refreshBtn) {
          refreshBtn.removeAttribute('data-loading');
          refreshBtn.disabled = false;
        }
        if (liveBadge && liveBadgeText) {
          liveBadge.className = 'status-pill is-offline';
          liveBadgeText.textContent = 'Offline';
        }
      } else if (detail.status === 'ready') {
        screenEl.classList.add('hidden');
        loadingEl.classList.add('hidden');
        errorEl.classList.add('hidden');
        rateTimestampEl.textContent = `Frankfurter rates (${detail.date}) · Base: ${detail.targetCurrency}`;
        if (refreshBtn) {
          refreshBtn.removeAttribute('data-loading');
          refreshBtn.disabled = false;
        }
        if (liveBadge && liveBadgeText) {
          liveBadge.className = 'status-pill is-live';
          liveBadgeText.textContent = 'Live';
        }
      }
    });

    retryBtn.addEventListener('click', async () => {
      if (appState.usingFallbackCurrencies) {
        const currenciesMap = await fetchSupportedCurrencies();
        appState.usingFallbackCurrencies = currenciesMap === FALLBACK_CURRENCIES;
        populateCurrencyDropdowns(currenciesMap, targetSelect, originSelect);
      }
      await fetchLiveExchangeRates(appState.targetCurrency);
    });
  }

  /**
   * Persists current state and notifies all subscribers.
   */
  function commitLedgerChange() {
    saveLedgerConfig({
      targetCurrency: appState.targetCurrency,
      expenses: appState.expenses
    });
    publish(EVENTS.LEDGER_UPDATED, getState());
  }

  /**
   * Bootstraps the application once the DOM is ready.
   */
  async function bootstrap() {
    const targetCurrencySelect = document.getElementById('targetCurrencySelect');
    const originCurrencySelect = document.getElementById('originCurrency');
    const refreshRatesBtn = document.getElementById('refreshRatesBtn');
    const clearLedgerBtn = document.getElementById('clearLedgerBtn');

    // Clean stale query params if user previously submitted before scripts loaded
    if (global.location.search && global.history?.replaceState) {
      const cleanUrl = `${global.location.pathname}${global.location.hash}`;
      global.history.replaceState(null, '', cleanUrl);
    }

    initThemeToggle();
    initApiStateScreenUI(targetCurrencySelect, originCurrencySelect);

    // Populate dropdowns synchronously right away so Origin Currency is never empty
    populateCurrencyDropdowns(FALLBACK_CURRENCIES, targetCurrencySelect, originCurrencySelect);

    // Keep in-memory rates synchronized when Module 3 publishes RATES_UPDATED
    subscribe(EVENTS.RATES_UPDATED, (ratePayload) => {
      appState.rates = ratePayload.rates;
      appState.lastRateDate = ratePayload.date;

      appState.expenses = appState.expenses.map((exp) => ({
        ...exp,
        originRate: resolveConversionRate(
          exp.originCurrency,
          appState.targetCurrency,
          appState.rates,
          exp.originRate
        )
      }));
      saveLedgerConfig({
        targetCurrency: appState.targetCurrency,
        expenses: appState.expenses
      });
    });

    // Module 1 & 2: Form Validation & Submission Interception
    let ledgerController = null;
    const formController = initExpenseForm({
      form: document.getElementById('expenseForm'),
      getContext: () => ({
        targetCurrency: appState.targetCurrency,
        rates: appState.rates,
        recentNodes: getRecentParticipantNodes()
      }),
      onValidSubmit: (payload) => {
        const originRate = resolveConversionRate(
          payload.originCurrency,
          appState.targetCurrency,
          appState.rates,
          1
        );

        if (payload.id) {
          appState.expenses = appState.expenses.map((item) =>
            item.id === payload.id ? { ...payload, originRate } : item
          );
          appState.highlightedExpenseId = payload.id;
          showToast('Expense updated.');
        } else {
          const newId = generateExpenseId();
          appState.expenses.push({
            ...payload,
            id: newId,
            originRate
          });
          appState.highlightedExpenseId = newId;
          showToast('Expense added to ledger.');
        }

        commitLedgerChange();
      },
      onCancelEdit: () => {
        ledgerController?.renderLedger();
        showToast('Edit cancelled.');
      }
    });

    // Module 1, 2 & 4: Expense History Ledger with Broad Event Delegation
    ledgerController = initLedger({
      tableBody: document.getElementById('ledgerTableBody'),
      getState,
      getEditingId: () => formController.getEditingId(),
      consumeHighlightedId: () => {
        const id = appState.highlightedExpenseId;
        appState.highlightedExpenseId = null;
        return id;
      },
      onRemoveExpense: (expenseId) => {
        const removedIndex = appState.expenses.findIndex((item) => item.id === expenseId);
        if (removedIndex < 0) return;
        const removedItem = appState.expenses[removedIndex];

        appState.expenses = appState.expenses.filter((item) => item.id !== expenseId);
        if (formController.getEditingId() === expenseId) {
          formController.resetFormMode();
        }
        commitLedgerChange();

        showToast(`Removed "${removedItem.description}".`, {
          actionLabel: 'Undo',
          onAction: () => {
            const restored = [...appState.expenses];
            restored.splice(Math.min(removedIndex, restored.length), 0, removedItem);
            appState.expenses = restored;
            appState.highlightedExpenseId = removedItem.id;
            commitLedgerChange();
          }
        });
      },
      onEditExpense: (expenseId) => {
        const targetExpense = appState.expenses.find((item) => item.id === expenseId);
        if (targetExpense) {
          formController.populateForEdit(targetExpense);
          ledgerController?.renderLedger();
        }
      },
      onLoadSample: () => {
        if (appState.expenses.length > 0) return;

        const sampleDefinitions = [
          {
            description: 'Shinkansen & Tokyo Hotel',
            baseAmount: 64800,
            originCurrency: 'JPY',
            splitAssignments: ['Alice', 'Bob', 'Charlie']
          },
          {
            description: 'Team Bistro Dinner',
            baseAmount: 186.5,
            originCurrency: 'EUR',
            splitAssignments: ['Alice', 'Bob', 'Charlie', 'Dana']
          },
          {
            description: 'Cloud Hosting & Domain',
            baseAmount: 94.0,
            originCurrency: 'GBP',
            splitAssignments: ['Alice', 'Dana']
          }
        ];

        appState.expenses = sampleDefinitions.map((sample) => ({
          ...sample,
          id: generateExpenseId(),
          originRate: resolveConversionRate(
            sample.originCurrency,
            appState.targetCurrency,
            appState.rates,
            1
          )
        }));
        appState.highlightedExpenseId = appState.expenses[0].id;
        commitLedgerChange();
        showToast('Loaded 3 sample multi-currency expenses.');
      }
    });

    // Module 4: Visual Calculated Summary Matrices
    initSummaryMatrices({
      totalConvertedEl: document.getElementById('totalConvertedValue'),
      totalCountEl: document.getElementById('totalExpenseCount'),
      totalNodesEl: document.getElementById('totalPartyNodes'),
      partyMatrixEl: document.getElementById('partySplitMatrix'),
      currencyMatrixEl: document.getElementById('currencyBreakdownMatrix'),
      getState
    });

    // Keep form live previews & quick-add participant chips synchronized with rate & ledger updates
    subscribe(EVENTS.RATES_UPDATED, () => formController.refreshLivePreview());
    subscribe(EVENTS.LEDGER_UPDATED, () => formController.refreshLivePreview());
    formController.refreshLivePreview();

    // Target Currency Profile & Controls
    targetCurrencySelect.addEventListener('change', async () => {
      appState.targetCurrency = targetCurrencySelect.value;
      saveLedgerConfig({
        targetCurrency: appState.targetCurrency,
        expenses: appState.expenses
      });
      formController.refreshLivePreview();
      await fetchLiveExchangeRates(appState.targetCurrency);
    });

    refreshRatesBtn.addEventListener('click', () => {
      fetchLiveExchangeRates(appState.targetCurrency);
    });

    // Safe two-step inline confirmation for Clear All + Undo toast
    let clearConfirmTimer = null;
    function resetClearConfirm() {
      if (clearConfirmTimer) {
        clearTimeout(clearConfirmTimer);
        clearConfirmTimer = null;
      }
      clearLedgerBtn.textContent = 'Clear All';
      clearLedgerBtn.classList.remove('btn-confirm-danger');
      delete clearLedgerBtn.dataset.armed;
    }

    function syncClearButtonVisibility() {
      const hasExpenses = appState.expenses.length > 0;
      clearLedgerBtn.disabled = !hasExpenses;
      clearLedgerBtn.classList.toggle('hidden', !hasExpenses);
      if (!hasExpenses) {
        resetClearConfirm();
      }
    }

    syncClearButtonVisibility();
    subscribe(EVENTS.LEDGER_UPDATED, syncClearButtonVisibility);

    clearLedgerBtn.addEventListener('click', () => {
      if (!appState.expenses.length) return;

      if (clearLedgerBtn.dataset.armed !== 'true') {
        clearLedgerBtn.dataset.armed = 'true';
        clearLedgerBtn.textContent = 'Confirm Clear?';
        clearLedgerBtn.classList.add('btn-confirm-danger');
        clearConfirmTimer = setTimeout(resetClearConfirm, 3500);
        return;
      }

      const previousExpenses = [...appState.expenses];
      resetClearConfirm();

      const cleared = clearStoredExpenses(appState.targetCurrency);
      appState.expenses = cleared.expenses;
      formController.resetFormMode();
      publish(EVENTS.LEDGER_UPDATED, getState());

      showToast('Ledger cleared.', {
        actionLabel: 'Undo',
        onAction: () => {
          appState.expenses = previousExpenses;
          commitLedgerChange();
        }
      });
    });

    // Async/await Frankfurter API bootstrap (upgrades fallback list to full live catalog)
    const currenciesMap = await fetchSupportedCurrencies();
    appState.usingFallbackCurrencies = currenciesMap === FALLBACK_CURRENCIES;
    populateCurrencyDropdowns(currenciesMap, targetCurrencySelect, originCurrencySelect);
    await fetchLiveExchangeRates(appState.targetCurrency);
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})(window);
