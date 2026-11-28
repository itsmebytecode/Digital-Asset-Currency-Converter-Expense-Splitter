/**
 * @fileoverview Expense Form Submission & Constraint Validation Module (Module 1 & 2)
 *
 * Purpose:
 * 1. Intercepts form submissions via `event.preventDefault()` to compute dynamic
 *    ledger updates natively without full-page reloads.
 * 2. Enforces input sanitization and non-empty checks using the HTML5
 *    Constraint Validation API (`setCustomValidity`, `checkValidity`, `validity`).
 * 3. Provides real-time per-field validation (without prematurely flagging untouched
 *    fields) and a live multi-party split preview.
 * 4. Supports both creating new expenses and editing existing ones.
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});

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
   * Initializes form submission interception and Constraint Validation API wiring.
   *
   * @param {Object} options
   * @param {HTMLFormElement} options.form
   * @param {(payload: { id: string|null, description: string, baseAmount: number, originCurrency: string, splitAssignments: string[] }) => void} options.onValidSubmit
   * @param {() => void} options.onCancelEdit
   * @returns {{ populateForEdit: (expense: Object) => void, resetFormMode: () => void, getEditingId: () => string|null }}
   */
  function initExpenseForm({ form, onValidSubmit, onCancelEdit }) {
    const idInput = form.querySelector('#editingExpenseId');
    const descInput = form.querySelector('#expenseDescription');
    const amountInput = form.querySelector('#expenseAmount');
    const currencySelect = form.querySelector('#originCurrency');
    const splitInput = form.querySelector('#splitAssignments');
    const splitPreview = form.querySelector('#splitPreview');

    const descError = form.querySelector('#descriptionError');
    const amountError = form.querySelector('#amountError');
    const currencyError = form.querySelector('#currencyError');
    const splitError = form.querySelector('#splitError');

    const submitBtn = form.querySelector('#submitExpenseBtn');
    const cancelBtn = form.querySelector('#cancelEditBtn');
    const modeBadge = document.querySelector('#formModeBadge');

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
      } else if (targetField === currencySelect) {
        currencySelect.setCustomValidity('');
        if (!currencySelect.value.trim()) {
          currencySelect.setCustomValidity('Please select an origin currency.');
        }
        renderFieldValidity(currencySelect, currencyError);
      } else if (targetField === splitInput) {
        const nodes = parseSplitAssignments(splitInput.value);
        splitInput.setCustomValidity('');
        if (nodes.length === 0) {
          splitInput.setCustomValidity('Enter at least one valid participant name.');
        }
        renderFieldValidity(splitInput, splitError);
        renderSplitPreview(nodes);
      }
    }

    /**
     * Renders live participant node chips below the split input.
     * @param {string[]} nodes
     */
    function renderSplitPreview(nodes) {
      if (!splitPreview) return;
      if (nodes.length === 0) {
        splitPreview.innerHTML =
          '<small class="hint-text">Separate participant names with commas for an equal split.</small>';
        return;
      }

      splitPreview.innerHTML =
        nodes.map((n) => `<span class="node-tag">${escapeHtml(n)}</span>`).join('') +
        `<small class="hint-text">${nodes.length} node${nodes.length > 1 ? 's' : ''} (equal split)</small>`;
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
     * Resets the form back to "New Entry" mode and clears validation UI.
     */
    function resetFormMode() {
      form.reset();
      idInput.value = '';
      submitBtn.textContent = 'Add Expense';
      modeBadge.textContent = 'New Entry';
      modeBadge.classList.remove('is-editing');
      cancelBtn.classList.add('hidden');
      renderSplitPreview([]);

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

      submitBtn.textContent = 'Save Changes';
      modeBadge.textContent = 'Editing Entry';
      modeBadge.classList.add('is-editing');
      cancelBtn.classList.remove('hidden');

      validateAllFields();
      descInput.focus();
    }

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
      getEditingId: () => idInput.value.trim() || null
    };
  }

  EDP.formValidation = {
    sanitizeText,
    parseSplitAssignments,
    initExpenseForm
  };
})(window);
