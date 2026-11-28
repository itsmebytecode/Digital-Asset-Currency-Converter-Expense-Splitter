/**
 * @fileoverview Publish-Subscribe (Pub-Sub) & CustomEvent Bus (Module 4)
 *
 * Purpose:
 * Implements a decoupled global event bus built on top of native `EventTarget`
 * and `CustomEvent`. Whenever raw exchange rate data or ledger expenses are modified,
 * publishers emit a clean global notification so both the visual calculated summary
 * matrices and localized item totals synchronize simultaneously.
 *
 * Supports `AbortSignal` and explicit unsubscribe callbacks to guarantee proper
 * cleanup of event listeners during list refreshes.
 */
((global) => {
  const EDP = (global.EDP = global.EDP || {});

  /**
   * Canonical event names broadcast across the application.
   */
  const EVENTS = Object.freeze({
    RATES_UPDATED: 'rates:updated',
    API_STATUS_CHANGED: 'api:statusChanged',
    LEDGER_UPDATED: 'ledger:updated',
    EXPENSE_EDIT_REQUESTED: 'expense:editRequested'
  });

  /**
   * Global EventTarget instance acting as the Pub-Sub message broker.
   */
  const eventBus = new EventTarget();

  /**
   * Publishes a CustomEvent with an optional detail payload to all active subscribers.
   *
   * @param {string} eventName - One of `EVENTS`
   * @param {any} [detail={}] - Structured payload attached to `event.detail`
   */
  function publish(eventName, detail = {}) {
    const customEvent = new CustomEvent(eventName, { detail });
    eventBus.dispatchEvent(customEvent);
  }

  /**
   * Subscribes a handler to a CustomEvent on the global bus.
   * Automatically unwraps `event.detail` for the listener and supports
   * AbortController signals for deterministic cleanup.
   *
   * @param {string} eventName - Event channel to listen on
   * @param {(detail: any, event: CustomEvent) => void} handler - Callback invoked on publish
   * @param {{ signal?: AbortSignal }} [options={}] - Optional AbortSignal for cleanup
   * @returns {() => void} Explicit unsubscribe function
   */
  function subscribe(eventName, handler, options = {}) {
    const wrappedListener = (event) => {
      handler(event.detail, event);
    };

    eventBus.addEventListener(eventName, wrappedListener, {
      signal: options.signal
    });

    return () => {
      eventBus.removeEventListener(eventName, wrappedListener);
    };
  }

  EDP.pubsub = {
    EVENTS,
    publish,
    subscribe
  };
})(window);
