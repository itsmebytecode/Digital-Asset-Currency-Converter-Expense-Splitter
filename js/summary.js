/**
 * @fileoverview Visual Calculated Summary Matrices Module (Module 4)
 *
 * Purpose:
 * Subscribes to `EVENTS.RATES_UPDATED` and `EVENTS.LEDGER_UPDATED` on the global
 * Pub-Sub / CustomEvent bus. Whenever raw rate data or expense items change, this
 * module automatically recalculates and synchronizes:
 * - Total Converted Ledger Value (with smooth numeric interpolation)
 * - Logged Expense Count & Active Participant Nodes
 * - Multi-Party Split Matrix (per-node owed totals in target currency)
 * - Origin Currency Breakdown Matrix (subtotal per origin currency & converted value)
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const { EVENTS, subscribe } = EDP.pubsub;
  const { resolveConversionRate } = EDP.api;

  /**
   * Formats a numeric value cleanly with 2 decimal places and currency code.
   * @param {number} amount
   * @param {string} currency
   * @returns {string}
   */
  function formatMoney(amount, currency) {
    return `${Number(amount).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} ${currency}`;
  }

  /**
   * Escapes HTML special characters for safe DOM rendering.
   * @param {string} text
   * @returns {string}
   */
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  }

  /**
   * Returns an uppercase single-character initial for a participant avatar badge.
   * @param {string} name
   * @returns {string}
   */
  function getInitial(name) {
    const trimmed = String(name || '').trim();
    return trimmed ? trimmed.charAt(0).toUpperCase() : '?';
  }

  /**
   * Smoothly tweens a numeric KPI element between previous and next values.
   * Respects `prefers-reduced-motion` and snaps immediately on first paint.
   */
  function createKpiAnimator() {
    const activeFrames = new WeakMap();
    const lastValues = new WeakMap();

    return function animateValue(el, nextValue, formatter, shouldAnimate) {
      const prevFrame = activeFrames.get(el);
      if (prevFrame) {
        cancelAnimationFrame(prevFrame);
      }

      const reducedMotion = global.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const startValue = lastValues.has(el) ? lastValues.get(el) : nextValue;
      lastValues.set(el, nextValue);

      if (!shouldAnimate || reducedMotion || startValue === nextValue) {
        el.textContent = formatter(nextValue);
        el.classList.remove('is-updating');
        return;
      }

      const durationMs = 260;
      const startTime = performance.now();
      el.classList.add('is-updating');

      function step(now) {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        // Natural cubic ease-out
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = startValue + (nextValue - startValue) * eased;
        el.textContent = formatter(current);

        if (progress < 1) {
          activeFrames.set(el, requestAnimationFrame(step));
        } else {
          el.textContent = formatter(nextValue);
          el.classList.remove('is-updating');
          activeFrames.delete(el);
        }
      }

      activeFrames.set(el, requestAnimationFrame(step));
    };
  }

  /**
   * Initializes the Visual Calculated Summary Matrices controller.
   *
   * @param {Object} options
   * @param {HTMLElement} options.totalConvertedEl
   * @param {HTMLElement} options.totalCountEl
   * @param {HTMLElement} options.totalNodesEl
   * @param {HTMLElement} options.partyMatrixEl
   * @param {HTMLElement} options.currencyMatrixEl
   * @param {() => { targetCurrency: string, expenses: Array<Object>, rates: Record<string, number> }} options.getState
   */
  function initSummaryMatrices({
    totalConvertedEl,
    totalCountEl,
    totalNodesEl,
    partyMatrixEl,
    currencyMatrixEl,
    getState
  }) {
    const animateKpi = createKpiAnimator();
    let hasRenderedOnce = false;

    /**
     * Computes and renders all KPIs and summary matrices from current state.
     */
    function renderSummary() {
      const { targetCurrency, expenses, rates } = getState();

      let grandTotalConverted = 0;
      /** @type {Map<string, { displayName: string, owedTarget: number }>} */
      const partyTotals = new Map();
      /** @type {Map<string, { originTotal: number, convertedTotal: number }>} */
      const currencyTotals = new Map();

      for (const expense of expenses) {
        const activeRate = resolveConversionRate(
          expense.originCurrency,
          targetCurrency,
          rates,
          expense.originRate
        );
        const convertedAmount = expense.baseAmount * activeRate;
        grandTotalConverted += convertedAmount;

        // Accumulate origin currency breakdown
        const currEntry = currencyTotals.get(expense.originCurrency) || {
          originTotal: 0,
          convertedTotal: 0
        };
        currEntry.originTotal += expense.baseAmount;
        currEntry.convertedTotal += convertedAmount;
        currencyTotals.set(expense.originCurrency, currEntry);

        // Accumulate multi-party split assignments
        const perNodeShare = convertedAmount / expense.splitAssignments.length;
        for (const node of expense.splitAssignments) {
          const key = node.toLowerCase();
          const existing = partyTotals.get(key) || { displayName: node, owedTarget: 0 };
          existing.owedTarget += perNodeShare;
          partyTotals.set(key, existing);
        }
      }

      // Update top-level KPIs with smooth numeric interpolation after initial render
      animateKpi(
        totalConvertedEl,
        grandTotalConverted,
        (val) => formatMoney(val, targetCurrency),
        hasRenderedOnce
      );
      animateKpi(totalCountEl, expenses.length, (val) => String(Math.round(val)), hasRenderedOnce);
      animateKpi(totalNodesEl, partyTotals.size, (val) => String(Math.round(val)), hasRenderedOnce);
      hasRenderedOnce = true;

      // Render Multi-Party Split Matrix (hairline rows with grounded proportion track)
      if (partyTotals.size === 0) {
        partyMatrixEl.innerHTML =
          '<p class="empty-state">Add an expense with participants to compute individual shares.</p>';
      } else {
        partyMatrixEl.innerHTML = Array.from(partyTotals.values())
          .sort((a, b) => b.owedTarget - a.owedTarget)
          .map((party) => {
            const pct =
              grandTotalConverted > 0 ? (party.owedTarget / grandTotalConverted) * 100 : 0;
            return `
              <div class="matrix-row">
                <div class="matrix-row-top">
                  <span class="matrix-row-label">
                    <span class="matrix-avatar" aria-hidden="true">${escapeHtml(getInitial(party.displayName))}</span>
                    <span>${escapeHtml(party.displayName)}</span>
                    <span class="matrix-pct">${pct.toFixed(1)}%</span>
                  </span>
                  <span class="matrix-row-values">
                    <strong>${formatMoney(party.owedTarget, targetCurrency)}</strong>
                  </span>
                </div>
                <div class="matrix-track" aria-hidden="true">
                  <span class="matrix-bar" style="width: ${Math.min(100, pct).toFixed(1)}%"></span>
                </div>
              </div>
            `;
          })
          .join('');
      }

      // Render Origin Currency Breakdown Matrix (hairline rows with entry count)
      if (currencyTotals.size === 0) {
        currencyMatrixEl.innerHTML =
          '<p class="empty-state">Logged origin currencies and converted totals will appear here.</p>';
      } else {
        currencyMatrixEl.innerHTML = Array.from(currencyTotals.entries())
          .map(([currency, totals]) => {
            const count = expenses.filter((e) => e.originCurrency === currency).length;
            return `
              <div class="matrix-row">
                <div class="matrix-row-top">
                  <span class="matrix-row-label">
                    <span class="matrix-code-badge">${escapeHtml(currency)}</span>
                    <span class="matrix-pct">${count} ${count === 1 ? 'entry' : 'entries'}</span>
                  </span>
                  <span class="matrix-row-values">
                    <strong>${formatMoney(totals.originTotal, currency)}</strong>
                    <small class="meta-text mono">&asymp; ${formatMoney(totals.convertedTotal, targetCurrency)}</small>
                  </span>
                </div>
              </div>
            `;
          })
          .join('');
      }
    }

    // Module 4: Synchronize automatically whenever rates or ledger items update
    subscribe(EVENTS.RATES_UPDATED, renderSummary);
    subscribe(EVENTS.LEDGER_UPDATED, renderSummary);

    // Initial render
    renderSummary();

    return { renderSummary };
  }

  EDP.summary = {
    initSummaryMatrices
  };
})(window);
