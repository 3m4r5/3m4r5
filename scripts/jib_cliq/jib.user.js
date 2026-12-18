// ==UserScript==
// @name         JIB online banking helper
// @namespace    local.jib
// @version      0.6.0
// @description  Two-screen CliQ payments with saved contacts (shared across the bank's addresses in the extension), a CliQ button in the top bar, and pasting into the password field.
// @match        https://islamicbank.com.jo/*
// @match        https://www.islamicbank.com.jo/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // ---------------------------------------------------------------- login page

  // The login page cancels paste with a jQuery handler on #txtPassword.
  // Capturing on window runs first, so that handler never sees the event and
  // the browser pastes normally. This never reads the clipboard or the field,
  // and it keeps working when the page rebuilds the field.
  window.addEventListener(
    'paste',
    (event) => {
      if (event.target instanceof Element && event.target.closest('#txtPassword')) {
        event.stopImmediatePropagation();
      }
    },
    true
  );

  // ------------------------------------------------------------------- top bar

  const CLIQ_URL = '/IPSPayment.aspx';

  /** Adds a labelled CliQ button before the calculator icon. */
  function addCliqButton() {
    const calculator = document.querySelector('.navbar li > a[href*="FinanceCalculator"]')?.parentElement;
    if (!calculator) return;
    const link = document.createElement('a');
    link.id = 'jib-cliq-button';
    link.href = CLIQ_URL;
    link.textContent = getComputedStyle(document.body).direction === 'rtl' ? 'الدفع بكليك' : 'Pay with CliQ';
    link.style.cssText =
      'display: inline-block; margin: 0 8px; padding: 8px 18px; border-radius: 8px; background: #0b6b43;' +
      'color: #fff; font-size: 15px; font-weight: 600; line-height: 1.4; white-space: nowrap;';
    const item = document.createElement('li');
    item.style.verticalAlign = 'middle';
    item.append(link);
    calculator.before(item);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addCliqButton);
  else addCliqButton();

  // ---------------------------------------------------------------- CliQ page

  if (location.pathname.toLowerCase() !== CLIQ_URL.toLowerCase()) return;

  // Digits in the bank's code. Typing the last one sends the payment.
  const CODE_LENGTH = 6;

  const CONTACTS_KEY = 'jib-cliq-contacts';
  const SENT_KEY = 'jib-cliq-sent';

  // The bank's order. `bank` is its Arabic text, checked before it is chosen.
  const REASONS = [
    { label: 'To a friend or family member', bank: 'التحويل لصديق أو فرد من عائلة' },
    { label: 'To my own account', bank: 'التحويل لحسابي الشخصي' },
    { label: 'For services or purchases', bank: 'التحويل الى شخص لدفع خدمات أو مشتريات' },
  ];

  // -------------------------------------------------- the bank's original form

  const C = 'ContentPlaceHolder1_';
  const T = C + 'PaymentTypePages_';

  /** A problem to show the user. */
  class StepError extends Error {}

  const byId = (id) => document.getElementById(id);
  const isShown = (el) => !!el && el.getClientRects().length > 0;
  const control = (name) => window.ASPx?.GetControlCollection?.().GetByName(name) ?? null;
  const tidy = (text) => (text || '').replace(/\s+/g, ' ').trim();

  /** Compares Arabic text, ignoring diacritics, tatweel, hidden marks and common spelling variants. */
  const sameText = (a, b) => {
    const plain = (text) =>
      tidy(text)
        .replace(/[\u064b-\u065f\u0670\u0640\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه');
    return plain(a) === plain(b);
  };

  function bankStep() {
    if (isShown(byId(C + 'btn_cer2'))) return 4;
    if (isShown(byId(C + 'btn_otp'))) return 3;
    if (isShown(byId(C + 'btn_Reason'))) return 2;
    if (isShown(byId(T + 'btn_request'))) return 1;
    return 0;
  }

  function bankMessage() {
    const selector = `#${C}ErrorMessage, [id*="ValidationSummary"], .toast-message, .sweet-alert, .swal-modal`;
    const texts = [...document.querySelectorAll(selector)].filter(isShown).map((el) => tidy(el.innerText));
    return [...new Set(texts.filter(Boolean))].join(' ').slice(0, 300);
  }

  async function until(condition, ms, message) {
    const end = Date.now() + ms;
    for (;;) {
      const value = condition();
      if (value) return value;
      if (Date.now() > end) throw new StepError(message);
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  }

  /** Runs `action` and waits for the partial page update it causes. */
  function update(action) {
    const manager = window.Sys.WebForms.PageRequestManager.getInstance();
    if (manager.get_isInAsyncPostBack()) {
      throw new StepError('The bank’s page is still busy. Try again in a moment.');
    }
    return new Promise((resolve, reject) => {
      let timer = setTimeout(() => {
        finish(() => reject(new StepError(bankMessage() || 'The bank’s form did not accept that.')));
      }, 4000);
      const onBegin = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(() => reject(new StepError('The bank took too long to answer.'))), 45000);
      };
      const onEnd = (sender, args) => {
        const error = args.get_error();
        if (error) args.set_errorHandled(true);
        finish(() =>
          error
            ? reject(new StepError('The bank’s server returned an error. Your session may have expired.'))
            : resolve()
        );
      };
      const finish = (settle) => {
        clearTimeout(timer);
        manager.remove_beginRequest(onBegin);
        manager.remove_endRequest(onEnd);
        settle();
      };
      manager.add_beginRequest(onBegin);
      manager.add_endRequest(onEnd);
      try {
        action();
      } catch (error) {
        finish(() => reject(error));
      }
    });
  }

  function press(name) {
    const button = control(name);
    if (!button) throw new StepError('A button is missing from the bank’s page.');
    return update(() => button.DoClick());
  }

  /** Sets a text or number field and checks that the bank's control kept it. */
  function setField(name, value) {
    const field = control(name);
    if (!field) throw new StepError('A field is missing from the bank’s page.');
    field.SetValue(value);
    if (String(field.GetValue()) !== String(value)) {
      throw new StepError('The bank’s form did not keep the value.');
    }
  }

  /** Picks a list item by clicking it, which is what makes the bank notice. */
  async function pickItem(name, index) {
    const list = control(name);
    const wanted = tidy(list.GetItem(index).text);
    list.ShowDropDown();
    const item = await until(
      () =>
        [...document.querySelectorAll(`[id^="${name}"] *`)]
          .filter((el) => !el.children.length && tidy(el.textContent) === wanted && isShown(el))
          .pop(),
      3000,
      'The bank’s list did not open.'
    );
    await update(() => {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        item.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      }
    });
    await until(() => control(name)?.GetSelectedIndex() === index, 5000, 'The bank’s form did not keep the reason.');
  }

  /** Fills in step 1. Nothing is submitted. */
  async function fillFirstStep({ type, value, amount }) {
    if (bankStep() !== 1) throw new StepError('The bank’s form is not on its first step. Start over.');
    if (control(C + 'cmb_BankName')?.GetSelectedIndex() >= 0) {
      throw new StepError('A bank is already chosen on the bank’s page. Start over to clear it.');
    }
    const typeIndex = type === 'mobile' ? 0 : 1;
    if (control(T + 'AliasType').GetSelectedIndex() !== typeIndex) {
      await update(() => byId(`${T}AliasType_RB${typeIndex}_I`).click());
    }
    // The recipient field exists only after the type is chosen.
    const input = await until(
      () => {
        const inputs = [...document.querySelectorAll(`input[type="text"][id^="${T}"]`)].filter(isShown);
        const isMobile = inputs.length === 1 && inputs[0].id === `${T}lblMobileNumber_I`;
        return inputs.length === 1 && isMobile === (type === 'mobile') && control(inputs[0].id.slice(0, -2)) && inputs[0];
      },
      6000,
      'The bank’s recipient field did not appear.'
    );
    setField(input.id.slice(0, -2), value);
    setField(C + 'amount', Number(amount));
  }

  /** Steps 1 and 2. Ends with the bank sending a code. */
  async function requestCode(payment, report) {
    report('Filling in the bank’s form…');
    await fillFirstStep(payment);

    report('Looking up the recipient…');
    await press(T + 'btn_request');
    await until(() => bankStep() === 2, 6000, bankMessage() || 'The bank did not accept the recipient or amount.');

    const name = tidy(byId(C + 'lbl_BeneficiaryName')?.innerText);
    if (!name) throw new StepError('The bank did not show a recipient name.');
    if (Number(tidy(byId(C + 'lbl_Amount')?.innerText).replace(/,/g, '')) !== Number(payment.amount)) {
      throw new StepError('The bank shows a different amount, so this was stopped.');
    }

    // The bank creates its controls in an animation frame, which the browser
    // pauses while the tab is in the background, so wait for them.
    const reasons = await until(
      () => {
        const list = control(C + 'PaymentReason');
        return list?.GetItemCount?.() > 0 && control(C + 'btn_Reason') && list;
      },
      60000,
      'The bank’s list of reasons didn’t load. Keep this tab in front while it works, then start over.'
    );
    const options = Array.from({ length: reasons.GetItemCount() }, (_, i) => tidy(reasons.GetItem(i).text));
    const wanted = REASONS[payment.reason];
    let index = options.findIndex((option) => sameText(option, wanted.bank));
    // On the English site the texts differ, so rely on the order there.
    const isArabic = options.some((option) => /[\u0600-\u06ff]/.test(option));
    if (index < 0 && !isArabic && options.length === REASONS.length) index = payment.reason;
    if (index < 0) {
      throw new StepError(`The bank no longer lists “${wanted.bank}”. Its reasons are: ${options.join(' / ')}`);
    }
    await pickItem(C + 'PaymentReason', index);

    report('Asking the bank for a code…');
    await press(C + 'btn_Reason');
    await until(() => bankStep() === 3, 6000, bankMessage() || 'The bank did not send a code.');
    return name;
  }

  /** Steps 3 and 4. The key image is pressed at most once and never retried. */
  async function pay(payment, code, report) {
    if (bankStep() !== 3) throw new StepError('The bank is no longer asking for a code. Start over.');
    report('Checking the code…');
    setField(C + 'Otp', code);
    await press(C + 'btn_otp');
    await until(() => bankStep() === 4, 4000, bankMessage() || 'The bank did not accept the code.');

    report('Sending the payment…');
    sessionStorage.setItem(SENT_KEY, JSON.stringify({ name: payment.name, amount: payment.amount }));
    saveContact(payment);
    byId(C + 'btn_cer2').click();
    // On success the bank reloads the page, so this code stops running here.
    await new Promise((resolve) => {
      const manager = window.Sys.WebForms.PageRequestManager.getInstance();
      manager.add_endRequest((sender, args) => {
        if (args.get_error()) args.set_errorHandled(true);
        setTimeout(resolve, 6000);
      });
      setTimeout(resolve, 60000);
    });
  }

  // ------------------------------------------------------------------ contacts

  // The extension keeps contacts in its own storage, shared by every address of
  // the bank's site, through bridge.js. Without it (in Tampermonkey) they stay in
  // this address's localStorage.

  let contacts = []; // most recent first
  let shared = null; // whether the extension's storage answered

  const validContacts = (list) =>
    Array.isArray(list)
      ? list.filter((c) => c && typeof c.name === 'string' && typeof c.value === 'string' && c.name && c.value)
      : [];

  function readLocal() {
    try {
      return validContacts(JSON.parse(localStorage.getItem(CONTACTS_KEY)));
    } catch {
      return [];
    }
  }

  function bridge(op, value) {
    return new Promise((resolve, reject) => {
      const id = Math.random().toString(36).slice(2);
      const onMessage = (event) => {
        const data = event.data;
        if (event.source !== window || data?.jibBridge !== 'reply' || data.id !== id) return;
        window.removeEventListener('message', onMessage);
        clearTimeout(timer);
        data.ok ? resolve(data.value) : reject(new Error(data.error));
      };
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMessage);
        reject(new Error('The extension’s storage did not answer.'));
      }, 600);
      window.addEventListener('message', onMessage);
      window.postMessage({ jibBridge: 'request', id, op, value }, location.origin);
    });
  }

  /** Refreshes `contacts`, moving any kept in localStorage into shared storage. */
  async function loadContacts() {
    if (shared !== false) {
      try {
        const stored = validContacts(await bridge('get'));
        const local = readLocal();
        contacts = [...stored, ...local.filter((l) => !stored.some((s) => sameRecipient(s, l)))];
        if (local.length) {
          await bridge('set', contacts);
          localStorage.removeItem(CONTACTS_KEY);
        }
        shared = true;
        return;
      } catch (error) {
        if (shared) console.error('[JIB helper] Could not read contacts:', error);
        else shared = false;
      }
    }
    contacts = readLocal();
  }

  function storeContacts(list) {
    contacts = list;
    const keepLocally = () => localStorage.setItem(CONTACTS_KEY, JSON.stringify(list));
    // Kept locally if the shared write fails, and moved over on the next load.
    if (shared) bridge('set', list).catch(keepLocally);
    else keepLocally();
  }

  const sameRecipient = (a, b) => a.type === b.type && a.value.toLowerCase() === b.value.toLowerCase();
  const findContact = (recipient) => contacts.find((c) => sameRecipient(c, recipient));

  /** Most recent first. Reads first, so changes from other tabs aren't lost. */
  async function saveContact({ type, value, name, reason }) {
    await loadContacts();
    storeContacts([{ type, value, name, reason }, ...contacts.filter((c) => !sameRecipient(c, { type, value }))]);
  }

  async function removeContact(contact) {
    await loadContacts();
    storeContacts(contacts.filter((c) => !sameRecipient(c, contact)));
  }

  // --------------------------------------------------------------------- input

  const latinDigits = (text) =>
    text
      .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x0660)
      .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x06f0)
      .replace(/٫/g, '.')
      .replace(/[‎‏‪-‮⁦-⁩]/g, '');

  function parseRecipient(text) {
    const clean = latinDigits(text).trim();
    if (!clean) throw new StepError('Enter a mobile number or alias.');
    if (/^[\d\s()+-]+$/.test(clean)) {
      const match = clean.replace(/[^\d]/g, '').match(/^(?:00962|962|0)?0?(7[7-9]\d{7})$/);
      if (!match) throw new StepError('That isn’t a Jordanian mobile number, such as 0791234567.');
      return { type: 'mobile', value: '00962' + match[1] };
    }
    if (/\s/.test(clean)) throw new StepError('Pick a contact, or enter a mobile number or alias without spaces.');
    if (clean.length > 10) throw new StepError('An alias has at most 10 characters.');
    return { type: 'alias', value: clean };
  }

  function parseAmount(text) {
    const clean = latinDigits(text).trim();
    if (!/^(\d{1,8}(\.\d{1,3})?|\.\d{1,3})$/.test(clean) || !(Number(clean) > 0)) {
      throw new StepError('Enter an amount above 0, with up to 3 decimals and no commas.');
    }
    return String(Number(clean));
  }

  const displayValue = (c) => (c.type === 'mobile' ? c.value.replace(/^00962/, '0') : c.value);

  // ------------------------------------------------------------------------ UI

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .page {
      color-scheme: light dark;
      --bg: light-dark(#f3f5f2, #121714); --card: light-dark(#fff, #1b221e);
      --ink: light-dark(#17211b, #e9efea); --soft: light-dark(#566159, #a3b0a7);
      --line: light-dark(#c9d1cb, #3a463f); --accent: light-dark(#0b6b43, #5fcf9b);
      --on-accent: light-dark(#fff, #0b1f15); --bad: light-dark(#b3261e, #ffb4ab);
      --warn: light-dark(#fff1d6, #3d2f10);
      position: fixed; inset: 0; z-index: 2147483647; overflow: auto;
      padding: max(16px, env(safe-area-inset-top)) 16px 32px;
      background: var(--bg); color: var(--ink);
      font: 16px/1.5 "Segoe UI", system-ui, sans-serif;
    }
    .wrap { max-width: 440px; margin: 0 auto; }
    header { display: flex; align-items: center; gap: 4px; margin-bottom: 16px; }
    h1 { flex: 1; margin: 0; font-size: 22px; line-height: 1.3; }
    h1:focus, h2:focus { outline: none; }
    form, .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 20px; }
    label, .label { display: block; margin: 18px 0 6px; font-weight: 600; }
    form > label:first-child { margin-top: 0; }
    input:not([type=checkbox]), select {
      width: 100%; min-height: 48px; padding: 8px 12px; border: 1px solid var(--soft); border-radius: 10px;
      background: var(--card); color: var(--ink); font: inherit;
    }
    input.big { font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; }
    input.code { letter-spacing: .25em; }
    .amount { position: relative; }
    .amount input { padding-inline-end: 64px; }
    .amount span { position: absolute; inset-inline-end: 14px; top: 50%; translate: 0 -50%; color: var(--soft); }
    button, .link { font: inherit; cursor: pointer; min-height: 44px; border-radius: 10px; }
    .primary {
      width: 100%; min-height: 52px; margin-top: 22px; border: 0; background: var(--accent);
      color: var(--on-accent); font-weight: 600; font-size: 17px;
    }
    .primary:disabled { opacity: .6; cursor: default; }
    .link {
      display: inline-flex; align-items: center; border: 0; background: none; padding: 0 10px;
      color: var(--accent); text-decoration: underline; text-underline-offset: 3px;
    }
    .row { display: flex; justify-content: space-between; margin-top: 8px; }
    :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    ul { list-style: none; margin: 8px 0 0; padding: 0; max-height: 232px; overflow: auto; }
    li { display: flex; align-items: center; border-bottom: 1px solid var(--line); }
    li:last-child { border-bottom: 0; }
    .pick { flex: 1; min-width: 0; border: 0; background: none; color: inherit; text-align: start; padding: 8px 4px; }
    .pick:hover { background: color-mix(in srgb, var(--accent) 10%, transparent); }
    .pick b, .pick span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pick b { text-align: left; }
    .pick span, .soft { color: var(--soft); font-size: 14px; }
    .error { margin: 16px 0 0; color: var(--bad); font-weight: 600; }
    .warn { margin: 16px 0 0; padding: 12px; border-radius: 10px; background: var(--warn); }
    .warn label { display: flex; gap: 10px; align-items: center; margin: 10px 0 0; }
    .warn input { width: 22px; height: 22px; flex: none; }
    .name { margin: 0; text-align: left; font-size: 24px; line-height: 1.35; overflow-wrap: anywhere; }
    .sum { margin: 4px 0 0; font-size: 34px; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; }
    .facts { margin: 8px 0 0; color: var(--soft); }
    .status { min-height: 24px; margin: 12px 0 0; text-align: center; color: var(--soft); }
    .reopen {
      position: fixed; z-index: 2147483647; inset-block-end: 16px; inset-inline-end: 16px; padding: 0 18px;
      border: 0; background: #0b6b43; color: #fff; font: 600 16px "Segoe UI", system-ui, sans-serif;
    }
  `;

  /** el('button', { class: 'x', onclick }, 'text', child) */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value === true) node.setAttribute(key, '');
      else if (value !== false && value != null) node.setAttribute(key, value);
    }
    node.append(...children.filter((child) => child != null));
    return node;
  }

  let root; // shadow root
  let page; // full-screen panel
  let reopen; // button shown over the bank's page
  let body; // current screen
  let status; // live region
  let busy = false;
  let payment = null; // waiting for its code

  const startOver = () => location.assign(CLIQ_URL);

  function mount() {
    const host = el('div', { id: 'jib-helper' });
    // Keep the bank's own key handlers away from what is typed here.
    for (const type of ['keydown', 'keypress', 'keyup']) host.addEventListener(type, (e) => e.stopPropagation());
    root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];

    body = el('main');
    status = el('p', { class: 'status', role: 'status' });
    page = el(
      'div',
      { class: 'page', dir: 'ltr', lang: 'en' },
      el(
        'div',
        { class: 'wrap' },
        el(
          'header',
          {},
          el('h1', { tabindex: '-1' }, 'Pay with CliQ'),
          el('a', { class: 'link', href: '/index.aspx' }, 'Home'),
          el('button', { class: 'link', type: 'button', onclick: showBankPage }, 'Bank’s page')
        ),
        body,
        status
      )
    );
    reopen = el('button', { class: 'reopen', type: 'button', hidden: true, onclick: hideBankPage }, 'Simple CliQ form');
    root.append(page, reopen);
    document.documentElement.append(host);
  }

  function showBankPage() {
    if (busy) return;
    page.hidden = true;
    reopen.hidden = false;
  }

  function hideBankPage() {
    // The bank's form may have been used meanwhile, so only resume a known step.
    if (bankStep() === 1) showForm();
    else if (bankStep() === 3 && payment) showCode();
    else return startOver();
    page.hidden = false;
    reopen.hidden = true;
  }

  function show(...nodes) {
    status.textContent = '';
    body.replaceChildren(...nodes);
  }

  /** Runs one job at a time, with the screen locked while it runs. */
  async function run(form, errorBox, job) {
    if (busy) return;
    busy = true;
    errorBox.hidden = true;
    const controls = [...form.querySelectorAll('input, select, button')].filter((node) => !node.disabled);
    controls.forEach((node) => (node.disabled = true));
    let failure = null;
    try {
      await job((text) => (status.textContent = text));
    } catch (error) {
      failure = error;
      if (!(error instanceof StepError)) console.error('[JIB helper]', error);
    }
    busy = false;
    controls.forEach((node) => (node.disabled = false));
    if (failure) {
      status.textContent = '';
      errorBox.textContent =
        failure instanceof StepError ? failure.message : 'Something unexpected happened on the bank’s page.';
      errorBox.hidden = false;
    }
    return !failure;
  }

  const errorLine = () => el('p', { class: 'error', role: 'alert', hidden: true });

  // Screen 1: who, how much, why
  function showForm() {
    payment = null;
    let chosen = null;

    const to = el('input', {
      id: 'to', dir: 'auto', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      placeholder: 'Mobile number, alias or contact',
    });
    const list = el('ul', { 'aria-label': 'Contacts' });
    const amount = el('input', { id: 'amount', class: 'big', inputmode: 'decimal', autocomplete: 'off', placeholder: '0' });
    const reason = el('select', { id: 'reason' }, ...REASONS.map((r, i) => el('option', { value: i }, r.label)));
    const error = errorLine();
    const again = el('button', { class: 'link', type: 'button', hidden: true, onclick: startOver }, 'Start over');

    const choose = (contact) => {
      chosen = contact;
      to.value = contact.name;
      reason.value = String(REASONS[contact.reason] ? contact.reason : 0);
      list.replaceChildren();
      amount.focus();
    };
    const renderContacts = () => {
      const query = latinDigits(to.value).trim().toLowerCase();
      const matches = contacts.filter((c) => `${c.name} ${c.value} ${displayValue(c)}`.toLowerCase().includes(query));
      list.replaceChildren(
        ...matches.map((c) =>
          el(
            'li',
            {},
            el(
              'button',
              { class: 'pick', type: 'button', onclick: () => choose(c) },
              el('b', { dir: 'auto' }, c.name),
              el('span', {}, displayValue(c))
            ),
            el(
              'button',
              {
                class: 'link', type: 'button', 'aria-label': `Remove ${c.name}`,
                onclick: async () => {
                  await removeContact(c);
                  renderContacts();
                  to.focus();
                },
              },
              'Remove'
            )
          )
        )
      );
    };
    to.addEventListener('input', () => {
      chosen = null;
      renderContacts();
    });

    const form = el(
      'form',
      {
        novalidate: true,
        onsubmit: async (event) => {
          event.preventDefault();
          let next;
          const invalid = (field, problem) => {
            error.textContent = problem.message;
            error.hidden = false;
            field.focus();
          };
          try {
            next = chosen ? { type: chosen.type, value: chosen.value } : parseRecipient(to.value);
          } catch (problem) {
            return invalid(to, problem);
          }
          try {
            next.amount = parseAmount(amount.value);
          } catch (problem) {
            return invalid(amount, problem);
          }
          next.reason = Number(reason.value);
          const ok = await run(form, error, async (report) => {
            next.name = await requestCode(next, report);
          });
          if (ok) {
            payment = next;
            showCode();
          } else if (bankStep() !== 1) {
            // Part-way through the bank's steps: only a fresh form is safe.
            form.querySelector('.primary').disabled = true;
            again.hidden = false;
            again.focus();
          }
        },
      },
      el('label', { for: 'to' }, 'To'),
      to,
      list,
      el('label', { for: 'amount' }, 'Amount'),
      el('div', { class: 'amount' }, amount, el('span', { 'aria-hidden': 'true' }, 'JOD')),
      el('label', { for: 'reason' }, 'Reason'),
      reason,
      error,
      el('button', { class: 'primary' }, 'Continue'),
      again
    );
    show(form);
    renderContacts();
    to.focus();
    // Pick up changes made in other tabs or on the other address.
    loadContacts().then(() => chosen || renderContacts());
  }

  // Screen 2: check the name, enter the code
  function showCode() {
    const saved = findContact(payment);
    const changed = !!saved && saved.name !== payment.name;

    const code = el('input', {
      id: 'code', class: 'big code', inputmode: 'numeric', autocomplete: 'one-time-code',
      'aria-describedby': 'code-hint',
    });
    const error = errorLine();
    const accept = el('input', { type: 'checkbox', id: 'accept' });

    // Saved as soon as the bank shows the name. A changed name replaces the
    // old one only once it is confirmed, so the warning isn't lost.
    if (!changed) saveContact(payment);
    accept.addEventListener('change', () => accept.checked && saveContact(payment));

    const form = el(
      'form',
      {
        novalidate: true,
        onsubmit: async (event) => {
          event.preventDefault();
          const digits = latinDigits(code.value).replace(/\s/g, '');
          const problem =
            changed && !accept.checked ? [accept, 'Confirm the new name first.']
            : !/^\d+$/.test(digits) || digits.length !== CODE_LENGTH ? [code, `Enter the ${CODE_LENGTH}-digit code from the bank’s message.`]
            : null;
          if (problem) {
            error.textContent = problem[1];
            error.hidden = false;
            problem[0].focus();
            return;
          }
          const ok = await run(form, error, (report) => pay(payment, digits, report));
          if (ok || sessionStorage.getItem(SENT_KEY)) return showResult(false);
          code.value = '';
          code.focus();
        },
      },
      el('h2', { class: 'name', dir: 'auto', tabindex: '-1' }, payment.name),
      el('p', { class: 'sum' }, `${payment.amount} JOD`),
      el('p', { class: 'facts' }, `${displayValue(payment)} · ${REASONS[payment.reason].label}`),
      changed
        ? el(
            'div',
            { class: 'warn' },
            'The bank used to show this contact as ',
            el('bdi', {}, saved.name),
            '.',
            el('label', {}, accept, 'The new name is right')
          )
        : saved
          ? null
          : el('p', { class: 'warn' }, 'First payment to this recipient. Check the name.'),
      el('label', { for: 'code' }, 'Code from the bank'),
      el('p', { id: 'code-hint', class: 'soft', style: 'margin:0 0 6px' }, `The money is sent as soon as you enter the last of the ${CODE_LENGTH} digits.`),
      code,
      error,
      el('button', { class: 'primary' }, `Pay ${payment.amount} JOD`),
      el(
        'div',
        { class: 'row' },
        el('button', { class: 'link', type: 'button', onclick: startOver }, 'Cancel'),
        el(
          'button',
          {
            class: 'link', type: 'button',
            onclick: async () => {
              const ok = await run(form, error, async (report) => {
                report('Asking for a new code…');
                await press(C + 'btn_resend_otp');
                await until(() => bankStep() === 3, 6000, 'The bank is no longer asking for a code. Start over.');
              });
              if (ok) status.textContent = 'The bank was asked to send a new code.';
              code.focus();
            },
          },
          'Send a new code'
        )
      )
    );
    code.addEventListener('input', () => {
      if (latinDigits(code.value).replace(/\s/g, '').length === CODE_LENGTH) form.requestSubmit();
    });
    show(form);
    code.focus();
  }

  // After the key was pressed. The bank shows no success message of its own.
  function showResult(formReset) {
    let sent = {};
    try {
      sent = JSON.parse(sessionStorage.getItem(SENT_KEY)) || {};
    } catch {
      // Shown without the details.
    }
    sessionStorage.removeItem(SENT_KEY);
    const title = el('h2', { class: 'name', tabindex: '-1' }, formReset ? 'Payment submitted' : 'Payment not confirmed');
    show(
      el(
        'div',
        { class: 'card' },
        title,
        sent.name ? el('p', {}, `${sent.amount} JOD to `, el('bdi', {}, sent.name)) : null,
        el(
          'p',
          {},
          formReset
            ? 'The bank’s form has reset, which is what it does after a payment. Your SMS is the confirmation.'
            : 'The bank did not answer as expected, so the money may or may not have been sent. Check your transactions before paying again.'
        ),
        el('a', { class: 'link', href: '/CliqTransactions.aspx' }, 'CliQ transactions'),
        el('button', { class: 'link', type: 'button', onclick: formReset ? showForm : startOver }, 'New payment')
      )
    );
    title.focus();
  }

  function showUnavailable() {
    show(
      el(
        'div',
        { class: 'card' },
        el('h2', { class: 'name' }, 'The bank’s page didn’t load'),
        el('p', {}, 'Your session has probably expired. Log in again, then come back to CliQ.'),
        el('a', { class: 'link', href: '/' }, 'Log in')
      )
    );
  }

  async function start() {
    mount();
    status.textContent = 'Loading…';
    const loading = loadContacts();
    try {
      await until(() => bankStep() === 1 && control(T + 'btn_request') && control(C + 'amount'), 10000, 'not ready');
    } catch {
      if (sessionStorage.getItem(SENT_KEY)) return showResult(false);
      // A bank page with other content is left alone; an error page gets a way out.
      return document.forms.length ? showBankPage() : showUnavailable();
    }
    if (sessionStorage.getItem(SENT_KEY)) return showResult(true);
    await loading;
    showForm();
    // Notices from the bank need an answer on its own page first.
    const notices = ['pop_MessageAlert', 'pop_CliQSettings', 'pop_EKYC', 'pop_otpForLogin', C + 'pop_CliQ'];
    if (notices.some((name) => control(name)?.IsVisible?.())) showBankPage();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
