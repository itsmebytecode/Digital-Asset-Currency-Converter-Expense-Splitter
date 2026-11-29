/**
 * @fileoverview Expense History Ledger Module (Module 1, 2 & 4)
 *
 * Purpose:
 * 1. Renders the expense history ledger table and localized item totals.
 * 2. Implements broad event delegation on `ledgerTableBody` to handle item
 *    removals, edits, and sample loading via event bubble monitoring
 *    (`event.target.closest('[data-action]')`).
 * 3. Subscribes to `EVENTS.RATES_UPDATED` and `EVENTS.LEDGER_UPDATED` via the
 *    Pub-Sub bus so localized item totals synchronize automatically.
 * 4. Demonstrates deterministic cleanup of event listeners during list refreshes
 *    using `AbortController`.
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const { EVENTS, subscribe, publish } = EDP.pubsub;
  const { resolveConversionRate } = EDP.api;

  const EDIT_ICON =
    '<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.33 2.67a1.41 1.41 0 0 1 2 2L5.5 12.5l-3 .75.75-3 8.08-7.58Z"/></svg>';
  const TRASH_ICON =
    '<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.65 8.2a1 1 0 0 0 1 .92h3.7a1 1 0 0 0 1-.92l.65-8.2"/></svg>';

  /**
   * Formats a numeric value cleanly to 2 decimal places with its currency code.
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
   * Escapes HTML special characters before inserting user strings into DOM templates.
   * @param {string} text
   * @returns {string}
   */
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  }

  /**
   * Initializes the Expense History Ledger controller.
   *
   * @param {Object} options
   * @param {HTMLTableSectionElement} options.tableBody
   * @param {() => { targetCurrency: string, expenses: Array<Object>, rates: Record<string, number> }} options.getState
   * @param {() => string|null} [options.getEditingId]
   * @param {() => string|null} [options.consumeHighlightedId]
   * @param {(expenseId: string) => void} options.onRemoveExpense
   * @param {(expenseId: string) => void} options.onEditExpense
   * @param {() => void} [options.onLoadSample]
   */
  function initLedger({
    tableBody,
    getState,
    getEditingId,
    consumeHighlightedId,
    onRemoveExpense,
    onEditExpense,
    onLoadSample
  }) {
    /**
     * AbortController dedicated to cleaning up refresh-scoped listeners
     * whenever the ledger list is re-rendered.
     * @type {AbortController | null}
     */
    let refreshAbortController = null;

    /**
     * Renders all expense rows and recalculates localized item totals.
     * Cleans up any previous refresh-scoped listeners before binding fresh ones.
     */
    function renderLedger() {
      // Module 4: Clean up prior refresh-scoped listeners before re-rendering
      if (refreshAbortController) {
        refreshAbortController.abort();
      }
      refreshAbortController = new AbortController();
      const { signal } = refreshAbortController;

      const { targetCurrency, expenses, rates } = getState();
      const editingId = getEditingId?.() || null;
      const highlightedId = consumeHighlightedId?.() || null;

      if (!expenses.length) {
        tableBody.innerHTML = `
          <tr class="empty-row">
            <td colspan="6">
              <div class="empty-ledger-box">
                <p>No expenses logged yet. Add an entry above or load a sample multi-currency tab to explore live splits.</p>
                <button type="button" class="btn btn-outline btn-sm" data-action="load-sample">
                  Load Sample Tab
                </button>
              </div>
            </td>
          </tr>
        `;
        return;
      }

      tableBody.innerHTML = expenses
        .map((expense) => {
          const activeRate = resolveConversionRate(
            expense.originCurrency,
            targetCurrency,
            rates,
            expense.originRate
          );
          const convertedTotal = expense.baseAmount * activeRate;
          const perPartyShare = convertedTotal / expense.splitAssignments.length;
          const isEditing = editingId === expense.id;
          const isArriving = highlightedId === expense.id;

          const rowClasses = [
            isEditing ? 'is-editing-row' : '',
            isArriving ? 'row-arrive' : ''
          ]
            .filter(Boolean)
            .join(' ');

          const nodeTags = expense.splitAssignments
            .map((node) => `<span class="node-tag">${escapeHtml(node)}</span>`)
            .join('');

          return `
            <tr data-expense-id="${escapeHtml(expense.id)}"${rowClasses ? ` class="${rowClasses}"` : ''}>
              <td class="col-desc" data-label="Description">
                <strong>${escapeHtml(expense.description)}</strong>${isEditing ? '<span class="editing-row-pill">Editing</span>' : ''}
              </td>
              <td class="mono col-num" data-label="Base amount">${formatMoney(expense.baseAmount, expense.originCurrency)}</td>
              <td class="mono col-num" data-label="Rate">1 ${escapeHtml(expense.originCurrency)} = ${activeRate.toFixed(4)} ${escapeHtml(targetCurrency)}</td>
              <td class="mono col-num col-converted" data-label="Converted total"><strong>${formatMoney(convertedTotal, targetCurrency)}</strong></td>
              <td class="col-splits" data-label="Participants">
                <div>${nodeTags}</div>
                <small class="meta-text mono">${formatMoney(perPartyShare, targetCurrency)} / person</small>
              </td>
              <td class="col-actions">
                <div class="action-group">
                  <button type="button" class="btn btn-text btn-sm" data-action="edit" data-id="${escapeHtml(expense.id)}" aria-label="Edit ${escapeHtml(expense.description)}">
                    ${EDIT_ICON}
                    <span>Edit</span>
                  </button>
                  <button type="button" class="btn btn-text btn-text-danger btn-sm" data-action="remove" data-id="${escapeHtml(expense.id)}" aria-label="Remove ${escapeHtml(expense.description)}">
                    ${TRASH_ICON}
                    <span>Remove</span>
                  </button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      // Refresh-scoped keyboard accessibility listener (automatically cleaned up on next render)
      tableBody.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Delete' && event.target.closest('tr[data-expense-id]')) {
            const row = event.target.closest('tr[data-expense-id]');
            const id = row.getAttribute('data-expense-id');
            if (id) onRemoveExpense(id);
          }
        },
        { signal }
      );
    }

    // Module 1 & 2: Broad Event Delegation on the expense history ledger container
    // Monitors bubbling click events from any Edit, Remove, or Sample button inside `tableBody`.
    tableBody.addEventListener('click', (event) => {
      const actionButton = event.target.closest('[data-action]');
      if (!actionButton || !tableBody.contains(actionButton)) return;

      const action = actionButton.getAttribute('data-action');
      if (action === 'load-sample') {
        onLoadSample?.();
        return;
      }

      const expenseId = actionButton.getAttribute('data-id');
      if (!expenseId) return;

      if (action === 'remove') {
        onRemoveExpense(expenseId);
      } else if (action === 'edit') {
        onEditExpense(expenseId);
        publish(EVENTS.EXPENSE_EDIT_REQUESTED, { id: expenseId });
      }
    });

    // Module 4: Subscribe to global rate & ledger updates so localized item totals sync automatically
    subscribe(EVENTS.RATES_UPDATED, renderLedger);
    subscribe(EVENTS.LEDGER_UPDATED, renderLedger);

    // Initial render
    renderLedger();

    return { renderLedger };
  }

  EDP.ledger = {
    initLedger
  };
})(window);
