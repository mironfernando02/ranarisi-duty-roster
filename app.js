import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db, DRIVE_API_URL } from "./firebase-config.js";

// ==================== STATE & RANK CONFIG ====================
const RANK_SENIORITY = [
  "ADM", "VADM", "RADM", "CMDE", "CAPT", "CDR", "LCDR", "LT", "SLT", "ASLT", "MID", "OCDT", "OC",
  "MCPO", "FCPO", "CPO", "PO", "LS", "AB", "OD", "REC"
];

const OFFICER_RANKS = new Set([
  "ADM", "VADM", "RADM", "CMDE", "CAPT", "CDR", "LCDR", "LT", "SLT", "ASLT", "MID", "OCDT", "OC"
]);

const CUSTOM_DUTIES_CACHE_KEY = "ranarisi_custom_special_duties_v2";
const FIREBASE_ACTIVE_DAYS = 30;
const ARCHIVE_MAX_DAYS = 1095; // අවුරුදු 3 (365 x 3)

function isOfficerRank(rank) {
  return OFFICER_RANKS.has(String(rank || "").trim().toUpperCase());
}

function getRankIndex(rank) {
  const idx = RANK_SENIORITY.indexOf(String(rank || "").trim().toUpperCase());
  return idx === -1 ? RANK_SENIORITY.length : idx;
}

let personnelList = [];
let customDuties = normalizeCustomDuties(loadCachedCustomDuties());
let savedRosterDates = new Set();
let activeTab = "duty-tab";
let activeInput = null;
let highlightedIndex = -1;
let currentFilteredList = [];
let lastRepeatSignature = "";

// Tab 3 (Tracker) State
let allRostersCache = {};
let allRostersLoaded = false;
let trackerSelectedKey = "";
let lastComputedSummary = [];
let lastComputedPeriodLabel = "";

// ==================== FIELD DEFINITIONS ====================
const DUTY_SECTIONS = [
  {
    title: "Main Daily Duties (Left Column)",
    fields: [
      { id: "d_ood", label: "OOD" },
      { id: "d_po", label: "PO" },
      { id: "d_rh", label: "DUTY R/H" },
      { id: "d_armour", label: "DUTY ARMOUR" },
      { id: "d_food", label: "FOOD/C/DUTY" },
      { id: "d_sa", label: "DUTY SA" },
      { id: "d_com", label: "DUTY COM" }
    ]
  },
  {
    title: "Main Daily Duties (Right Column)",
    fields: [
      { id: "d_mess_picket", label: "DUTY MESS PICKET" },
      { id: "d_boatswain", label: "DUTY BOATSWAIN" },
      { id: "d_tm", label: "DUTY T/M" },
      { id: "d_me", label: "DUTY ME" },
      { id: "d_provost", label: "DUTY PROVOST" },
      { id: "d_rem", label: "DUTY REM" },
      { id: "d_lch", label: "DUTY LCH" },
      { id: "d_st", label: "DUTY ST" }
    ]
  },
  {
    title: "Guard Commander Duty",
    fields: [
      { id: "d_gc_1", label: "0800-1200 / 2000-0001", trackerLabel: "GC (0800-1200/2000-0001)" },
      { id: "d_gc_2", label: "1200-1600 / 0001-0400", trackerLabel: "GC (1200-1600/0001-0400)" },
      { id: "d_gc_3", label: "1600-2000 / 0400-0800", trackerLabel: "GC (1600-2000/0400-0800)" }
    ]
  },
  {
    title: "Quarter Master Duty",
    fields: [
      { id: "d_qm_1", label: "0800-1400 / 2000-0200", trackerLabel: "QM (0800-1400/2000-0200)" },
      { id: "d_qm_2", label: "1400-2000 / 0200-0800", trackerLabel: "QM (1400-2000/0200-0800)" }
    ]
  },
  {
    title: "Forecastle / Quarter Deck Duty",
    fields: [
      { id: "d_fq_1", label: "2000-0200", trackerLabel: "FC/QD (2000-0200)" },
      { id: "d_fq_2", label: "0200-0600", trackerLabel: "FC/QD (0200-0600)" }
    ]
  },
  {
    title: "Colour Party, Sunset, First Aid & Waste Team",
    fields: [
      { id: "d_colour", label: "COLOUR PARTY" },
      { id: "d_sunset", label: "SUNSET" },
      { id: "d_fa_1", label: "FIRST AID PARTY (1)" },
      { id: "d_fa_2", label: "FIRST AID PARTY (2)" },
      { id: "d_waste", label: "WASTE DISPOSABLE TEAM" }
    ]
  }
];

const FIRE_SECTIONS = [
  {
    title: "Command & Control",
    fields: [
      { id: "f_ood", label: "OOD", trackerLabel: "OOD (Fire)" },
      { id: "f_ibm", label: "INCIDENT BOARD MARKER", trackerLabel: "Incident Board Marker" },
      { id: "f_comm", label: "COMMUNICATOR", trackerLabel: "Communicator" },
      { id: "f_mgi", label: "MAIN GROUP INCHARGE", trackerLabel: "Main Group Incharge" }
    ]
  },
  {
    title: "Attack Party / Search Party",
    fields: [
      { id: "f_atk_1", label: "MEMBER 1", trackerLabel: "Attack Party" },
      { id: "f_atk_2", label: "MEMBER 2", trackerLabel: "Attack Party" }
    ]
  },
  {
    title: "Support / Repair Party & Shoring Party",
    fields: [
      { id: "f_sup_1", label: "MEMBER 1", role: "(T/L)", trackerLabel: "Support Party (T/L)" },
      { id: "f_sup_2", label: "MEMBER 2", role: "(F/F)", trackerLabel: "Support Party (F/F)" },
      { id: "f_sup_3", label: "MEMBER 3", role: "(W/W)", trackerLabel: "Support Party (W/W)" },
      { id: "f_sup_4", label: "MEMBER 4", role: "(H/T)", trackerLabel: "Support Party (H/T)" }
    ]
  },
  {
    title: "BA Control",
    fields: [
      { id: "f_ba_1", label: "BA CONTROLLER", trackerLabel: "BA Controller" }
    ]
  },
  {
    title: "Containment Group",
    fields: [
      { id: "f_con_1", label: "MEMBER 1", trackerLabel: "Containment Group" },
      { id: "f_con_2", label: "MEMBER 2", trackerLabel: "Containment Group" },
      { id: "f_con_3", label: "MEMBER 3", trackerLabel: "Containment Group" },
      { id: "f_con_4", label: "MEMBER 4", trackerLabel: "Containment Group" }
    ]
  },
  {
    title: "First Aid Party",
    fields: [
      { id: "f_fa_1", label: "MEMBER 1", trackerLabel: "First Aid (Fire)" },
      { id: "f_fa_2", label: "MEMBER 2", trackerLabel: "First Aid (Fire)" },
      { id: "f_fa_3", label: "MEMBER 3", trackerLabel: "First Aid (Fire)" }
    ]
  },
  {
    title: "Special Group",
    fields: [
      { id: "f_sp_me", label: "DUTY ME", trackerLabel: "Special Grp: ME" },
      { id: "f_sp_em", label: "DUTY EM", trackerLabel: "Special Grp: EM" },
      { id: "f_sp_armour", label: "DUTY ARMOUR", trackerLabel: "Special Grp: Armour" }
    ]
  }
];

// Fast lookup maps for Tracker
const DAILY_FIELD_LABEL_MAP = {};
DUTY_SECTIONS.forEach((sec) => {
  sec.fields.forEach((f) => {
    DAILY_FIELD_LABEL_MAP[f.id] = f.trackerLabel || f.label;
  });
});

const FIRE_FIELD_LABEL_MAP = {};
FIRE_SECTIONS.forEach((sec) => {
  sec.fields.forEach((f) => {
    FIRE_FIELD_LABEL_MAP[f.id] = f.trackerLabel || f.label;
  });
});

// ==================== DOM ELEMENTS ====================
const loginScreen = document.getElementById("login-screen");
const appScreen = document.getElementById("app-screen");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const loginBtn = document.getElementById("login-btn");
const logoutBtn = document.getElementById("logout-btn");
const userEmailDisplay = document.getElementById("user-email-display");
const crewCountBadge = document.getElementById("crew-count-badge");

const rosterDateInput = document.getElementById("roster-date");
const historySelect = document.getElementById("history-select");
const duplicateBtn = document.getElementById("duplicate-btn");
const saveBtn = document.getElementById("save-btn");
const printCurrentBtn = document.getElementById("print-current-btn");
const printAllBtn = document.getElementById("print-all-btn");
const syncCommonBtn = document.getElementById("sync-common-btn");
const statusToast = document.getElementById("status-toast");
const searchDropdown = document.getElementById("search-dropdown");

