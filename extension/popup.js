/**
 * @file The popup only draws what the stored rules say and passes the user's
 * actions to lib/store.js. All of the rule logic lives in lib/.
 */

import { showBlockingStatus } from "./lib/badge.js";
import {
    ERROR,
    addAllowedIp,
    ensureBlocking,
    isPrivateAllowed,
    listAllowedIps,
    removeAllowedIp,
    setPrivateAllowed,
    updateAllowedIp,
} from "./lib/store.js";

/** @typedef {import("./lib/store.js").AllowedIp} AllowedIp */
/** @typedef {import("./lib/store.js").ErrorCode} ErrorCode */

const rulesApi = chrome.declarativeNetRequest;

const privateIpCheckbox = /** @type {HTMLInputElement} */ (document.getElementById("privateIpCheckbox"));
const allowedIpList = /** @type {HTMLUListElement} */ (document.getElementById("allowedIpList"));
const newIpForm = /** @type {HTMLFormElement} */ (document.getElementById("newIpForm"));
const newIpInput = /** @type {HTMLInputElement} */ (document.getElementById("newIpInput"));
const errorMessage = /** @type {HTMLElement} */ (document.getElementById("errorMessage"));
const statusMessage = /** @type {HTMLElement} */ (document.getElementById("statusMessage"));
const blockingStatus = /** @type {HTMLElement} */ (document.getElementById("blockingStatus"));
const allowedIpCount = /** @type {HTMLElement} */ (document.getElementById("allowedIpCount"));
const emptyListMessage = /** @type {HTMLElement} */ (document.getElementById("emptyListMessage"));

const ERROR_TEXT = {
    [ERROR.INVALID]: "Please enter a valid IP address",
    [ERROR.DUPLICATE]: "This IP address is already on the allow list",
    [ERROR.MISSING]: "This IP address is no longer on the allow list",
    [ERROR.FAILED]: "Something went wrong and the change was not saved",
};

/**
 * @param {string} label
 * @param {...string} classes
 * @returns {HTMLButtonElement}
 */
function button(label, ...classes) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.classList.add("btn", ...classes);

    return element;
}

/**
 * The errors that are about the address typed into a field. Any other error
 * is a problem with saving, so the field is not drawn in red for it.
 *
 * @type {ErrorCode[]}
 */
const ADDRESS_ERRORS = [ERROR.INVALID, ERROR.DUPLICATE];

/**
 * Shows a message under a field. When `invalid` is true it also marks the
 * field as invalid, which draws it in red and tells a screen reader. An
 * empty text with `invalid` left out clears both.
 *
 * @param {HTMLInputElement} field
 * @param {HTMLElement} message
 * @param {string} text
 * @param {boolean} [invalid]
 */
function showFieldMessage(field, message, text, invalid = false) {
    message.textContent = text;

    if (invalid) {
        field.setAttribute("aria-invalid", "true");
    } else {
        field.removeAttribute("aria-invalid");
    }
}

/**
 * Shows the message for an error under a field.
 *
 * @param {HTMLInputElement} field
 * @param {HTMLElement} message
 * @param {ErrorCode} error
 */
function showFieldError(field, message, error) {
    showFieldMessage(field, message, ERROR_TEXT[error], ADDRESS_ERRORS.includes(error));
}

/**
 * @param {AllowedIp} entry
 * @returns {HTMLLIElement}
 */
