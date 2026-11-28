/**
 * @fileoverview LocalStorage Persistence Module (Section III: LocalStorage Structure Requirement)
 *
 * Purpose:
 * Manages reading, validating, and persisting the user's expense ledger configuration
 * in `localStorage` using an explicit, strict schema:
 * {
 *   targetCurrency: string, // Default target currency profile (e.g., "USD")
 *   expenses: Array<{
 *     id: string,           // Distinct ID token (e.g., "exp_1700000000_ab12")
 *     description: string,  // Sanitized expense description
 *     baseAmount: number,   // Positive numeric base amount
 *     originCurrency: string, // Origin fiat currency code (e.g., "EUR")
 *     originRate: number,   // Snapshot or active conversion rate to targetCurrency
 *     splitAssignments: string[] // Multi-party node names
 *   }>
 * }
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const STORAGE_KEY = 'edp_group1_expense_ledger_v1';

  /**
   * Default configuration used when localStorage is empty or corrupted.
   * @returns {{ targetCurrency: string, expenses: Array<Object> }}
   */
  function getDefaultLedgerConfig() {
    return {
      targetCurrency: 'USD',
      expenses: []
    };
  }

  /**
   * Generates a distinct, collision-resistant ID token for each expense element.
   * @returns {string} Unique expense token
   */
  function generateExpenseId() {
    const randomPart = Math.random().toString(36).substring(2, 7);
    return `exp_${Date.now()}_${randomPart}`;
  }

  /**
   * Validates and normalizes a single expense entry against the explicit schema.
   * Returns null if the entry is malformed.
   * @param {unknown} item
   * @returns {Object|null}
   */
  function sanitizeExpenseRecord(item) {
    if (!item || typeof item !== 'object') return null;

    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : generateExpenseId();
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    const baseAmount = Number(item.baseAmount);
    const originCurrency =
      typeof item.originCurrency === 'string' ? item.originCurrency.trim().toUpperCase() : '';
    const originRate = Number(item.originRate);
    const splitAssignments = Array.isArray(item.splitAssignments)
      ? item.splitAssignments.map((n) => String(n).trim()).filter(Boolean)
      : [];

    if (
      !description ||
      !Number.isFinite(baseAmount) ||
      baseAmount <= 0 ||
      !originCurrency ||
      splitAssignments.length === 0
    ) {
      return null;
    }

    return {
      id,
      description,
      baseAmount,
      originCurrency,
      originRate: Number.isFinite(originRate) && originRate > 0 ? originRate : 1,
      splitAssignments
    };
  }

  /**
   * Loads the ledger configuration from localStorage, enforcing the explicit schema.
   * @returns {{ targetCurrency: string, expenses: Array<Object> }}
   */
  function loadLedgerConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return getDefaultLedgerConfig();
      }

      const parsed = JSON.parse(raw);
      const targetCurrency =
        typeof parsed?.targetCurrency === 'string' && parsed.targetCurrency.trim()
          ? parsed.targetCurrency.trim().toUpperCase()
          : 'USD';

      const expenses = Array.isArray(parsed?.expenses)
        ? parsed.expenses.map(sanitizeExpenseRecord).filter(Boolean)
        : [];

      return { targetCurrency, expenses };
    } catch (error) {
      console.warn('[Storage] Failed to parse localStorage schema, resetting to defaults:', error);
      return getDefaultLedgerConfig();
    }
  }

  /**
   * Persists the ledger configuration to localStorage matching the explicit schema.
   * @param {{ targetCurrency: string, expenses: Array<Object> }} config
   */
  function saveLedgerConfig(config) {
    const sanitized = {
      targetCurrency: String(config.targetCurrency || 'USD').toUpperCase(),
      expenses: Array.isArray(config.expenses)
        ? config.expenses.map(sanitizeExpenseRecord).filter(Boolean)
        : []
    };

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    } catch (error) {
      console.warn('[Storage] Failed to persist ledger configuration:', error);
    }
  }

  /**
   * Clears all stored expenses while preserving the selected target currency profile.
   * @param {string} currentTargetCurrency
   * @returns {{ targetCurrency: string, expenses: Array<Object> }}
   */
  function clearStoredExpenses(currentTargetCurrency = 'USD') {
    const nextConfig = {
      targetCurrency: currentTargetCurrency,
      expenses: []
    };
    saveLedgerConfig(nextConfig);
    return nextConfig;
  }

  EDP.storage = {
    getDefaultLedgerConfig,
    generateExpenseId,
    loadLedgerConfig,
    saveLedgerConfig,
    clearStoredExpenses
  };
})(window);