// Tab 3 (Tracker) DOM Elements
const trackerRangeSelect = document.getElementById("tracker-range");
const trackerCustomDatesWrap = document.getElementById("tracker-custom-dates");
const trackerCustomDatesToWrap = document.getElementById("tracker-custom-dates-to");
const trackerFromInput = document.getElementById("tracker-from");
const trackerToInput = document.getElementById("tracker-to");
const trackerPersonSelect = document.getElementById("tracker-person-select");
const trackerRefreshBtn = document.getElementById("tracker-refresh-btn");
const trackerPrintPersonBtn = document.getElementById("tracker-print-person-btn");
const trackerPrintSummaryBtn = document.getElementById("tracker-print-summary-btn");
const trackerStatusBar = document.getElementById("tracker-status-bar");
const trackerPersonSection = document.getElementById("tracker-person-section");
const trackerPersonTitle = document.getElementById("tracker-person-title");
const trackerPersonStats = document.getElementById("tracker-person-stats");
const trackerPersonTbody = document.getElementById("tracker-person-tbody");
const trackerSummarySearch = document.getElementById("tracker-summary-search");
const trackerSummarySort = document.getElementById("tracker-summary-sort");
const trackerSummaryTbody = document.getElementById("tracker-summary-tbody");

// ==================== CUSTOM DUTIES NORMALIZER & CACHE ====================
function normalizeCustomDuties(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      if (item.title && Array.isArray(item.slots)) {
        return {
          id: String(item.id || `spg_${Date.now()}`),
          title: String(item.title).trim().toUpperCase(),
          slots: item.slots.map((s, idx) => ({
            id: String(s.id || `${item.id}_${idx}`),
            time: String(s.time || "").trim()
          }))
        };
      }
      if (item.label) {
        const id = String(item.id || `d_sp_${Date.now()}`);
        return {
          id: `spg_${id}`,
          title: String(item.label).trim().toUpperCase(),
          slots: [{ id: id, time: "" }]
        };
      }
      return null;
    })
    .filter(Boolean);
}

function loadCachedCustomDuties() {
  try {
    const raw = localStorage.getItem(CUSTOM_DUTIES_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
}

function cacheCustomDuties(list) {
  try {
    localStorage.setItem(CUSTOM_DUTIES_CACHE_KEY, JSON.stringify(list));
  } catch (_) {}
}

// ==================== GOOGLE DRIVE API HELPER ====================
async function callDriveApi(action, extraData = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Not logged in.");
  const idToken = await user.getIdToken();

  const response = await fetch(DRIVE_API_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, idToken, ...extraData })
  });

  if (!response.ok) {
    throw new Error(`HTTP error ${response.status}`);
  }

  const result = await response.json();
  if (!result.ok) {
    throw new Error(result.error || "API request failed");
  }
  return result;
}

// ==================== INITIALIZATION ====================
function init() {
  const today = getTodayISO();
  rosterDateInput.value = today;
  if (trackerFromInput && trackerToInput) {
    trackerFromInput.value = `${today.slice(0, 7)}-01`;
    trackerToInput.value = today;
  }
  renderFormSections("duty-form-sections", DUTY_SECTIONS);
  renderSpecialDutiesSection();
  renderFormSections("fire-form-sections", FIRE_SECTIONS);
  addRepeatBanners();
  setupEventListeners();
  registerServiceWorker();
}

function addRepeatBanners() {
  const dutyTab = document.getElementById("duty-tab");
  const fireTab = document.getElementById("fire-tab");

  const b1 = document.createElement("div");
  b1.id = "repeat-banner-duty";
  b1.className = "repeat-banner hidden";
  dutyTab.prepend(b1);

  const b2 = document.createElement("div");
  b2.id = "repeat-banner-fire";
  b2.className = "repeat-banner hidden";
  fireTab.prepend(b2);
}

function getTodayISO() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now - offset).toISOString().split("T")[0];
}

function shiftDateISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().split("T")[0];
}

function formatDateDots(isoDate) {
  if (!isoDate) return "";
  return isoDate.replaceAll("-", ".");
}

function showToast(message, type = "") {
  statusToast.textContent = message;
  statusToast.className = `toast ${type}`;
  clearTimeout(statusToast._timer);
  statusToast._timer = setTimeout(() => {
    statusToast.classList.add("hidden");
  }, 3600);
}

// ==================== AUTHENTICATION ====================
onAuthStateChanged(auth, async (user) => {
  if (user) {
    loginScreen.classList.add("hidden");
    appScreen.classList.remove("hidden");
    userEmailDisplay.textContent = user.email;
    await Promise.all([loadPersonnel(), cleanupAndLoadHistory()]);
    await loadRosterByDate(rosterDateInput.value, true);
  } else {
    appScreen.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    allRostersLoaded = false;
    allRostersCache = {};
  }
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";
  loginBtn.disabled = true;
  loginBtn.textContent = "Signing in...";
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    loginError.textContent = "Login failed: Check email or password.";
    console.error(err);
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "Sign In";
  }
});

logoutBtn.addEventListener("click", () => signOut(auth));

// ==================== LOAD PERSONNEL ====================
// ==================== LOAD PERSONNEL (FROM FIREBASE) ====================
async function loadPersonnel() {
  try {
    crewCountBadge.textContent = "Loading crew...";
    const snap = await getDocs(collection(db, "personnel"));
    personnelList = [];

    snap.forEach((docSnap) => {
      const d = docSnap.data() || {};
      personnelList.push({
        id: docSnap.id,
        rank: String(d.rank || d.Rank || "").trim(),
        fullName: String(d.fullName || d.name || d.FullName || d.Name || "").trim(),
        officialNo: String(d.officialNo || d.offNo || d.OfficialNo || d.serviceNo || docSnap.id || "").trim(),
        status: String(d.status || d.Status || "On Board").trim()
      });
    });

    const onBoardCount = personnelList.filter((p) => {
      const s = p.status.toLowerCase();
      return s.includes("on board") || s.includes("onboard");
    }).length;

    crewCountBadge.textContent = `Crew: ${personnelList.length} (On Board: ${onBoardCount})`;
    populateTrackerPersonDropdown();
  } catch (err) {
    console.error("Failed to load personnel from Firebase:", err);
    crewCountBadge.textContent = "Error loading crew";
    showToast(`Firebase crew load error: ${err.message}`, "error");
  }
}

// ==================== RENDER STANDARD FORM INPUTS ====================
function renderFormSections(containerId, sections) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  sections.forEach((sec) => {
    const card = document.createElement("div");
    card.className = "section-card";

    const title = document.createElement("div");
    title.className = "section-title";
    title.textContent = sec.title;
    card.appendChild(title);

    const grid = document.createElement("div");
    grid.className = "duty-grid";

    sec.fields.forEach((f) => {
      const row = document.createElement("div");
      row.className = "duty-row";

      const label = document.createElement("label");
      label.className = "duty-label";
      label.setAttribute("for", f.id);
      label.dataset.dutyLabel = f.label;
      label.innerHTML = `<span>${f.label}</span>${
        f.role ? `<span class="role-tag">${f.role}</span>` : ""
      }`;

      const wrap = document.createElement("div");
      wrap.className = "person-input-wrap";

      const input = document.createElement("input");
      input.type = "text";
      input.id = f.id;
      input.className = "person-input";
      input.autocomplete = "off";
      input.placeholder =
        f.id === "d_ood" || f.id === "f_ood"
          ? "Search Officer (Rank / Name / Off No)..."
          : "Type Name or Official No...";

      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "clear-person-btn";
      clearBtn.innerHTML = "&times;";
      clearBtn.title = "Clear";
      clearBtn.addEventListener("click", () => {
        input.value = "";
        input.classList.remove("warn-leave", "warn-repeat");
        checkSamePageRepeats(true);
        input.focus();
      });

      wrap.appendChild(input);
      wrap.appendChild(clearBtn);
      row.appendChild(label);
      row.appendChild(wrap);
      grid.appendChild(row);
    });

    card.appendChild(grid);
    container.appendChild(card);
  });
}

// ==================== SPECIAL DUTIES (GROUPS + TIME SLOTS, PERMANENT) ====================
async function persistCustomDutiesToDrive() {
  cacheCustomDuties(customDuties);
  try {
    await callDriveApi("saveCustomDuties", { customDuties });
  } catch (err) {
    console.error("Failed to sync custom duties to Drive:", err);
  }
}

