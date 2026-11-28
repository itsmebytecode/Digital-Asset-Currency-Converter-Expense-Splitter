/**
 * @fileoverview Expense History Ledger Module (Module 1, 2 & 4)
 *
 * Purpose:
 * 1. Renders the expense history ledger table and localized item totals.
 * 2. Implements broad event delegation on `ledgerTableBody` to handle item
 *    removals and edits via event bubble monitoring (`event.target.closest('[data-action]')`).
 * 3. Subscribes to `EVENTS.RATES_UPDATED` and `EVENTS.LEDGER_UPDATED` via the
 *    Pub-Sub bus so localized item totals synchronize automatically.
 * 4. Demonstrates deterministic cleanup of event listeners during list refreshes
 *    using `AbortController`.
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const { EVENTS, subscribe, publish } = EDP.pubsub;
  const { resolveConversionRate } = EDP.api;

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
   * @param {(expenseId: string) => void} options.onRemoveExpense
   * @param {(expenseId: string) => void} options.onEditExpense
   */
  function initLedger({ tableBody, getState, onRemoveExpense, onEditExpense }) {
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

      if (!expenses.length) {
        tableBody.innerHTML = `
          <tr class="empty-row">
            <td colspan="6">No expenses logged yet. Use the form above to add your first entry.</td>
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

          const nodeTags = expense.splitAssignments
            .map((node) => `<span class="node-tag">${escapeHtml(node)}</span>`)
            .join('');

          return `
            <tr data-expense-id="${escapeHtml(expense.id)}">
              <td><strong>${escapeHtml(expense.description)}</strong></td>
              <td class="mono col-num">${formatMoney(expense.baseAmount, expense.originCurrency)}</td>
              <td class="mono col-num">1 ${escapeHtml(expense.originCurrency)} = ${activeRate.toFixed(4)} ${escapeHtml(targetCurrency)}</td>
              <td class="mono col-num"><strong>${formatMoney(convertedTotal, targetCurrency)}</strong></td>
              <td>
                <div>${nodeTags}</div>
                <small class="meta-text mono">${formatMoney(perPartyShare, targetCurrency)} / node</small>
              </td>
              <td class="col-actions">
                <div class="action-group">
                  <button type="button" class="btn btn-text btn-sm" data-action="edit" data-id="${escapeHtml(expense.id)}">
                    Edit
                  </button>
                  <button type="button" class="btn btn-text btn-text-danger btn-sm" data-action="remove" data-id="${escapeHtml(expense.id)}">
                    Remove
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
    // Monitors bubbling click events from any Edit or Remove button inside `tableBody`.
    tableBody.addEventListener('click', (event) => {
      const actionButton = event.target.closest('[data-action]');
      if (!actionButton || !tableBody.contains(actionButton)) return;

      const action = actionButton.getAttribute('data-action');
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
