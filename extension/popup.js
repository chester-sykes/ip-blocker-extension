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
 * @param {AllowedIp} entry
 * @returns {HTMLLIElement}
 */
function allowedIpRow({ id, ip }) {
    const li = document.createElement("li");
    const row = document.createElement("div");
    row.classList.add("AllowedIPAndBtns");

    const input = document.createElement("input");
    input.value = ip;
    input.readOnly = true;
    input.spellcheck = false;

    const rowError = document.createElement("p");
    rowError.setAttribute("role", "alert");

    /**
     * @param {ErrorCode} error
     */
    const showRowError = (error) => {
        rowError.textContent = ERROR_TEXT[error];
    };

    input.addEventListener("input", () => {
        rowError.textContent = "";
    });

    const deleteBtn = button("Delete", "deleteBtn");
    const editBtn = button("Edit", "editBtn");
    const saveBtn = button("Save", "saveBtn", "hidden");

    // Rows are looked up by rule id, so Delete always removes the rule that
    // is stored now, whatever the address has been edited to.
    deleteBtn.addEventListener("click", async () => {
        const result = await removeAllowedIp(rulesApi, id);

        if (result.ok) {
            await renderAllowedIps();
        } else {
            showRowError(result.error);
        }
    });

    editBtn.addEventListener("click", () => {
        input.readOnly = false;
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

    row.append(input, deleteBtn, editBtn, saveBtn);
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
        errorMessage.textContent = "";
    } catch (error) {
        console.error("IP Blocker: could not read the allow list", error);
        errorMessage.textContent = "The allow list could not be loaded";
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
        errorMessage.textContent = ERROR_TEXT[result.error];
    }
});

newIpInput.addEventListener("input", () => {
    errorMessage.textContent = "";
});

privateIpCheckbox.addEventListener("change", async () => {
    errorMessage.textContent = "";
    const result = await setPrivateAllowed(rulesApi, privateIpCheckbox.checked);

    if (!result.ok) {
        errorMessage.textContent = ERROR_TEXT[result.error];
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

    await Promise.all([showBlockingStatus(chrome.action, active), renderAllowedIps(), renderPrivateCheckbox()]);
}

start();
