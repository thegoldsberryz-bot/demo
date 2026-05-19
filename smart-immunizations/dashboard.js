const dashboardState = {
  client: null,
  patients: [],
  results: [],
  inventory: Number(window.localStorage.getItem("fluInventory") || 25),
  scheduleSource: "FHIR Appointment"
};

const dashboardElements = {
  dateInput: document.querySelector("#schedule-date"),
  dateLabel: document.querySelector("#selected-date-label"),
  inventoryInput: document.querySelector("#flu-inventory"),
  controls: document.querySelector("#dashboard-controls"),
  scheduledCount: document.querySelector("#scheduled-count"),
  eligibleCount: document.querySelector("#eligible-count"),
  inventoryCount: document.querySelector("#inventory-count"),
  remainingCount: document.querySelector("#remaining-count"),
  warning: document.querySelector("#inventory-warning"),
  loading: document.querySelector("#dashboard-loading"),
  error: document.querySelector("#dashboard-error"),
  tableWrap: document.querySelector("#dashboard-table-wrap"),
  tbody: document.querySelector("#dashboard-patients"),
  refresh: document.querySelector("#refresh-dashboard")
};

dashboardElements.dateInput.value = dateInputValue(new Date());
dashboardElements.inventoryInput.value = dashboardState.inventory;

dashboardElements.controls.addEventListener("submit", function (event) {
  event.preventDefault();
  dashboardState.inventory = Number(dashboardElements.inventoryInput.value || 0);
  window.localStorage.setItem("fluInventory", String(dashboardState.inventory));
  loadDashboard();
});

dashboardElements.refresh.addEventListener("click", function () {
  loadDashboard();
});

FHIR.oauth2.ready()
  .then(function (client) {
    dashboardState.client = client;
    return loadDashboard();
  })
  .catch(showDashboardError);

async function loadDashboard() {
  setDashboardLoading(true);
  hideDashboardError();

  try {
    const selectedDate = parseDateInput(dashboardElements.dateInput.value);
    dashboardElements.dateLabel.textContent = formatDate(selectedDate);

    dashboardState.patients = await loadScheduledPatients(selectedDate);
    dashboardState.results = await Promise.all(
      dashboardState.patients.map(enrichPatientWithFluStatus)
    );

    renderDashboard();
  } catch (error) {
    showDashboardError(error);
  } finally {
    setDashboardLoading(false);
  }
}

async function loadScheduledPatients(selectedDate) {
  try {
    const appointments = await loadAppointments(selectedDate);
    const patientIds = appointmentPatientIds(appointments);

    if (patientIds.length > 0) {
      const patientResults = await Promise.allSettled(
        patientIds.slice(0, 25).map(loadPatientById)
      );
      const patients = patientResults
        .filter(function (result) {
          return result.status === "fulfilled";
        })
        .map(function (result) {
          return result.value;
        });

      if (patients.length === 0) {
        dashboardState.scheduleSource = "Demo schedule";
        return loadDemoSchedule();
      }

      dashboardState.scheduleSource = "FHIR Appointment";
      return patients;
    }
  } catch (error) {
    dashboardState.scheduleSource = "Demo schedule";
  }

  dashboardState.scheduleSource = "Demo schedule";
  return loadDemoSchedule();
}

async function loadAppointments(selectedDate) {
  const date = dateInputValue(selectedDate);
  const bundle = await dashboardState.client.request(
    `Appointment?date=${encodeURIComponent(date)}&_count=50`
  );

  return (bundle.entry || [])
    .map(function (entry) {
      return entry.resource;
    })
    .filter(Boolean);
}

function appointmentPatientIds(appointments) {
  const ids = new Set();

  appointments.forEach(function (appointment) {
    (appointment.participant || []).forEach(function (participant) {
      const reference = participant.actor && participant.actor.reference;
      if (reference && reference.startsWith("Patient/")) {
        ids.add(reference.replace("Patient/", ""));
      }
    });
  });

  return Array.from(ids);
}

async function loadDemoSchedule() {
  const bundle = await dashboardState.client.request("Patient?_count=20");
  return (bundle.entry || [])
    .map(function (entry) {
      return entry.resource;
    })
    .filter(Boolean);
}

async function loadPatientById(patientId) {
  return dashboardState.client.request(`Patient/${encodeURIComponent(patientId)}`);
}

async function enrichPatientWithFluStatus(patient) {
  const records = await loadImmunizations(patient.id);
  const season = currentFluSeason();
  const currentSeasonRecord = records
    .filter(isCompletedFluVaccine)
    .map(function (record) {
      return {
        date: immunizationDate(record),
        rawDate: record.occurrenceDateTime || record.recorded || record.occurrenceString
      };
    })
    .filter(function (record) {
      return record.date;
    })
    .find(function (record) {
      return record.date >= season.start && record.date <= season.end;
    });

  const lastFluRecord = records
    .filter(isCompletedFluVaccine)
    .map(function (record) {
      return {
        date: immunizationDate(record),
        rawDate: record.occurrenceDateTime || record.recorded || record.occurrenceString
      };
    })
    .filter(function (record) {
      return record.date;
    })
    .sort(function (a, b) {
      return b.date - a.date;
    })[0];

  return {
    patient,
    eligible: !currentSeasonRecord,
    lastFluDate: currentSeasonRecord ? currentSeasonRecord.rawDate : lastFluRecord && lastFluRecord.rawDate,
    seasonLabel: season.label
  };
}

