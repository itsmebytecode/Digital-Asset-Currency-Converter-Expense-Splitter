/**
 * @fileoverview Frankfurter Exchange Rates API Service (Module 3)
 *
 * Purpose:
 * Implements asynchronous `async/await` data-fetching flows against the
 * Frankfurter Open Exchange Rates API (`https://api.frankfurter.app/` &
 * `https://api.frankfurter.dev/v1/`).
 *
 * Supports both `http://localhost` (via same-origin `./api/proxy.php` or direct CORS)
 * and `file://` direct file opening (via `https://api.frankfurter.dev/v1/` or
 * `http://localhost/EDP/api/proxy.php`).
 *
 * Broadcasts user-facing state transitions ("loading", "error", "ready") via the
 * Pub-Sub bus so the UI renders non-blocking "Loading Data", "Network Connection Error",
 * and "Retry Action" state screens without freezing the workspace.
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const { EVENTS, publish } = EDP.pubsub;

  const REQUEST_TIMEOUT_MS = 10000;

  /** Active AbortController for latest rates requests to prevent race conditions */
  let activeRatesAbortController = null;
  let latestRequestToken = 0;

  /**
   * Fallback currency catalog used immediately on boot and if offline.
   */
  const FALLBACK_CURRENCIES = {
    AUD: 'Australian Dollar',
    BRL: 'Brazilian Real',
    CAD: 'Canadian Dollar',
    CHF: 'Swiss Franc',
    CNY: 'Chinese Renminbi Yuan',
    EUR: 'Euro',
    GBP: 'British Pound',
    HKD: 'Hong Kong Dollar',
    INR: 'Indian Rupee',
    JPY: 'Japanese Yen',
    KRW: 'South Korean Won',
    PHP: 'Philippine Peso',
    SGD: 'Singapore Dollar',
    USD: 'United States Dollar'
  };

  /**
   * Helper that performs a fetch with an AbortController timeout to prevent hanging requests.
   * Supports an optional external AbortSignal for race-condition cancellation.
   *
   * @param {string} url
   * @param {number} timeoutMs
   * @param {AbortSignal|null} externalSignal
   * @returns {Promise<Response>}
   */
  async function fetchWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS, externalSignal = null) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      return response;
    } finally {
      clearTimeout(timerId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  /**
   * Builds ordered candidate URLs depending on whether the page is served via HTTP or file://.
   * @param {string} endpoint
   * @param {Record<string,string>} params
   * @returns {string[]}
   */
  function buildCandidateUrls(endpoint, params = {}) {
    const qs = new URLSearchParams(params).toString();
    const proxyQs = new URLSearchParams({ endpoint, ...params }).toString();
    const candidates = [];

    if (global.location.protocol !== 'file:') {
      candidates.push(`./api/proxy.php?${proxyQs}`);
    }

    // Frankfurter successor & primary public endpoints (CORS enabled)
    candidates.push(`https://api.frankfurter.dev/v1${endpoint}${qs ? '?' + qs : ''}`);
    candidates.push(`https://api.frankfurter.app${endpoint}${qs ? '?' + qs : ''}`);

    if (global.location.protocol === 'file:') {
      candidates.push(`http://localhost/EDP/api/proxy.php?${proxyQs}`);
    }

    return candidates;
  }

  /**
   * Tries candidate endpoints sequentially until one succeeds with valid JSON.
   *
   * @param {string} endpoint - e.g. "/currencies" or "/latest"
   * @param {Record<string,string>} params - Query params (e.g. { from: "USD" })
   * @param {AbortSignal|null} signal
   * @returns {Promise<any>} Parsed JSON
   */
  async function apiFetch(endpoint, params = {}, signal = null) {
    const urls = buildCandidateUrls(endpoint, params);
    let lastError = new Error('Network Connection Error');

    for (const url of urls) {
      try {
        const response = await fetchWithTimeout(url, REQUEST_TIMEOUT_MS, signal);
        const data = await response.json();
        if (data && !data.error) {
          return data;
        }
      } catch (error) {
        // Re-throw immediately if cancelled by a newer user request
        if (signal?.aborted) {
          throw error;
        }
        lastError = error;
      }
    }

    throw lastError;
  }

  /**
   * Fetches the list of supported fiat currencies from Frankfurter API.
   * Falls back gracefully to `FALLBACK_CURRENCIES` if offline.
   *
   * @returns {Promise<Record<string, string>>} Map of currency code -> currency name
   */
  async function fetchSupportedCurrencies() {
    try {
      const data = await apiFetch('/currencies');
      return data && typeof data === 'object' ? data : FALLBACK_CURRENCIES;
    } catch (error) {
      console.warn('[API] Could not fetch currency list, using fallback:', error.message);
      return FALLBACK_CURRENCIES;
    }
  }

  /**
   * Fetches live exchange rates relative to `targetCurrency` using async/await.
   * Emits Module 3 state screen notifications ("loading" -> "ready" or "error")
   * and broadcasts `EVENTS.RATES_UPDATED` on success so all subscribers synchronize.
   *
   * @param {string} targetCurrency - ISO currency code (e.g., "USD")
   * @returns {Promise<{ base: string, date: string, rates: Record<string, number> } | null>}
   */
  async function fetchLiveExchangeRates(targetCurrency) {
    const normalizedTarget = String(targetCurrency || 'USD').toUpperCase();

    // Cancel any superseded in-flight request to prevent stale rate overwrites
    if (activeRatesAbortController) {
      activeRatesAbortController.abort();
    }
    activeRatesAbortController = new AbortController();
    const requestToken = ++latestRequestToken;

    publish(EVENTS.API_STATUS_CHANGED, {
      status: 'loading',
      targetCurrency: normalizedTarget
    });

    try {
      const data = await apiFetch('/latest', { from: normalizedTarget }, activeRatesAbortController.signal);

      if (requestToken !== latestRequestToken) return null;

      if (!data || !data.rates || typeof data.rates !== 'object') {
        throw new Error('Malformed exchange rate payload received from Frankfurter API.');
      }

      const ratePayload = {
        base: normalizedTarget,
        date: data.date || new Date().toISOString().slice(0, 10),
        rates: { ...data.rates, [normalizedTarget]: 1 }
      };

      publish(EVENTS.API_STATUS_CHANGED, {
        status: 'ready',
        date: ratePayload.date,
        targetCurrency: normalizedTarget
      });
      publish(EVENTS.RATES_UPDATED, ratePayload);

      return ratePayload;
    } catch (error) {
      if (requestToken !== latestRequestToken) return null;

      const message =
        error.name === 'AbortError'
          ? 'Request timed out while contacting Frankfurter API.'
          : error.message || 'Network Connection Error';

      publish(EVENTS.API_STATUS_CHANGED, {
        status: 'error',
        message,
        targetCurrency: normalizedTarget
      });

      return null;
    }
  }

  /**
   * Computes the exchange rate multiplier from `originCurrency` to `targetCurrency`.
   *
   * Frankfurter returns `rates[origin]` = units of `origin` per 1 `target`.
   * Therefore: 1 unit of `origin` = (1 / rates[origin]) units of `target`.
   *
   * @param {string} originCurrency
   * @param {string} targetCurrency
   * @param {Record<string, number>} ratesMap - Rates keyed by currency code relative to targetCurrency
   * @param {number} [fallbackRate=1] - Stored snapshot rate used if live rates are unavailable
   * @returns {number} Multiplier to convert originCurrency -> targetCurrency
   */
  function resolveConversionRate(originCurrency, targetCurrency, ratesMap, fallbackRate = 1) {
    const origin = String(originCurrency || '').toUpperCase();
    const target = String(targetCurrency || '').toUpperCase();

    if (!origin || !target || origin === target) {
      return 1;
    }

    const rateFromTarget = ratesMap?.[origin];
    if (Number.isFinite(rateFromTarget) && rateFromTarget > 0) {
      return 1 / rateFromTarget;
    }

    return Number.isFinite(fallbackRate) && fallbackRate > 0 ? fallbackRate : 1;
  }

  EDP.api = {
    FALLBACK_CURRENCIES,
    fetchSupportedCurrencies,
    fetchLiveExchangeRates,
    resolveConversionRate
  };
})(window);
