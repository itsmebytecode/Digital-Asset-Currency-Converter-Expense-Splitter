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
 * - Manages accessible theme toggling and live toast notifications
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

  /**
   * Central in-memory application state synchronized with localStorage.
   */
  const appState = {
    ...loadLedgerConfig(),
    rates: {},
    lastRateDate: null,
    usingFallbackCurrencies: false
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
   * Displays a brief, non-intrusive toast notification for user actions.
   * @param {string} message
   */
  function showToast(message) {
    const region = document.getElementById('toastRegion');
    if (!region) return;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    region.appendChild(toast);

    setTimeout(() => {
      toast.remove();
    }, 2600);
  }

  /**
   * Initializes light/dark theme persistence respecting `prefers-color-scheme`.
   */
  function initThemeToggle() {
    const toggleBtn = document.getElementById('themeToggleBtn');
    if (!toggleBtn) return;

    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const prefersDark = global.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const initialTheme = savedTheme || (prefersDark ? 'dark' : 'light');

    function applyTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      toggleBtn.innerHTML = theme === 'dark' ? '&#9788;' : '&#9790;';
      toggleBtn.setAttribute('aria-pressed', String(theme === 'dark'));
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

    subscribe(EVENTS.API_STATUS_CHANGED, (detail) => {
      if (detail.status === 'loading') {
        screenEl.classList.remove('hidden');
        loadingEl.classList.remove('hidden');
        errorEl.classList.add('hidden');
      } else if (detail.status === 'error') {
        screenEl.classList.remove('hidden');
        loadingEl.classList.add('hidden');
        errorEl.classList.remove('hidden');
        errorTextEl.textContent = detail.message || 'Network Connection Error';
        rateTimestampEl.textContent = `Offline / fallback mode • Base: ${detail.targetCurrency}`;
      } else if (detail.status === 'ready') {
        screenEl.classList.add('hidden');
        loadingEl.classList.add('hidden');
        errorEl.classList.add('hidden');
        rateTimestampEl.textContent = `Live Frankfurter rates (${detail.date}) • Base: ${detail.targetCurrency}`;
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
    const formController = initExpenseForm({
      form: document.getElementById('expenseForm'),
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
          showToast('Expense updated.');
        } else {
          appState.expenses.push({
            ...payload,
            id: generateExpenseId(),
            originRate
          });
          showToast('Expense added to ledger.');
        }

        saveLedgerConfig({
          targetCurrency: appState.targetCurrency,
          expenses: appState.expenses
        });
        publish(EVENTS.LEDGER_UPDATED, getState());
      },
      onCancelEdit: () => {
        showToast('Edit cancelled.');
      }
    });

    // Module 1, 2 & 4: Expense History Ledger with Broad Event Delegation
    initLedger({
      tableBody: document.getElementById('ledgerTableBody'),
      getState,
      onRemoveExpense: (expenseId) => {
        appState.expenses = appState.expenses.filter((item) => item.id !== expenseId);
        if (formController.getEditingId() === expenseId) {
          formController.resetFormMode();
        }
        saveLedgerConfig({
          targetCurrency: appState.targetCurrency,
          expenses: appState.expenses
        });
        publish(EVENTS.LEDGER_UPDATED, getState());
        showToast('Expense removed.');
      },
      onEditExpense: (expenseId) => {
        const targetExpense = appState.expenses.find((item) => item.id === expenseId);
        if (targetExpense) {
          formController.populateForEdit(targetExpense);
        }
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

    // Target Currency Profile & Controls
    targetCurrencySelect.addEventListener('change', async () => {
      appState.targetCurrency = targetCurrencySelect.value;
      saveLedgerConfig({
        targetCurrency: appState.targetCurrency,
        expenses: appState.expenses
      });
      await fetchLiveExchangeRates(appState.targetCurrency);
    });

    refreshRatesBtn.addEventListener('click', () => {
      fetchLiveExchangeRates(appState.targetCurrency);
    });

    clearLedgerBtn.disabled = appState.expenses.length === 0;
    subscribe(EVENTS.LEDGER_UPDATED, () => {
      clearLedgerBtn.disabled = appState.expenses.length === 0;
    });

    clearLedgerBtn.addEventListener('click', () => {
      if (!appState.expenses.length) return;
      const cleared = clearStoredExpenses(appState.targetCurrency);
      appState.expenses = cleared.expenses;
      formController.resetFormMode();
      publish(EVENTS.LEDGER_UPDATED, getState());
      showToast('Ledger cleared.');
    });

    // Async/await Frankfurter API bootstrap (upgrades fallback list to full live catalog)
    const currenciesMap = await fetchSupportedCurrencies();
    appState.usingFallbackCurrencies = currenciesMap === FALLBACK_CURRENCIES;
    populateCurrencyDropdowns(currenciesMap, targetCurrencySelect, originCurrencySelect);
    await fetchLiveExchangeRates(appState.targetCurrency);
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})(window);