function renderSpecialDutiesSection() {
  const dutyTab = document.getElementById("duty-tab");
  let card = document.getElementById("special-duties-card");

  const currentValues = {};
  if (card) {
    card.querySelectorAll(".person-input").forEach((inp) => {
      currentValues[inp.id] = inp.value;
    });
  } else {
    card = document.createElement("div");
    card.id = "special-duties-card";
    card.className = "section-card";
    dutyTab.appendChild(card);
  }

  card.innerHTML = "";

  const title = document.createElement("div");
  title.className = "section-title";
  title.textContent = "Special Duties (Permanent — Add Duty & Time Slots)";
  card.appendChild(title);

  const addBar = document.createElement("div");
  addBar.className = "special-add-bar";

  const newDutyInput = document.createElement("input");
  newDutyInput.type = "text";
  newDutyInput.id = "new-special-duty-name";
  newDutyInput.placeholder = "New Special Duty Title (e.g. SAGAING DUTY)...";

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "btn btn-primary";
  addBtn.textContent = "+ Add Special Duty";
  addBtn.addEventListener("click", () => addCustomDutyGroup(newDutyInput));

  newDutyInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addCustomDutyGroup(newDutyInput);
    }
  });

  addBar.appendChild(newDutyInput);
  addBar.appendChild(addBtn);
  card.appendChild(addBar);

  const listWrap = document.createElement("div");
  listWrap.className = "special-groups-list";

  if (customDuties.length === 0) {
    const note = document.createElement("div");
    note.className = "empty-special-note";
    note.textContent =
      "No special duties added yet. Type a title (e.g. SAGAING DUTY) above and click '+ Add Special Duty'.";
    listWrap.appendChild(note);
  } else {
    customDuties.forEach((group) => {
      const box = document.createElement("div");
      box.className = "special-group-box";

      const header = document.createElement("div");
      header.className = "special-group-header";

      const gTitle = document.createElement("div");
      gTitle.className = "special-group-title";
      gTitle.textContent = group.title;

      const actions = document.createElement("div");
      actions.className = "special-group-actions";

      const addSlotBtn = document.createElement("button");
      addSlotBtn.type = "button";
      addSlotBtn.className = "btn-mini";
      addSlotBtn.textContent = "+ Add Time";
      addSlotBtn.addEventListener("click", () => addTimeSlotToGroup(group.id));

      const delGroupBtn = document.createElement("button");
      delGroupBtn.type = "button";
      delGroupBtn.className = "btn-mini btn-mini-danger";
      delGroupBtn.textContent = "Delete Duty";
      delGroupBtn.addEventListener("click", () => deleteCustomDutyGroup(group.id, group.title));

      actions.appendChild(addSlotBtn);
      actions.appendChild(delGroupBtn);
      header.appendChild(gTitle);
      header.appendChild(actions);
      box.appendChild(header);

      const slotsWrap = document.createElement("div");
      slotsWrap.className = "special-slots-wrap";

      group.slots.forEach((slot) => {
        const slotRow = document.createElement("div");
        slotRow.className = "special-slot-row";

        const timeInput = document.createElement("input");
        timeInput.type = "text";
        timeInput.className = "special-time-input";
        timeInput.value = slot.time || "";
        timeInput.placeholder = "Time (e.g. 2000-0001)";
        timeInput.addEventListener("change", () => {
          slot.time = timeInput.value.trim();
          personInput.dataset.dutyLabel = slot.time
            ? `${group.title} (${slot.time})`
            : group.title;
          persistCustomDutiesToDrive();
        });

        const personWrap = document.createElement("div");
        personWrap.className = "person-input-wrap";

        const personInput = document.createElement("input");
        personInput.type = "text";
        personInput.id = slot.id;
        personInput.className = "person-input";
        personInput.autocomplete = "off";
        personInput.placeholder = "Type Name or Official No...";
        personInput.dataset.dutyLabel = slot.time
          ? `${group.title} (${slot.time})`
          : group.title;
        if (currentValues[slot.id]) {
          personInput.value = currentValues[slot.id];
        }

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "clear-person-btn";
        clearBtn.innerHTML = "&times;";
        clearBtn.title = "Clear Name";
        clearBtn.addEventListener("click", () => {
          personInput.value = "";
          personInput.classList.remove("warn-leave", "warn-repeat");
          checkSamePageRepeats(true);
          personInput.focus();
        });

        personWrap.appendChild(personInput);
        personWrap.appendChild(clearBtn);

        const delSlotBtn = document.createElement("button");
        delSlotBtn.type = "button";
        delSlotBtn.className = "delete-duty-btn";
        delSlotBtn.innerHTML = "&times;";
        delSlotBtn.title = "Remove this time row";
        delSlotBtn.addEventListener("click", () => deleteTimeSlotFromGroup(group.id, slot.id));

        slotRow.appendChild(timeInput);
        slotRow.appendChild(personWrap);
        slotRow.appendChild(delSlotBtn);
        slotsWrap.appendChild(slotRow);
      });

      box.appendChild(slotsWrap);
      listWrap.appendChild(box);
    });
  }

  card.appendChild(listWrap);
}

async function addCustomDutyGroup(inputEl) {
  const title = inputEl.value.trim().toUpperCase();
  if (!title) {
    showToast("Please type a Special Duty title first.", "error");
    inputEl.focus();
    return;
  }

  if (customDuties.some((g) => g.title.toUpperCase() === title)) {
    showToast(`"${title}" is already added.`, "error");
    return;
  }

  const ts = Date.now();
  customDuties.push({
    id: `spg_${ts}`,
    title: title,
    slots: [{ id: `d_sp_${ts}_1`, time: "" }]
  });

  renderSpecialDutiesSection();
  showToast(`Added "${title}". Click "+ Add Time" to add more time slots.`, "success");
  await persistCustomDutiesToDrive();
}

