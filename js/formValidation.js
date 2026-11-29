/**
 * @fileoverview Expense Form Submission & Constraint Validation Module (Module 1 & 2)
 *
 * Purpose:
 * 1. Intercepts form submissions via `event.preventDefault()` to compute dynamic
 *    ledger updates natively without full-page reloads.
 * 2. Enforces input sanitization and non-empty checks using the HTML5
 *    Constraint Validation API (`setCustomValidity`, `checkValidity`, `validity`).
 * 3. Provides real-time per-field validation (without prematurely flagging untouched
 *    fields), live currency conversion readouts, quick-add participant chips, and a
 *    live multi-party split preview.
 * 4. Supports both creating new expenses and editing existing ones.
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});
  const { resolveConversionRate } = EDP.api;

  /**
   * Sanitizes free-text input by stripping HTML tags and collapsing extra whitespace.
   * @param {string} value
   * @returns {string}
   */
  function sanitizeText(value) {
    return String(value || '')
      .replace(/[<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Parses and sanitizes comma-separated multi-party node names.
   * Deduplicates entries case-insensitively while preserving display casing.
   *
   * @param {string} rawInput
   * @returns {string[]}
   */
  function parseSplitAssignments(rawInput) {
    const seen = new Set();
    const nodes = [];

    for (const part of String(rawInput || '').split(',')) {
      const clean = sanitizeText(part);
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        nodes.push(clean);
      }
    }

    return nodes;
  }

  /**
   * Escapes HTML special characters for safe preview chip rendering.
   * @param {string} text
   * @returns {string}
   */
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  }

  /**
   * Formats a numeric value to 2 decimal places with its currency code.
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
   * Initializes form submission interception and Constraint Validation API wiring.
   *
   * @param {Object} options
   * @param {HTMLFormElement} options.form
   * @param {() => { targetCurrency: string, rates: Record<string, number>, recentNodes: string[] }} [options.getContext]
   * @param {(payload: { id: string|null, description: string, baseAmount: number, originCurrency: string, splitAssignments: string[] }) => void} options.onValidSubmit
   * @param {() => void} options.onCancelEdit
   * @returns {{ populateForEdit: (expense: Object) => void, resetFormMode: () => void, getEditingId: () => string|null, refreshLivePreview: () => void }}
   */
  function initExpenseForm({ form, getContext, onValidSubmit, onCancelEdit }) {
    const idInput = form.querySelector('#editingExpenseId');
    const descInput = form.querySelector('#expenseDescription');
    const amountInput = form.querySelector('#expenseAmount');
    const currencySelect = form.querySelector('#originCurrency');
    const splitInput = form.querySelector('#splitAssignments');
    const splitPreview = form.querySelector('#splitPreview');
    const liveReadout = form.querySelector('#liveConversionReadout');
    const quickChipsEl = form.querySelector('#quickParticipantChips');

    const descError = form.querySelector('#descriptionError');
    const amountError = form.querySelector('#amountError');
    const currencyError = form.querySelector('#currencyError');
    const splitError = form.querySelector('#splitError');

    const submitBtn = form.querySelector('#submitExpenseBtn');
    const submitBtnLabel = submitBtn?.querySelector('span') || submitBtn;
    const cancelBtn = form.querySelector('#cancelEditBtn');
    const modeBadge = document.querySelector('#formModeBadge');

    function readContext() {
      return (
        getContext?.() || {
          targetCurrency: 'USD',
          rates: {},
          recentNodes: []
        }
      );
    }

    /**
     * Updates the live currency conversion readout strip inside the form.
     */
    function renderLiveConversion() {
      if (!liveReadout) return;
      const numericAmount = Number(amountInput.value);
      const originCurrency = currencySelect.value.trim().toUpperCase();
      const { targetCurrency, rates } = readContext();

      if (!Number.isFinite(numericAmount) || numericAmount <= 0 || !originCurrency) {
        liveReadout.classList.add('hidden');
        liveReadout.innerHTML = '';
        return;
      }

      const activeRate = resolveConversionRate(originCurrency, targetCurrency, rates, 1);
      const convertedTotal = numericAmount * activeRate;

      liveReadout.classList.remove('hidden');
      liveReadout.innerHTML = `
        <span>Converted total: <strong>${escapeHtml(formatMoney(convertedTotal, targetCurrency))}</strong></span>
        <span class="rate-meta">1 ${escapeHtml(originCurrency)} = ${activeRate.toFixed(4)} ${escapeHtml(targetCurrency)}</span>
      `;
    }

    /**
     * Renders clickable quick-add chips for recent participants already in the ledger.
     */
    function renderQuickParticipants() {
      if (!quickChipsEl) return;
      const { recentNodes } = readContext();
      if (!recentNodes || recentNodes.length === 0) {
        quickChipsEl.classList.add('hidden');
        quickChipsEl.innerHTML = '';
        return;
      }

      const activeSet = new Set(parseSplitAssignments(splitInput.value).map((n) => n.toLowerCase()));
      quickChipsEl.classList.remove('hidden');
      quickChipsEl.innerHTML =
        '<span class="quick-label">Quick add:</span>' +
        recentNodes
          .slice(0, 8)
          .map((name) => {
            const added = activeSet.has(name.toLowerCase());
            return `<button type="button" class="quick-chip${added ? ' is-added' : ''}" data-participant="${escapeHtml(name)}" aria-pressed="${added}">${added ? '&check;' : '+'} ${escapeHtml(name)}</button>`;
          })
          .join('');
    }

    /**
     * Renders live participant node chips and per-node share below the split input.
     * @param {string[]} nodes
     */
    function renderSplitPreview(nodes) {
      if (!splitPreview) return;
      if (nodes.length === 0) {
        splitPreview.innerHTML =
          '<small class="hint-text">Separate participant names with commas for an equal split.</small>';
        return;
      }

      const numericAmount = Number(amountInput.value);
      const originCurrency = currencySelect.value.trim().toUpperCase();
      const { targetCurrency, rates } = readContext();

      let shareText = `${nodes.length} participant${nodes.length > 1 ? 's' : ''} (equal split)`;
      if (Number.isFinite(numericAmount) && numericAmount > 0 && originCurrency) {
        const activeRate = resolveConversionRate(originCurrency, targetCurrency, rates, 1);
        const perShare = (numericAmount * activeRate) / nodes.length;
        shareText = `${nodes.length} participant${nodes.length > 1 ? 's' : ''} &middot; <span class="mono">${escapeHtml(formatMoney(perShare, targetCurrency))}</span> each`;
      }

      splitPreview.innerHTML =
        nodes.map((n) => `<span class="node-tag">${escapeHtml(n)}</span>`).join('') +
        `<small class="hint-text">${shareText}</small>`;
    }

    /**
     * Synchronizes an input's CSS invalid state and error message span with `validationMessage`.
     * @param {HTMLInputElement|HTMLSelectElement} field
     * @param {HTMLElement} errorEl
     */
    function renderFieldValidity(field, errorEl) {
      const isValid = field.checkValidity();
      field.classList.toggle('is-invalid', !isValid);
      errorEl.textContent = isValid ? '' : field.validationMessage;
    }

    /**
     * Validates a single form control using the Constraint Validation API.
     * @param {HTMLInputElement|HTMLSelectElement} targetField
     */
    function validateSingleField(targetField) {
      if (targetField === descInput) {
        const cleanDesc = sanitizeText(descInput.value);
        descInput.setCustomValidity('');
        if (!cleanDesc) {
          descInput.setCustomValidity('Expense description cannot be empty.');
        } else if (cleanDesc.length < 2) {
          descInput.setCustomValidity('Description must be at least 2 characters.');
        }
        renderFieldValidity(descInput, descError);
      } else if (targetField === amountInput) {
        const numericAmount = Number(amountInput.value);
        amountInput.setCustomValidity('');
        if (amountInput.validity.badInput) {
          amountInput.setCustomValidity('Please enter a valid numeric amount.');
        } else if (amountInput.validity.valueMissing || amountInput.value.trim() === '') {
          amountInput.setCustomValidity('Please enter a base amount.');
        } else if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
          amountInput.setCustomValidity('Base amount must be greater than 0.');
        }
        renderFieldValidity(amountInput, amountError);
        renderLiveConversion();
        renderSplitPreview(parseSplitAssignments(splitInput.value));
      } else if (targetField === currencySelect) {
        currencySelect.setCustomValidity('');
        if (!currencySelect.value.trim()) {
          currencySelect.setCustomValidity('Please select an origin currency.');
        }
        renderFieldValidity(currencySelect, currencyError);
        renderLiveConversion();
        renderSplitPreview(parseSplitAssignments(splitInput.value));
      } else if (targetField === splitInput) {
        const nodes = parseSplitAssignments(splitInput.value);
        splitInput.setCustomValidity('');
        if (nodes.length === 0) {
          splitInput.setCustomValidity('Enter at least one valid participant name.');
        }
        renderFieldValidity(splitInput, splitError);
        renderSplitPreview(nodes);
        renderQuickParticipants();
      }
    }

    /**
     * Refreshes dynamic readouts when external rates, target currency, or ledger nodes change.
     */
    function refreshLivePreview() {
      renderLiveConversion();
      renderSplitPreview(parseSplitAssignments(splitInput.value));
      renderQuickParticipants();
    }

    /**
     * Validates all form fields and returns overall form validity.
     * @returns {boolean}
     */
    function validateAllFields() {
      validateSingleField(descInput);
      validateSingleField(amountInput);
      validateSingleField(currencySelect);
      validateSingleField(splitInput);
      return form.checkValidity();
    }

    /**
     * Resets the form back to "New entry" mode and clears validation UI.
     */
    function resetFormMode() {
      form.reset();
      idInput.value = '';
      submitBtnLabel.textContent = 'Add Expense';
      modeBadge.textContent = 'New entry';
      modeBadge.classList.remove('is-editing');
      cancelBtn.classList.add('hidden');
      renderLiveConversion();
      renderSplitPreview([]);
      renderQuickParticipants();

      for (const [field, errEl] of [
        [descInput, descError],
        [amountInput, amountError],
        [currencySelect, currencyError],
        [splitInput, splitError]
      ]) {
        field.setCustomValidity('');
        field.classList.remove('is-invalid');
        errEl.textContent = '';
      }
    }

    /**
     * Populates the form with an existing expense record for editing.
     * @param {Object} expense
     */
    function populateForEdit(expense) {
      idInput.value = expense.id;
      descInput.value = expense.description;
      amountInput.value = expense.baseAmount;
      currencySelect.value = expense.originCurrency;
      splitInput.value = expense.splitAssignments.join(', ');

      submitBtnLabel.textContent = 'Save Changes';
      modeBadge.textContent = 'Editing entry';
      modeBadge.classList.add('is-editing');
      cancelBtn.classList.remove('hidden');

      validateAllFields();
      descInput.focus();
      form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // Quick-add / toggle participant chips via event delegation
    quickChipsEl?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-participant]');
      if (!chip) return;
      const targetName = chip.getAttribute('data-participant');
      if (!targetName) return;

      const currentNodes = parseSplitAssignments(splitInput.value);
      const existsIndex = currentNodes.findIndex(
        (n) => n.toLowerCase() === targetName.toLowerCase()
      );

      if (existsIndex >= 0) {
        currentNodes.splice(existsIndex, 1);
      } else {
        currentNodes.push(targetName);
      }

      splitInput.value = currentNodes.join(', ');
      validateSingleField(splitInput);
    });

    // Validate only the active field on input/change to avoid premature errors on untouched fields
    form.addEventListener('input', (event) => {
      if (event.target.matches('input, select')) {
        validateSingleField(event.target);
      }
    });

    form.addEventListener('change', (event) => {
      if (event.target.matches('select')) {
        validateSingleField(event.target);
      }
    });

    // Intercept form submission via preventDefault() (Module 1 & 2)
    form.addEventListener('submit', (event) => {
      event.preventDefault();

      if (!validateAllFields()) {
        const firstInvalid = form.querySelector(':invalid');
        firstInvalid?.focus();
        return;
      }

      const payload = {
        id: idInput.value.trim() || null,
        description: sanitizeText(descInput.value),
        baseAmount: Number(Number(amountInput.value).toFixed(2)),
        originCurrency: currencySelect.value.trim().toUpperCase(),
        splitAssignments: parseSplitAssignments(splitInput.value)
      };

      onValidSubmit(payload);
      resetFormMode();
    });

    cancelBtn.addEventListener('click', () => {
      resetFormMode();
      onCancelEdit?.();
    });

    return {
      populateForEdit,
      resetFormMode,
      refreshLivePreview,
      getEditingId: () => idInput.value.trim() || null
    };
  }

  EDP.formValidation = {
    sanitizeText,
    parseSplitAssignments,
    initExpenseForm
  };
})(window);
