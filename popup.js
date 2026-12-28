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

// The popup only draws what the stored rules say and passes the user's
// actions to lib/store.js. All of the rule logic lives in lib/.

const dnr = chrome.declarativeNetRequest;

const privateIpCheckbox = document.getElementById("privateIpCheckbox");
const allowedIpList = document.getElementById("allowedIpList");
const newIpForm = document.getElementById("newIpForm");
const newIpInput = document.getElementById("newIpInput");
const errorMessage = document.getElementById("errorMessage");
const statusMessage = document.getElementById("statusMessage");

const ERROR_TEXT = {
    [ERROR.INVALID]: "Please enter a valid IP address",
    [ERROR.DUPLICATE]: "This IP address is already on the allow list",
    [ERROR.MISSING]: "This IP address is no longer on the allow list",
    [ERROR.FAILED]: "Something went wrong and the change was not saved",
};

function button(label, ...classes) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.classList.add("btn", ...classes);
    return element;
}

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
    const showRowError = (error) => {
        rowError.textContent = ERROR_TEXT[error] ?? "";
    };
    input.addEventListener("input", () => showRowError(null));

    const deleteBtn = button("Delete", "deleteBtn");
    const editBtn = button("Edit", "editBtn");
    const saveBtn = button("Save", "saveBtn", "hidden");

    // Rows are looked up by rule id, so Delete always removes the rule that
    // is stored now, whatever the address has been edited to.
    deleteBtn.addEventListener("click", async () => {
        const result = await removeAllowedIp(dnr, id);
        if (result.ok) await renderAllowedIps();
        else showRowError(result.error);
    });

    editBtn.addEventListener("click", () => {
        input.readOnly = false;
        input.focus();
        editBtn.classList.add("hidden");
        saveBtn.classList.remove("hidden");
    });

    saveBtn.addEventListener("click", async () => {
        const result = await updateAllowedIp(dnr, id, input.value.trim());
        if (result.ok || result.error === ERROR.MISSING) await renderAllowedIps();
        else showRowError(result.error);
    });

    row.append(input, deleteBtn, editBtn, saveBtn);
    li.append(row, rowError);
    return li;
}

function showStatus(text) {
    statusMessage.textContent = text;
    statusMessage.classList.toggle("hidden", text === "");
}

// The three render functions show what is really stored. If the stored rules
// cannot be read they say so, rather than leaving a stale or empty popup.
async function renderAllowedIps() {
    try {
        const entries = await listAllowedIps(dnr);
        allowedIpList.replaceChildren(...entries.map(allowedIpRow));
        errorMessage.textContent = "";
    } catch (error) {
        console.error("IP Blocker: could not read the allow list", error);
        errorMessage.textContent = "The allow list could not be loaded";
    }
}

async function renderPrivateCheckbox() {
    try {
        privateIpCheckbox.checked = await isPrivateAllowed(dnr);
    } catch (error) {
        console.error("IP Blocker: could not read the private IP setting", error);
    }
}

// Brings the stored rules up to date, then shows whether blocking is working,
// both in the popup and on the toolbar icon.
async function renderStatus() {
    const active = await ensureBlocking(dnr);
    showStatus(
        active
            ? ""
            : "IP Blocker could not set up its blocking rules, so IP addresses may not be blocked. Try reloading the extension.",
    );
    await showBlockingStatus(chrome.action, active);
}

newIpForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = await addAllowedIp(dnr, newIpInput.value.trim());
    if (result.ok) {
        newIpInput.value = "";
        errorMessage.textContent = "";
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
    const result = await setPrivateAllowed(dnr, privateIpCheckbox.checked);
    if (!result.ok) errorMessage.textContent = ERROR_TEXT[result.error];
    // Always show what is really stored, even if the change failed.
    await renderPrivateCheckbox();
});

async function start() {
    // Bring the stored rules up to date before showing them, so the popup
    // never shows or edits rules that are about to be replaced.
    await renderStatus();
    await Promise.all([renderAllowedIps(), renderPrivateCheckbox()]);
}

start();