async function addTimeSlotToGroup(groupId) {
  const group = customDuties.find((g) => g.id === groupId);
  if (!group) return;
  group.slots.push({
    id: `d_sp_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    time: ""
  });
  renderSpecialDutiesSection();
  await persistCustomDutiesToDrive();
}

async function deleteTimeSlotFromGroup(groupId, slotId) {
  const group = customDuties.find((g) => g.id === groupId);
  if (!group) return;
  if (group.slots.length <= 1) {
    await deleteCustomDutyGroup(groupId, group.title);
    return;
  }
  group.slots = group.slots.filter((s) => s.id !== slotId);
  renderSpecialDutiesSection();
  checkSamePageRepeats(false);
  await persistCustomDutiesToDrive();
}

async function deleteCustomDutyGroup(groupId, title) {
  if (!confirm(`Delete "${title}" permanently from Special Duties?`)) return;
  customDuties = customDuties.filter((g) => g.id !== groupId);
  renderSpecialDutiesSection();
  checkSamePageRepeats(false);
  showToast(`Deleted "${title}".`, "success");
  await persistCustomDutiesToDrive();
}

// ==================== FORMAT & AUTOCOMPLETE SEARCH ====================
function formatPersonDisplay(p) {
  return `${p.rank} ${p.fullName} ${p.officialNo}`.replace(/\s+/g, " ").trim();
}

function getDutyLabel(inputId) {
  const inp = document.getElementById(inputId);
  if (inp && inp.dataset.dutyLabel) return inp.dataset.dutyLabel;
  const lbl = document.querySelector(`label[for="${inputId}"]`);
  return lbl ? (lbl.dataset.dutyLabel || lbl.textContent.trim()) : inputId;
}

function normalizePersonKey(val) {
  const trimmed = String(val || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!trimmed) return "";
  const match = personnelList.find(
    (p) => formatPersonDisplay(p).toLowerCase() === trimmed
  );
  if (match) {
    return `${match.officialNo.toLowerCase().replace(/\s+/g, "")}|${match.fullName.toLowerCase()}`;
  }
  return trimmed;
}

function showDropdownForInput(input) {
  activeInput = input;
  highlightedIndex = -1;
  const query = input.value.trim().toLowerCase();
  const queryNoSpace = query.replace(/\s+/g, "");
  const isOodField = input.id === "d_ood" || input.id === "f_ood";

  currentFilteredList = personnelList.filter((p) => {
    if (isOodField && !isOfficerRank(p.rank)) {
      return false;
    }

    if (!query) return true;
    const offNo = p.officialNo.toLowerCase();
    const offNoCompact = offNo.replace(/\s+/g, "");
    const name = p.fullName.toLowerCase();
    const rank = p.rank.toLowerCase();
    const full = `${rank} ${name} ${offNo}`;
    return (
      offNo.includes(query) ||
      offNoCompact.includes(queryNoSpace) ||
      name.includes(query) ||
      rank.includes(query) ||
      full.includes(query)
    );
  });

  currentFilteredList.sort((a, b) => {
    const leaveRank = (status) => {
      const s = status.toLowerCase();
      if (s.includes("leave")) return 2;
      if (s.includes("on board") || s.includes("onboard")) return 0;
      return 1;
    };

    const lDiff = leaveRank(a.status) - leaveRank(b.status);
    if (lDiff !== 0) return lDiff;

    const rDiff = getRankIndex(a.rank) - getRankIndex(b.rank);
    if (rDiff !== 0) return rDiff;

    return a.officialNo.localeCompare(b.officialNo, undefined, {
      numeric: true,
      sensitivity: "base"
    });
  });

  currentFilteredList = currentFilteredList.slice(0, 50);

  if (currentFilteredList.length === 0) {
    searchDropdown.classList.add("hidden");
    return;
  }

  searchDropdown.innerHTML = "";
  currentFilteredList.forEach((p, idx) => {
    const isLeave = p.status.toLowerCase().includes("leave");
    const isOnBoard = p.status.toLowerCase().includes("board");

    const item = document.createElement("div");
    item.className = `dropdown-item ${isLeave ? "is-leave" : ""}`;
    item.dataset.index = idx;

    const badgeClass = isLeave
      ? "status-leave"
      : isOnBoard
      ? "status-onboard"
      : "status-other";

    item.innerHTML = `
      <div>
        <div class="dropdown-main">${p.rank} ${p.fullName}</div>
        <div class="dropdown-sub">${p.officialNo}</div>
      </div>
      <span class="status-tag ${badgeClass}">${p.status}</span>
    `;

    item.addEventListener("mousedown", (e) => {
      e.preventDefault();
      selectPerson(p);
    });

    searchDropdown.appendChild(item);
  });

  const rect = input.getBoundingClientRect();
  searchDropdown.style.top = `${rect.bottom + window.scrollY + 2}px`;
  searchDropdown.style.left = `${rect.left + window.scrollX}px`;
  searchDropdown.style.width = `${rect.width}px`;
  searchDropdown.classList.remove("hidden");
}

function selectPerson(p) {
  if (!activeInput) return;
  activeInput.value = formatPersonDisplay(p);
  if (p.status.toLowerCase().includes("leave")) {
    activeInput.classList.add("warn-leave");
    showToast(`Warning: ${p.fullName} is currently "${p.status}"!`, "error");
  } else {
    activeInput.classList.remove("warn-leave");
  }
  searchDropdown.classList.add("hidden");
  activeInput = null;
  checkSamePageRepeats(true);
}

// ==================== SAME-PAGE REPEAT CHECK ====================
function scanPageForRepeats(tabId, bannerId) {
  const inputs = Array.from(document.querySelectorAll(`#${tabId} .person-input`));
  const banner = document.getElementById(bannerId);
  inputs.forEach((inp) => inp.classList.remove("warn-repeat"));

  const seenMap = new Map();
  const messages = [];
  const repeatedInputs = new Set();

  inputs.forEach((inp) => {
    const raw = inp.value.trim();
    if (!raw) return;
    const key = normalizePersonKey(raw);
    if (!seenMap.has(key)) {
      seenMap.set(key, [{ id: inp.id, label: getDutyLabel(inp.id), raw, el: inp }]);
    } else {
      seenMap.get(key).push({ id: inp.id, label: getDutyLabel(inp.id), raw, el: inp });
    }
  });

  seenMap.forEach((entries) => {
    if (entries.length > 1) {
      entries.forEach((e) => repeatedInputs.add(e.el));
      const dutyNames = entries.map((e) => e.label).join(" & ");
      messages.push(`${entries[0].raw} -> ${dutyNames}`);
    }
  });

  repeatedInputs.forEach((el) => el.classList.add("warn-repeat"));

  if (banner) {
    if (messages.length > 0) {
      banner.textContent = `Repeat Warning (Same Page): ${messages.join(" | ")}`;
      banner.classList.remove("hidden");
    } else {
      banner.textContent = "";
      banner.classList.add("hidden");
    }
  }

  return messages;
}

function checkSamePageRepeats(showAlertToast = false) {
  const dutyRepeats = scanPageForRepeats("duty-tab", "repeat-banner-duty");
  const fireRepeats = scanPageForRepeats("fire-tab", "repeat-banner-fire");

  const activeRepeats =
    activeTab === "duty-tab" ? dutyRepeats : activeTab === "fire-tab" ? fireRepeats : [];
  const sig = `${activeTab}:${activeRepeats.join(";")}`;

  if (activeRepeats.length > 0 && showAlertToast && sig !== lastRepeatSignature) {
    lastRepeatSignature = sig;
    showToast(`Repeat Warning: ${activeRepeats[0]}`, "error");
  } else if (activeRepeats.length === 0) {
    lastRepeatSignature = "";
  }
}

// ==================== SAVE, LOAD & 150-DAY HISTORY ====================
function collectFormData() {
  const data = {
    date: rosterDateInput.value,
    dress: document.getElementById("duty-dress").value.trim(),
    routine: document.getElementById("duty-routine").value.trim(),
    fields: {},
    updatedAt: new Date().toISOString()
  };

  document.querySelectorAll(".person-input").forEach((inp) => {
    data.fields[inp.id] = inp.value.trim();
  });

  return data;
}

function populateFormData(data) {
  document.getElementById("duty-dress").value =
    data.dress || "No. 06 - Action Working Dress Blue";
  document.getElementById("duty-routine").value = data.routine || "HARBOUR ROUTINE";

  document.querySelectorAll(".person-input").forEach((inp) => {
    const val = (data.fields && data.fields[inp.id]) || "";
    inp.value = val;
    inp.classList.remove("warn-leave", "warn-repeat");
  });
  lastRepeatSignature = "";
  checkSamePageRepeats(false);
}

function clearAllFields() {
  document.querySelectorAll(".person-input").forEach((inp) => {
    inp.value = "";
    inp.classList.remove("warn-leave", "warn-repeat");
  });
  lastRepeatSignature = "";
  checkSamePageRepeats(false);
}

function updateHistoryDropdown(dates, selectDate = null) {
  const uniqueSorted = Array.from(new Set(dates)).sort().reverse();
  savedRosterDates = new Set(uniqueSorted);

  const minDate = new Date();
  minDate.setDate(minDate.getDate() - ARCHIVE_MAX_DAYS);
  const offset = minDate.getTimezoneOffset() * 60000;
  historySelect.min = new Date(minDate - offset).toISOString().split("T")[0];

  const dataList = document.getElementById("saved-dates-list");
  if (dataList) {
    dataList.innerHTML = "";
    uniqueSorted.forEach((dt) => {
      const opt = document.createElement("option");
      opt.value = dt;
      opt.label = `Saved: ${formatDateDots(dt)}`;
      dataList.appendChild(opt);
    });
  }

  if (selectDate !== null && uniqueSorted.includes(selectDate)) {
    historySelect.value = selectDate;
  }
}

// දින 30ට වඩා පරණ Firebase rosters ටික Drive එකට යවලා Firebase එකෙන් අයින් කරන function එක
async function archiveOldFirebaseRosters() {
  const cutoffDate = shiftDateISO(getTodayISO(), -FIREBASE_ACTIVE_DAYS);
  const fbSnap = await getDocs(collection(db, "daily_duty_rosters"));
  const toArchive = [];
  const activeFbDates = [];

  fbSnap.forEach((docSnap) => {
    const dt = docSnap.id;
    const data = docSnap.data();
    if (dt < cutoffDate) {
      toArchive.push({ date: dt, roster: data });
    } else {
      activeFbDates.push(dt);
      allRostersCache[dt] = data;
    }
  });

  if (toArchive.length > 0) {
    // පරණ ඒවා Drive archive එකට upload කරනවා
    await callDriveApi("archiveRosters", {
      rosters: toArchive,
      maxDays: ARCHIVE_MAX_DAYS
    });

    // Drive එකට ගියාට පස්සේ Firebase එකෙන් delete කරනවා
    for (const item of toArchive) {
      await deleteDoc(doc(db, "daily_duty_rosters", item.date));
      delete allRostersCache[item.date];
    }
  }

  return activeFbDates;
}

async function saveCurrentRoster() {
  const dateStr = rosterDateInput.value;
  if (!dateStr) {
    showToast("Please select a date first.", "error");
    return;
  }

  saveBtn.disabled = true;
  saveBtn.textContent = "Saving...";
  try {
    const payload = collectFormData();
    const cutoffDate = shiftDateISO(getTodayISO(), -FIREBASE_ACTIVE_DAYS);

    if (dateStr < cutoffDate) {
      // දින 30කට වඩා පරණ දවසක් edit කළොත් කෙලින්ම Drive archive එකේ save කරනවා
      await callDriveApi("archiveRosters", {
        rosters: [{ date: dateStr, roster: payload }],
        maxDays: ARCHIVE_MAX_DAYS
      });
    } else {
      // අලුත් දින 30 ඇතුළත නම් Firebase එකේ save කරනවා
      await setDoc(doc(db, "daily_duty_rosters", dateStr), payload);
    }

    // දින 30 පැනපු පරණ ඒවා තියෙනවා නම් Drive එකට archive කරනවා
    const activeFbDates = await archiveOldFirebaseRosters();
    const driveRes = await callDriveApi("getHistory", { maxDays: ARCHIVE_MAX_DAYS });
    const mergedDates = [...activeFbDates, ...(driveRes.dates || []), dateStr];

    updateHistoryDropdown(mergedDates, dateStr);
    allRostersCache[dateStr] = payload;

    if (allRostersLoaded) {
      renderTrackerViews();
    }

    showToast(`Roster saved for ${formatDateDots(dateStr)}!`, "success");
  } catch (err) {
    console.error("Save error:", err);
    showToast(`Save failed: ${err.message}`, "error");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save Roster";
  }
}

async function loadRosterByDate(dateStr, silentIfMissing = false) {
  if (!dateStr) return;
  try {
    // 1. මුලින්ම Firebase (අලුත් දින 30) බලනවා
    const fbDoc = await getDoc(doc(db, "daily_duty_rosters", dateStr));
    if (fbDoc.exists()) {
      populateFormData(fbDoc.data());
      historySelect.value = dateStr;
      if (!silentIfMissing) {
        showToast(`Loaded roster (Firebase): ${formatDateDots(dateStr)}`, "success");
      }
      return;
    }

    // 2. Firebase එකේ නැත්නම් Google Drive Archive (අවුරුදු 3) බලනවා
    const res = await callDriveApi("getRoster", { date: dateStr });
    if (res.roster) {
      populateFormData(res.roster);
      historySelect.value = dateStr;
      if (!silentIfMissing) {
        showToast(`Loaded roster (Drive Archive): ${formatDateDots(dateStr)}`, "success");
      }
    } else if (!silentIfMissing) {
      clearAllFields();
      showToast(`No saved roster for ${formatDateDots(dateStr)} (Blank form).`);
    }
  } catch (err) {
    console.error("Load roster error:", err);
  }
}

async function cleanupAndLoadHistory() {
  try {
    const activeFbDates = await archiveOldFirebaseRosters();
    const res = await callDriveApi("getHistory", { maxDays: ARCHIVE_MAX_DAYS });
    const mergedDates = [...activeFbDates, ...(res.dates || [])];
    updateHistoryDropdown(mergedDates);

    if (Array.isArray(res.customDuties)) {
      customDuties = normalizeCustomDuties(res.customDuties);
      cacheCustomDuties(customDuties);
      renderSpecialDutiesSection();
    }
  } catch (err) {
    console.error("History load error:", err);
  }
}

// ==================== SYNC COMMON DUTIES (TAB 1 -> TAB 2) ====================
function syncCommonDuties() {
  const mapping = [
    ["d_ood", "f_ood"],
    ["d_com", "f_comm"],
    ["d_po", "f_mgi"],
    ["d_me", "f_sp_me"],
    ["d_rem", "f_sp_em"],
    ["d_armour", "f_sp_armour"],
    ["d_fa_1", "f_fa_1"],
    ["d_fa_2", "f_fa_2"]
  ];

  let copied = 0;
  mapping.forEach(([srcId, dstId]) => {
    const srcVal = document.getElementById(srcId).value.trim();
    if (srcVal) {
      document.getElementById(dstId).value = srcVal;
      copied++;
    }
  });

  checkSamePageRepeats(true);
  showToast(`Synced ${copied} common duties from Tab 1 to Fire Party!`, "success");
}

// ==================== TAB 3: DUTY TRACKER / HISTORY ====================
function getCrewKey(p) {
  const offCompact = String(p.officialNo || "").trim().toLowerCase().replace(/\s+/g, "");
  return offCompact || `${p.rank}_${p.fullName}`.toLowerCase().replace(/\s+/g, "_");
}

function populateTrackerPersonDropdown() {
  if (!trackerPersonSelect) return;
  const prev = trackerPersonSelect.value;

  const sortedCrew = [...personnelList].sort((a, b) => {
    const rDiff = getRankIndex(a.rank) - getRankIndex(b.rank);
    if (rDiff !== 0) return rDiff;
    return a.officialNo.localeCompare(b.officialNo, undefined, { numeric: true, sensitivity: "base" });
  });

  trackerPersonSelect.innerHTML = `<option value="">-- Select a Person to View Daily Duties --</option>`;
  sortedCrew.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = getCrewKey(p);
    opt.textContent = `${p.rank} ${p.fullName} (${p.officialNo})`;
    trackerPersonSelect.appendChild(opt);
  });

  if (prev) {
    trackerPersonSelect.value = prev;
  }
}