function allowedIpRow({ id, ip }) {
    const li = document.createElement("li");
    const row = document.createElement("div");
    row.classList.add("card", "allowedIpRow");

    const input = document.createElement("input");
    input.value = ip;
    input.readOnly = true;
    input.spellcheck = false;
    input.classList.add("field");
    input.setAttribute("aria-label", "Allowed IP address");

    // Keeps the Tab key off the address until Edit is pressed. The text can
    // still be selected with the mouse and copied.
    input.tabIndex = -1;

    const rowError = document.createElement("p");
    rowError.setAttribute("role", "alert");
    rowError.classList.add("error", "rowError");

    /**
     * @param {ErrorCode} error
     */
    const showRowError = (error) => {
        showFieldError(input, rowError, error);
    };

    input.addEventListener("input", () => {
        showFieldMessage(input, rowError, "");
    });

    const editBtn = button("Edit", "editBtn");
    const saveBtn = button("Save", "saveBtn", "hidden");
    const removeBtn = button("Remove", "removeBtn");

    // Names the address in each label, because the Tab key goes straight to
    // the buttons and every row's buttons would otherwise sound the same.
    editBtn.setAttribute("aria-label", `Edit ${ip}`);
    removeBtn.setAttribute("aria-label", `Remove ${ip}`);

    // Rows are looked up by rule id, so Remove always deletes the rule that
    // is stored now, whatever the address has been edited to.
    removeBtn.addEventListener("click", async () => {
        const result = await removeAllowedIp(rulesApi, id);

        if (result.ok) {
            await renderAllowedIps();
        } else {
            showRowError(result.error);
        }
    });

    editBtn.addEventListener("click", () => {
        input.readOnly = false;
        input.tabIndex = 0;
        input.focus();
        editBtn.classList.add("hidden");
        saveBtn.classList.remove("hidden");
    });

    saveBtn.addEventListener("click", async () => {
        const result = await updateAllowedIp(rulesApi, id, input.value.trim());

        if (result.ok || result.error === ERROR.MISSING) {
            await renderAllowedIps();
        } else {
            showRowError(result.error);
        }
    });

    row.append(input, editBtn, saveBtn, removeBtn);
    li.append(row, rowError);

    return li;
}

/**
 * The render functions show what is really stored. If the stored rules
 * cannot be read they say so, rather than leaving a stale or empty popup.
 */
async function renderAllowedIps() {
    try {
        const entries = await listAllowedIps(rulesApi);
        allowedIpList.replaceChildren(...entries.map(allowedIpRow));
        allowedIpCount.textContent = String(entries.length);
        emptyListMessage.classList.toggle("hidden", entries.length > 0);
        showFieldMessage(newIpInput, errorMessage, "");
    } catch (error) {
        console.error("IP Blocker: could not read the allow list", error);
        showFieldMessage(newIpInput, errorMessage, "The allow list could not be loaded");
    }
}

async function renderPrivateCheckbox() {
    try {
        privateIpCheckbox.checked = await isPrivateAllowed(rulesApi);
    } catch (error) {
        console.error("IP Blocker: could not read the private IP setting", error);
    }
}

newIpForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = await addAllowedIp(rulesApi, newIpInput.value.trim());

    if (result.ok) {
        newIpInput.value = "";
        await renderAllowedIps();
    } else {
        showFieldError(newIpInput, errorMessage, result.error);
    }
});

newIpInput.addEventListener("input", () => {
    showFieldMessage(newIpInput, errorMessage, "");
});

privateIpCheckbox.addEventListener("change", async () => {
    showFieldMessage(newIpInput, errorMessage, "");
    const result = await setPrivateAllowed(rulesApi, privateIpCheckbox.checked);

    if (!result.ok) {
        showFieldError(newIpInput, errorMessage, result.error);
    }

    // Always show what is really stored, even if the change failed.
    await renderPrivateCheckbox();
});

async function start() {
    // Bring the stored rules up to date before showing them, so the popup
    // never shows or edits rules that are about to be replaced.
    const active = await ensureBlocking(rulesApi);

    // Show whether blocking is working, in the popup and on the toolbar icon.
    statusMessage.textContent = active
        ? ""
        : "IP Blocker could not set up its blocking rules, so IP addresses may not be blocked. Try reloading the extension.";

    statusMessage.classList.toggle("hidden", active);

    blockingStatus.textContent = active ? "Blocking on" : "Not blocking";
    blockingStatus.classList.toggle("statusOff", !active);
    blockingStatus.classList.remove("hidden");

    await Promise.all([showBlockingStatus(chrome.action, active), renderAllowedIps(), renderPrivateCheckbox()]);
}

start();