async function loadImmunizations(patientId) {
  const bundle = await dashboardState.client.request(
    `Immunization?patient=${encodeURIComponent(patientId)}&_sort=-date&_count=100`
  );

  return (bundle.entry || [])
    .map(function (entry) {
      return entry.resource;
    })
    .filter(Boolean);
}

function renderDashboard() {
  const eligible = dashboardState.results.filter(function (result) {
    return result.eligible;
  });
  const remaining = dashboardState.inventory - eligible.length;

  dashboardElements.scheduledCount.textContent = dashboardState.results.length;
  dashboardElements.eligibleCount.textContent = eligible.length;
  dashboardElements.inventoryCount.textContent = dashboardState.inventory;
  dashboardElements.remainingCount.textContent = remaining;

  renderInventoryWarning(eligible.length, remaining);
  renderPatientRows();
}

function renderInventoryWarning(eligibleCount, remaining) {
  const reorderFloor = 10;

  if (remaining < reorderFloor) {
    const recommendedOrder = Math.max(reorderFloor - remaining, eligibleCount, 10);
    dashboardElements.warning.hidden = false;
    dashboardElements.warning.innerHTML = `
      <strong>Purchase more flu vaccine</strong>
      <span>${escapeHtml(dashboardState.scheduleSource)} shows ${eligibleCount} eligible patients. At current inventory, projected remaining stock is ${remaining}. Recommended reorder: ${recommendedOrder} doses.</span>
    `;
    return;
  }

  dashboardElements.warning.hidden = false;
  dashboardElements.warning.innerHTML = `
    <strong>Inventory looks ready</strong>
    <span>${escapeHtml(dashboardState.scheduleSource)} shows ${eligibleCount} eligible patients. Projected remaining stock is ${remaining} doses.</span>
  `;
}

function renderPatientRows() {
  dashboardElements.tbody.innerHTML = dashboardState.results
    .map(function (result) {
      const patientName = humanName(result.patient.name) || "Unnamed patient";
      const statusClass = result.eligible ? "status-pill status-pill--warning" : "status-pill";
      const statusText = result.eligible ? "Eligible" : "Up to date";
      const chartUrl = `./index.html?patient=${encodeURIComponent(result.patient.id)}`;

      return `
        <tr>
          <td>${escapeHtml(patientName)}</td>
          <td><span class="${statusClass}">${statusText}</span></td>
          <td>${escapeHtml(formatDate(result.lastFluDate))}</td>
          <td>${escapeHtml(result.seasonLabel)}</td>
          <td><a class="table-action" href="${chartUrl}">Open chart</a></td>
        </tr>
      `;
    })
    .join("");

  dashboardElements.tableWrap.hidden = dashboardState.results.length === 0;
}

function isCompletedFluVaccine(record) {
  return record.status === "completed" && isFluVaccineCode(record.vaccineCode);
}

function isFluVaccineCode(vaccineCode) {
  const fluCvxCodes = new Set([
    "15", "16", "88", "111", "123", "125", "126", "127", "128", "135",
    "140", "141", "144", "149", "150", "151", "153", "155", "158",
    "161", "166", "168", "171", "185", "186", "194", "197", "205"
  ]);

  const text = codeText(vaccineCode).toLowerCase();
  const codings = Array.isArray(vaccineCode && vaccineCode.coding)
    ? vaccineCode.coding
    : [];

  return text.includes("influenza") ||
    text.includes("flu") ||
    codings.some(function (coding) {
      return fluCvxCodes.has(String(coding.code || ""));
    });
}

function currentFluSeason(today) {
  const now = today || new Date();
  const year = now.getFullYear();
  const seasonStartYear = now.getMonth() >= 8 ? year : year - 1;

  return {
    label: `${seasonStartYear}-${seasonStartYear + 1}`,
    start: new Date(seasonStartYear, 8, 1),
    end: new Date(seasonStartYear + 1, 7, 31, 23, 59, 59, 999)
  };
}

function immunizationDate(record) {
  const value = record.occurrenceDateTime || record.recorded || record.occurrenceString;
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function humanName(names) {
  const name = Array.isArray(names) ? names[0] : null;
  if (!name) {
    return "";
  }

  if (name.text) {
    return name.text;
  }

  return [name.given && name.given.join(" "), name.family]
    .filter(Boolean)
    .join(" ");
}

function codeText(codeableConcept) {
  if (!codeableConcept) {
    return "";
  }

  if (codeableConcept.text) {
    return codeableConcept.text;
  }

  const coding = Array.isArray(codeableConcept.coding) ? codeableConcept.coding[0] : null;
  return coding ? coding.display || coding.code || "" : "";
}

function dateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateInput(value) {
  if (!value) {
    return new Date();
  }

  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatDate(value) {
  if (!value) {
    return "Not recorded";
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric"
  }).format(date);
}

function setDashboardLoading(isLoading) {
  dashboardElements.loading.hidden = !isLoading;
  dashboardElements.refresh.disabled = isLoading;
}

function showDashboardError(error) {
  setDashboardLoading(false);
  dashboardElements.error.hidden = false;
  dashboardElements.error.textContent = error && error.message
    ? error.message
    : "The dashboard could not load SMART on FHIR data.";
}

function hideDashboardError() {
  dashboardElements.error.hidden = true;
  dashboardElements.error.textContent = "";
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