function getSpecialDutyLabelById(fieldId) {
  for (const group of customDuties) {
    for (const slot of group.slots) {
      if (slot.id === fieldId) {
        return slot.time ? `${group.title} (${slot.time})` : group.title;
      }
    }
  }
  return "SPECIAL DUTY";
}

function matchCrewFromFieldText(fieldText) {
  const raw = String(fieldText || "").trim();
  if (!raw) return null;

  const compact = raw.toLowerCase().replace(/\s+/g, "");
  const lower = raw.toLowerCase().replace(/\s+/g, " ");

  // 1. Exact officialNo match (most reliable even if rank/spacing changed)
  for (const p of personnelList) {
    const offCompact = String(p.officialNo || "").trim().toLowerCase().replace(/\s+/g, "");
    if (offCompact.length >= 4 && compact.includes(offCompact)) {
      return p;
    }
  }

  // 2. Fallback: exact fullName match
  for (const p of personnelList) {
    const nameLower = String(p.fullName || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (nameLower.length >= 4 && lower.includes(nameLower)) {
      return p;
    }
  }

  return null;
}

function getTrackerDateFilterRange() {
  const today = getTodayISO();
  const mode = trackerRangeSelect.value;

  if (mode === "this-month") {
    const ym = today.slice(0, 7);
    return {
      from: `${ym}-01`,
      to: `${ym}-31`,
      label: `This Month (${ym.replace("-", ".")})`
    };
  }

  if (mode === "last-30") {
    const from = shiftDateISO(today, -29);
    return {
      from,
      to: "9999-12-31",
      label: `Last 30 Days (${formatDateDots(from)} – ${formatDateDots(today)})`
    };
  }

  if (mode === "custom") {
    const from = trackerFromInput.value || "0000-01-01";
    const to = trackerToInput.value || "9999-12-31";
    return {
      from,
      to,
      label: `${formatDateDots(from)} – ${formatDateDots(to)}`
    };
  }

  return {
    from: "0000-01-01",
    to: "9999-12-31",
    label: "All Saved Rosters (Last 150 Days)"
  };
}

async function loadAllRostersForTracker(forceReload = false) {
  if (allRostersLoaded && !forceReload) {
    renderTrackerViews();
    return;
  }

  trackerStatusBar.textContent = "Loading rosters from Firebase & Google Drive (3 Years)...";
  trackerRefreshBtn.disabled = true;

  try {
    const [fbSnap, res] = await Promise.all([
      getDocs(collection(db, "daily_duty_rosters")),
      callDriveApi("getAllRosters")
    ]);

    const mergedCache = { ...(res.rosters || {}) };
    fbSnap.forEach((docSnap) => {
      mergedCache[docSnap.id] = docSnap.data();
    });

    allRostersCache = mergedCache;

    if (Array.isArray(res.customDuties)) {
      customDuties = normalizeCustomDuties(res.customDuties);
      cacheCustomDuties(customDuties);
      renderSpecialDutiesSection();
    }
    allRostersLoaded = true;
    renderTrackerViews();
  } catch (err) {
    console.error("Failed to load all rosters:", err);
    trackerStatusBar.textContent = `Error loading rosters: ${err.message}`;
    showToast(`Tracker load error: ${err.message}`, "error");
  } finally {
    trackerRefreshBtn.disabled = false;
  }
}

function buildTrackerAnalytics() {
  const { from, to, label } = getTrackerDateFilterRange();
  lastComputedPeriodLabel = label;

  const filteredDates = Object.keys(allRostersCache)
    .filter((dt) => dt >= from && dt <= to)
    .sort()
    .reverse();

  // Initialize records for all current crew
  const recordsMap = new Map();
  personnelList.forEach((p) => {
    const key = getCrewKey(p);
    recordsMap.set(key, {
      key,
      rank: p.rank,
      fullName: p.fullName,
      officialNo: p.officialNo,
      status: p.status,
      dailyCount: 0,
      specialCount: 0,
      fireCount: 0,
      lastDutyDate: "",
      byDate: {} // date -> { daily: [], special: [], fire: [] }
    });
  });

  // Process every saved roster in range
  filteredDates.forEach((dt) => {
    const roster = allRostersCache[dt];
    if (!roster || !roster.fields) return;

    Object.entries(roster.fields).forEach(([fieldId, rawValText]) => {
      const text = String(rawValText || "").trim();
      if (!text) return;

      const matchedCrew = matchCrewFromFieldText(text);
      let key;
      if (matchedCrew) {
        key = getCrewKey(matchedCrew);
      } else {
        // Keep historical / former crew member so no saved duty is lost
        key = `ext_${text.toLowerCase().replace(/\s+/g, "_")}`;
        if (!recordsMap.has(key)) {
          recordsMap.set(key, {
            key,
            rank: "",
            fullName: text,
            officialNo: "-",
            status: "Other",
            dailyCount: 0,
            specialCount: 0,
            fireCount: 0,
            lastDutyDate: "",
            byDate: {}
          });
        }
      }

      const rec = recordsMap.get(key);
      if (!rec.byDate[dt]) {
        rec.byDate[dt] = { daily: [], special: [], fire: [] };
      }

      if (fieldId.startsWith("d_sp_")) {
        rec.byDate[dt].special.push(getSpecialDutyLabelById(fieldId));
        rec.specialCount++;
      } else if (fieldId.startsWith("f_")) {
        rec.byDate[dt].fire.push(FIRE_FIELD_LABEL_MAP[fieldId] || fieldId);
        rec.fireCount++;
      } else {
        rec.byDate[dt].daily.push(DAILY_FIELD_LABEL_MAP[fieldId] || fieldId);
        rec.dailyCount++;
      }

      if (!rec.lastDutyDate || dt > rec.lastDutyDate) {
        rec.lastDutyDate = dt;
      }
    });
  });

  // Finalize totalDays for each record
  const list = Array.from(recordsMap.values()).map((r) => ({
    ...r,
    totalDays: Object.keys(r.byDate).length
  }));

  return { filteredDates, list, label };
}

function renderTrackerViews() {
  if (!allRostersLoaded) return;

  const { filteredDates, list, label } = buildTrackerAnalytics();
  const totalSavedAll = Object.keys(allRostersCache).length;

  trackerStatusBar.textContent = `Period: ${label} | Rosters Analyzed: ${filteredDates.length} (Total Saved in Drive: ${totalSavedAll})`;

  // Filter & Sort Crew Summary
  const searchQ = (trackerSummarySearch.value || "").trim().toLowerCase();
  const sortMode = trackerSummarySort.value;

  let displayList = list.filter((r) => {
    if (!searchQ) return true;
    const hay = `${r.rank} ${r.fullName} ${r.officialNo} ${r.status}`.toLowerCase();
    return hay.includes(searchQ);
  });

  displayList.sort((a, b) => {
    if (sortMode === "total-desc") {
      if (b.totalDays !== a.totalDays) return b.totalDays - a.totalDays;
      const totA = a.dailyCount + a.specialCount + a.fireCount;
      const totB = b.dailyCount + b.specialCount + b.fireCount;
      if (totB !== totA) return totB - totA;
      return getRankIndex(a.rank) - getRankIndex(b.rank);
    }
    if (sortMode === "total-asc") {
      if (a.totalDays !== b.totalDays) return a.totalDays - b.totalDays;
      const totA = a.dailyCount + a.specialCount + a.fireCount;
      const totB = b.dailyCount + b.specialCount + b.fireCount;
      if (totA !== totB) return totA - totB;
      return getRankIndex(a.rank) - getRankIndex(b.rank);
    }
    const rDiff = getRankIndex(a.rank) - getRankIndex(b.rank);
    if (rDiff !== 0) return rDiff;
    return a.officialNo.localeCompare(b.officialNo, undefined, { numeric: true, sensitivity: "base" });
  });

  lastComputedSummary = displayList;

  // Render Crew Summary Table
  trackerSummaryTbody.innerHTML = "";
  if (displayList.length === 0) {
    trackerSummaryTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:16px; color:#64748b;">No matching crew members found.</td></tr>`;
  } else {
    displayList.forEach((r, idx) => {
      const tr = document.createElement("tr");
      tr.className = `clickable-row ${r.key === trackerSelectedKey ? "selected-row" : ""}`;

      const sLower = (r.status || "").toLowerCase();
      const badgeClass = sLower.includes("leave")
        ? "status-leave"
        : sLower.includes("board")
        ? "status-onboard"
        : "status-other";

      tr.innerHTML = `
        <td class="tracker-num-cell">${idx + 1}</td>
        <td><strong>${escapeHtml(r.rank)}</strong> ${escapeHtml(r.fullName)}</td>
        <td>${escapeHtml(r.officialNo)}</td>
        <td><span class="status-tag ${badgeClass}">${escapeHtml(r.status)}</span></td>
        <td class="tracker-num-cell">${r.dailyCount}</td>
        <td class="tracker-num-cell">${r.specialCount}</td>
        <td class="tracker-num-cell">${r.fireCount}</td>
        <td class="tracker-num-cell">
          <span class="tracker-total-badge ${r.totalDays === 0 ? "zero" : ""}">${r.totalDays}</span>
        </td>
        <td>${r.lastDutyDate ? formatDateDots(r.lastDutyDate) : "-"}</td>
      `;

      tr.addEventListener("click", () => {
        trackerSelectedKey = r.key;
        if (trackerPersonSelect.querySelector(`option[value="${CSS.escape(r.key)}"]`)) {
          trackerPersonSelect.value = r.key;
        }
        renderTrackerViews();
        trackerPersonSection.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      trackerSummaryTbody.appendChild(tr);
    });
  }

  // Render Selected Person Daily View
  const selectedRec = list.find((r) => r.key === trackerSelectedKey);
  if (selectedRec) {
    renderSelectedPersonHistory(selectedRec, label);
    trackerPrintPersonBtn.disabled = false;
  } else {
    trackerPersonSection.classList.add("hidden");
    trackerPrintPersonBtn.disabled = true;
  }
}

function renderSelectedPersonHistory(rec, periodLabel) {
  trackerPersonSection.classList.remove("hidden");
  trackerPersonTitle.textContent = `${rec.rank} ${rec.fullName} (${rec.officialNo}) — Daily Duty History [${periodLabel}]`;

  trackerPersonStats.innerHTML = `
    <div class="tracker-stat-card">
      <div class="tracker-stat-val">${rec.totalDays}</div>
      <div class="tracker-stat-lbl">Total Duty Days</div>
    </div>
    <div class="tracker-stat-card">
      <div class="tracker-stat-val">${rec.dailyCount}</div>
      <div class="tracker-stat-lbl">Daily Duties</div>
    </div>
    <div class="tracker-stat-card">
      <div class="tracker-stat-val">${rec.specialCount}</div>
      <div class="tracker-stat-lbl">Special Duties</div>
    </div>
    <div class="tracker-stat-card">
      <div class="tracker-stat-val">${rec.fireCount}</div>
      <div class="tracker-stat-lbl">Fire Party</div>
    </div>
    <div class="tracker-stat-card">
      <div class="tracker-stat-val" style="font-size:15px;">${rec.lastDutyDate ? formatDateDots(rec.lastDutyDate) : "-"}</div>
      <div class="tracker-stat-lbl">Last Duty Date</div>
    </div>
  `;

  const dates = Object.keys(rec.byDate).sort().reverse();
  trackerPersonTbody.innerHTML = "";

  if (dates.length === 0) {
    trackerPersonTbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:16px; color:#64748b;">No duties recorded for this period.</td></tr>`;
    return;
  }

  dates.forEach((dt) => {
    const day = rec.byDate[dt];
    const dailyHtml = day.daily.length
      ? day.daily.map((d) => `<span class="tracker-duty-pill">${escapeHtml(d)}</span>`).join("")
      : `<span style="color:#94a3b8;">-</span>`;
    const specialHtml = day.special.length
      ? day.special.map((d) => `<span class="tracker-duty-pill special">${escapeHtml(d)}</span>`).join("")
      : `<span style="color:#94a3b8;">-</span>`;
    const fireHtml = day.fire.length
      ? day.fire.map((d) => `<span class="tracker-duty-pill fire">${escapeHtml(d)}</span>`).join("")
      : `<span style="color:#94a3b8;">-</span>`;

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${formatDateDots(dt)}</strong></td>
      <td>${dailyHtml}</td>
      <td>${specialHtml}</td>
      <td>${fireHtml}</td>
    `;
    trackerPersonTbody.appendChild(tr);
  });
}

// ==================== TAB 3: A4 PRINT / PDF REPORTS ====================
function printTrackerPersonHistory() {
  if (!allRostersLoaded || !trackerSelectedKey) {
    showToast("Please select a crew member first.", "error");
    return;
  }
  const { list, label } = buildTrackerAnalytics();
  const rec = list.find((r) => r.key === trackerSelectedKey);
  if (!rec) return;

  const dates = Object.keys(rec.byDate).sort().reverse();
  const rowsHtml = dates.length
    ? dates
        .map((dt) => {
          const day = rec.byDate[dt];
          return `
            <tr>
              <td class="num-col" style="width:15%;">${formatDateDots(dt)}</td>
              <td>${day.daily.length ? escapeHtml(day.daily.join(", ")) : "-"}</td>
              <td>${day.special.length ? escapeHtml(day.special.join(", ")) : "-"}</td>
              <td>${day.fire.length ? escapeHtml(day.fire.join(", ")) : "-"}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="4" style="text-align:center;">No duties recorded for this period.</td></tr>`;

  document.getElementById("print-page-3").innerHTML = `
    <div class="a4-body">
      <div class="a4-title">INDIVIDUAL DUTY HISTORY - SLNS RANARISI</div>
      <div class="a4-subtitle">PERIOD: ${escapeHtml(label)}</div>

      <table class="a4-meta-table">
        <tr>
          <td class="a4-meta-label">NAME</td>
          <td class="a4-meta-val">${escapeHtml(`${rec.rank} ${rec.fullName}`.trim())}</td>
          <td class="a4-meta-label">OFFICIAL NO</td>
          <td class="a4-meta-val">${escapeHtml(rec.officialNo)}</td>
        </tr>
        <tr>
          <td class="a4-meta-label">TOTAL DAYS</td>
          <td class="a4-meta-val">${rec.totalDays} (Daily: ${rec.dailyCount} | Special: ${rec.specialCount} | Fire: ${rec.fireCount})</td>
          <td class="a4-meta-label">PRINTED</td>
          <td class="a4-meta-val">${formatDateDots(getTodayISO())}</td>
        </tr>
      </table>

      <table class="a4-table tracker-print-table">
        <thead>
          <tr>
            <th style="width:15%;">DATE</th>
            <th style="width:32%;">DAILY DUTIES</th>
            <th style="width:25%;">SPECIAL DUTIES</th>
            <th style="width:28%;">FIRE PARTY</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
    ${renderSignaturesHTML()}
  `;

  document.body.classList.remove("print-only-page-1", "print-only-page-2", "print-only-page-3");
  document.body.classList.add("print-only-page-3");
  window.print();
}

function printTrackerCrewSummary() {
  if (!allRostersLoaded) {
    showToast("Please wait until roster data finishes loading.", "error");
    return;
  }

  const rowsHtml = lastComputedSummary.length
    ? lastComputedSummary
        .map(
          (r, idx) => `
          <tr>
            <td class="num-col" style="width:5%;">${idx + 1}</td>
            <td>${escapeHtml(`${r.rank} ${r.fullName}`.trim())}</td>
            <td class="num-col" style="width:13%;">${escapeHtml(r.officialNo)}</td>
            <td class="num-col" style="width:11%;">${escapeHtml(r.status)}</td>
            <td class="num-col" style="width:8%;">${r.dailyCount}</td>
            <td class="num-col" style="width:8%;">${r.specialCount}</td>
            <td class="num-col" style="width:8%;">${r.fireCount}</td>
            <td class="num-col" style="width:10%;">${r.totalDays}</td>
            <td class="num-col" style="width:12%;">${r.lastDutyDate ? formatDateDots(r.lastDutyDate) : "-"}</td>
          </tr>
        `
        )
        .join("")
    : `<tr><td colspan="9" style="text-align:center;">No records to print.</td></tr>`;

  document.getElementById("print-page-3").innerHTML = `
    <div class="a4-body">
      <div class="a4-title">CREW DUTY SUMMARY REPORT - SLNS RANARISI</div>
      <div class="a4-subtitle">PERIOD: ${escapeHtml(lastComputedPeriodLabel)} | PRINTED: ${formatDateDots(getTodayISO())}</div>

      <table class="a4-table tracker-print-table">
        <thead>
          <tr>
            <th>#</th>
            <th>RANK &amp; NAME</th>
            <th>OFFICIAL NO</th>
            <th>STATUS</th>
            <th>DAILY</th>
            <th>SPECIAL</th>
            <th>FIRE</th>
            <th>TOTAL DAYS</th>
            <th>LAST DUTY</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
    ${renderSignaturesHTML()}
  `;

  document.body.classList.remove("print-only-page-1", "print-only-page-2", "print-only-page-3");
  document.body.classList.add("print-only-page-3");
  window.print();
}

// ==================== A4 PRINT / PDF RENDERER (TAB 1 & TAB 2) ====================
function val(id) {
  const el = document.getElementById(id);
  return el ? escapeHtml(el.value.trim()) : "";
}

function rawVal(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : "";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSignaturesHTML() {
  return `
    <div class="a4-signatures">
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">CHIEF QUARTER MASTER</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">MASTER AT ARMS</div>
      </div>
      <div class="sig-box">
        <div class="sig-line"></div>
        <div class="sig-label">EXECUTIVE OFFICER</div>
      </div>
    </div>
  `;
}

// Only filled Special Duties print; empty Special Duties/rows are hidden
function renderSpecialDutiesPrintHTML() {
  return customDuties
    .map((group) => {
      const filledSlots = group.slots
        .map((s) => ({ time: (s.time || "").trim(), person: rawVal(s.id) }))
        .filter((s) => s.person);

      if (filledSlots.length === 0) return "";

      const hasAnyTime = filledSlots.some((s) => s.time);
      const rows = filledSlots
        .map((s) => {
          if (hasAnyTime) {
            return `<tr><td class="a4-time-col">${escapeHtml(s.time) || "&nbsp;"}</td><td>${escapeHtml(s.person)}</td></tr>`;
          }
          return `<tr><td>${escapeHtml(s.person)}</td></tr>`;
        })
        .join("");

      return `
        <div style="margin-top: 6px;">
          <div class="a4-section-bar">${escapeHtml(group.title)}</div>
          <table class="a4-table">${rows}</table>
        </div>
      `;
    })
    .filter(Boolean)
    .join("");
}

function buildPrintPages() {
  const dateFmt = formatDateDots(rosterDateInput.value);
  const dress = escapeHtml(document.getElementById("duty-dress").value.trim());
  const routine = escapeHtml(document.getElementById("duty-routine").value.trim());

  // ---------- PAGE 1: DAILY DUTY ROSTER ----------
  document.getElementById("print-page-1").innerHTML = `
    <div class="a4-body">
      <div class="a4-title">DAILY DUTY ROSTER - SLNS RANARISI</div>

      <table class="a4-meta-table">
        <tr>
          <td class="a4-meta-label">DATE</td>
          <td class="a4-meta-val">${dateFmt}</td>
          <td class="a4-meta-label">DRESS</td>
          <td class="a4-meta-val">${dress}</td>
        </tr>
        <tr>
          <td class="a4-meta-label">ROUTINE</td>
          <td class="a4-meta-val" colspan="3">${routine}</td>
        </tr>
      </table>

      <table class="a4-table">
        <tr>
          <td class="col-duty">OOD</td>
          <td class="col-person">${val("d_ood")}</td>
          <td class="col-duty">DUTY MESS PICKET</td>
          <td class="col-person">${val("d_mess_picket")}</td>
        </tr>
        <tr>
          <td class="col-duty">PO</td>
          <td class="col-person">${val("d_po")}</td>
          <td class="col-duty">DUTY BOATSWAIN</td>
          <td class="col-person">${val("d_boatswain")}</td>
        </tr>
        <tr>
          <td class="col-duty">DUTY R/H</td>
          <td class="col-person">${val("d_rh")}</td>
          <td class="col-duty">DUTY T/M</td>
          <td class="col-person">${val("d_tm")}</td>
        </tr>
        <tr>
          <td class="col-duty">DUTY ARMOUR</td>
          <td class="col-person">${val("d_armour")}</td>
          <td class="col-duty">DUTY ME</td>
          <td class="col-person">${val("d_me")}</td>
        </tr>
        <tr>
          <td class="col-duty">FOOD/C/DUTY</td>
          <td class="col-person">${val("d_food")}</td>
          <td class="col-duty">DUTY PROVOST</td>
          <td class="col-person">${val("d_provost")}</td>
        </tr>
        <tr>
          <td class="col-duty">DUTY SA</td>
          <td class="col-person">${val("d_sa")}</td>
          <td class="col-duty">DUTY REM</td>
          <td class="col-person">${val("d_rem")}</td>
        </tr>
        <tr>
          <td class="col-duty">DUTY COM</td>
          <td class="col-person">${val("d_com")}</td>
          <td class="col-duty">DUTY LCH</td>
          <td class="col-person">${val("d_lch")}</td>
        </tr>
        <tr>
          <td class="col-duty">&nbsp;</td>
          <td class="col-person">&nbsp;</td>
          <td class="col-duty">DUTY ST</td>
          <td class="col-person">${val("d_st")}</td>
        </tr>
      </table>

      <div class="a4-two-col">
        <div class="a4-col-left">
          <div>
            <div class="a4-section-bar">GUARD COMMANDER DUTY</div>
            <table class="a4-table">
              <tr><td class="a4-time-col">0800-1200 / 2000-0001</td><td>${val("d_gc_1") || "&nbsp;"}</td></tr>
              <tr><td class="a4-time-col">1200-1600 / 0001-0400</td><td>${val("d_gc_2") || "&nbsp;"}</td></tr>
              <tr><td class="a4-time-col">1600-2000 / 0400-0800</td><td>${val("d_gc_3") || "&nbsp;"}</td></tr>
            </table>
          </div>

          <div>
            <div class="a4-section-bar">QUARTER MASTER DUTY</div>
            <table class="a4-table">
              <tr><td class="a4-time-col">0800-1400 / 2000-0200</td><td>${val("d_qm_1") || "&nbsp;"}</td></tr>
              <tr><td class="a4-time-col">1400-2000 / 0200-0800</td><td>${val("d_qm_2") || "&nbsp;"}</td></tr>
            </table>
          </div>

          <div>
            <div class="a4-section-bar">FORECASTLE / QUARTER DECK DUTY</div>
            <table class="a4-table">
              <tr><td class="a4-time-col">2000-0200</td><td>${val("d_fq_1") || "&nbsp;"}</td></tr>
              <tr><td class="a4-time-col">0200-0600</td><td>${val("d_fq_2") || "&nbsp;"}</td></tr>
            </table>
          </div>
        </div>

        <div class="a4-col-right">
          <div>
            <div class="a4-section-bar">COLOUR PARTY</div>
            <table class="a4-table">
              <tr><td>${val("d_colour") || "&nbsp;"}</td></tr>
            </table>
          </div>

          <div>
            <div class="a4-section-bar">SUNSET</div>
            <table class="a4-table">
              <tr><td>${val("d_sunset") || "&nbsp;"}</td></tr>
            </table>
          </div>

          <div>
            <div class="a4-section-bar">FIRST AID PARTY</div>
            <table class="a4-table">
              <tr><td>${val("d_fa_1") || "&nbsp;"}</td></tr>
              <tr><td>${val("d_fa_2") || "&nbsp;"}</td></tr>
            </table>
          </div>

          <div>
            <div class="a4-section-bar">WASTE DISPOSABLE TEAM</div>
            <table class="a4-table">
              <tr><td>${val("d_waste") || "&nbsp;"}</td></tr>
            </table>
          </div>
        </div>
      </div>

      ${renderSpecialDutiesPrintHTML()}
    </div>
    ${renderSignaturesHTML()}
  `;

  // ---------- PAGE 2: EMERGENCY / FIRE PARTY ----------
  document.getElementById("print-page-2").innerHTML = `
    <div class="a4-body">
      <div class="a4-title">EMERGENCY / FIRE PARTY - SLNS RANARISI</div>

      <table class="a4-meta-table">
        <tr>
          <td class="a4-meta-label">DATE</td>
          <td class="a4-meta-val" colspan="3">${dateFmt}</td>
        </tr>
      </table>

      <table class="a4-table">
        <tr><td class="col-duty" style="width:32%;">OOD</td><td>${val("f_ood") || "&nbsp;"}</td></tr>
        <tr><td class="col-duty">INCIDENT BOARD MARKER</td><td>${val("f_ibm") || "&nbsp;"}</td></tr>
        <tr><td class="col-duty">COMMUNICATOR</td><td>${val("f_comm") || "&nbsp;"}</td></tr>
        <tr><td class="col-duty">MAIN GROUP INCHARGE</td><td>${val("f_mgi") || "&nbsp;"}</td></tr>
      </table>

      <div class="a4-section-bar">ATTACK PARTY / SEARCH PARTY</div>
      <table class="a4-table">
        <tr><td>${val("f_atk_1") || "&nbsp;"}</td></tr>
        <tr><td>${val("f_atk_2") || "&nbsp;"}</td></tr>
      </table>

      <div class="a4-section-bar">SUPPORT / REPAIR PARTY &amp; SHORING PARTY</div>
      <table class="a4-table">
        <tr><td>${val("f_sup_1") || "&nbsp;"}</td><td class="a4-role-col">(T/L)</td></tr>
        <tr><td>${val("f_sup_2") || "&nbsp;"}</td><td class="a4-role-col">(F/F)</td></tr>
        <tr><td>${val("f_sup_3") || "&nbsp;"}</td><td class="a4-role-col">(W/W)</td></tr>
        <tr><td>${val("f_sup_4") || "&nbsp;"}</td><td class="a4-role-col">(H/T)</td></tr>
      </table>

      <div class="a4-section-bar">BA CONTROL</div>
      <table class="a4-table">
        <tr><td>${val("f_ba_1") || "&nbsp;"}</td></tr>
      </table>

      <div class="a4-section-bar">CONTAINMENT GROUP</div>
      <table class="a4-table">
        <tr><td>${val("f_con_1") || "&nbsp;"}</td></tr>
        <tr><td>${val("f_con_2") || "&nbsp;"}</td></tr>
        <tr><td>${val("f_con_3") || "&nbsp;"}</td></tr>
        <tr><td>${val("f_con_4") || "&nbsp;"}</td></tr>
      </table>

      <div class="a4-section-bar">FIRST AID PARTY</div>
      <table class="a4-table">
        <tr><td>${val("f_fa_1") || "&nbsp;"}</td></tr>
        <tr><td>${val("f_fa_2") || "&nbsp;"}</td></tr>
        <tr><td>${val("f_fa_3") || "&nbsp;"}</td></tr>
      </table>

      <div class="a4-section-bar">SPECIAL GROUP</div>
      <table class="a4-table">
        <tr><td class="col-duty" style="width:28%;">DUTY ME</td><td>${val("f_sp_me") || "&nbsp;"}</td></tr>
        <tr><td class="col-duty">DUTY EM</td><td>${val("f_sp_em") || "&nbsp;"}</td></tr>
        <tr><td class="col-duty">DUTY ARMOUR</td><td>${val("f_sp_armour") || "&nbsp;"}</td></tr>
      </table>
    </div>
    ${renderSignaturesHTML()}
  `;
}

function triggerPrint(mode) {
  if (mode === "current" && activeTab === "tracker-tab") {
    if (trackerSelectedKey) {
      printTrackerPersonHistory();
    } else {
      printTrackerCrewSummary();
    }
    return;
  }

  buildPrintPages();
  document.body.classList.remove("print-only-page-1", "print-only-page-2", "print-only-page-3");

  if (mode === "current") {
    document.body.classList.add(
      activeTab === "duty-tab" ? "print-only-page-1" : "print-only-page-2"
    );
  }

  window.print();
}

// ==================== EVENT LISTENERS ====================
function setupEventListeners() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      document.getElementById(activeTab).classList.add("active");

      if (activeTab === "tracker-tab") {
        loadAllRostersForTracker(false);
      } else {
        checkSamePageRepeats(false);
      }
    });
  });

  document.addEventListener("focusin", (e) => {
    if (e.target.classList.contains("person-input")) {
      showDropdownForInput(e.target);
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.classList.contains("person-input")) {
      e.target.classList.remove("warn-leave");
      showDropdownForInput(e.target);
      checkSamePageRepeats(false);
    }
  });

  document.addEventListener("focusout", (e) => {
    if (e.target.classList.contains("person-input")) {
      checkSamePageRepeats(true);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (searchDropdown.classList.contains("hidden") || !activeInput) return;
    const items = searchDropdown.querySelectorAll(".dropdown-item");
    if (!items.length) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlightedIndex = (highlightedIndex + 1) % items.length;
      updateHighlight(items);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlightedIndex = (highlightedIndex - 1 + items.length) % items.length;
      updateHighlight(items);
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      selectPerson(currentFilteredList[highlightedIndex]);
    } else if (e.key === "Escape") {
      searchDropdown.classList.add("hidden");
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.classList.contains("person-input") && !searchDropdown.contains(e.target)) {
      searchDropdown.classList.add("hidden");
    }
  });

  saveBtn.addEventListener("click", saveCurrentRoster);
  syncCommonBtn.addEventListener("click", syncCommonDuties);
  printCurrentBtn.addEventListener("click", () => triggerPrint("current"));
  printAllBtn.addEventListener("click", () => triggerPrint("all"));

  rosterDateInput.addEventListener("change", () => {
    loadRosterByDate(rosterDateInput.value, false);
  });

  historySelect.addEventListener("change", () => {
    const pickedDate = historySelect.value;
    if (!pickedDate) return;

    if (!savedRosterDates.has(pickedDate)) {
      showToast(`${formatDateDots(pickedDate)} සඳහා Save කරපු Roster එකක් නැහැ.`, "error");
      return;
    }

    rosterDateInput.value = pickedDate;
    loadRosterByDate(pickedDate, false);
  });

  duplicateBtn.addEventListener("click", () => {
    const today = getTodayISO();
    rosterDateInput.value = today;
    historySelect.value = "";
    showToast(`Copied to ${formatDateDots(today)}. Click "Save Roster" to store it.`, "success");
  });

  // Tab 3 (Tracker) Listeners
  if (trackerRangeSelect) {
    trackerRangeSelect.addEventListener("change", () => {
      const isCustom = trackerRangeSelect.value === "custom";
      trackerCustomDatesWrap.classList.toggle("hidden", !isCustom);
      trackerCustomDatesToWrap.classList.toggle("hidden", !isCustom);
      renderTrackerViews();
    });

    trackerFromInput.addEventListener("change", renderTrackerViews);
    trackerToInput.addEventListener("change", renderTrackerViews);

    trackerPersonSelect.addEventListener("change", () => {
      trackerSelectedKey = trackerPersonSelect.value;
      renderTrackerViews();
    });

    trackerSummarySearch.addEventListener("input", renderTrackerViews);
    trackerSummarySort.addEventListener("change", renderTrackerViews);
    trackerRefreshBtn.addEventListener("click", () => loadAllRostersForTracker(true));
    trackerPrintPersonBtn.addEventListener("click", printTrackerPersonHistory);
    trackerPrintSummaryBtn.addEventListener("click", printTrackerCrewSummary);
  }
}

function updateHighlight(items) {
  items.forEach((item, i) => {
    item.classList.toggle("highlighted", i === highlightedIndex);
    if (i === highlightedIndex) {
      item.scrollIntoView({ block: "nearest" });
    }
  });
}

// ==================== PWA SERVICE WORKER ====================
function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.log("SW registration skipped:", err);
    });
  }
}

init();
